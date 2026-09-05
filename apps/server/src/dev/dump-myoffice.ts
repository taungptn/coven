/**
 * สคริปต์สำรวจ (dev only) — ล็อกอิน MyOffice แล้วเซฟหน้า "แฟ้มรับ..." ลง tmp/
 * ใช้ครั้งเดียวเพื่อดูโครง HTML ก่อนเขียนตัวแยกข้อมูลจริง
 *
 * รหัสผ่านอ่านจาก .env เท่านั้น ไม่ถูกพิมพ์ออกหน้าจอหรือเก็บลงไฟล์
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/dump-myoffice.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { PROJECT_ROOT } from "../config.js";

const BASE = process.env.MYOFFICE_BASE_URL ?? "https://myoffice-mpp3.org";
const USER = process.env.MYOFFICE_USER;
const PASS = process.env.MYOFFICE_PASSWORD;

const OUT_DIR = join(PROJECT_ROOT, "tmp");

/** เก็บ cookie แบบง่าย ๆ พอสำหรับ PHPSESSID */
class CookieJar {
  private jar = new Map<string, string>();

  absorb(response: Response): void {
    for (const raw of response.headers.getSetCookie()) {
      const pair = raw.split(";")[0];
      const eq = pair?.indexOf("=") ?? -1;
      if (!pair || eq <= 0) continue;
      this.jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }

  header(): string {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const jar = new CookieJar();

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ai-office-scout/0.1";

/**
 * ยิง request แล้วตามรีไดเรกต์เอง
 *
 * ต้องตามเอง (redirect: "manual") เพราะ PHP ออก session id ใหม่ตอนล็อกอินสำเร็จ
 * โดยแนบมากับ response 302 — ถ้าปล่อยให้ fetch ตามให้ เราจะอ่าน Set-Cookie
 * ได้แค่จากหน้าปลายทาง แล้ว session ใหม่จะหลุดหาย กลายเป็นล็อกอินไม่ติด
 */
async function request(
  url: string,
  init: { method?: string; body?: URLSearchParams } = {},
  maxHops = 5,
): Promise<{ url: string; html: string }> {
  let current = url;

  for (let hop = 0; hop <= maxHops; hop += 1) {
    const response: Response = await fetch(current, {
      method: init.method ?? "GET",
      body: hop === 0 ? init.body : undefined,
      redirect: "manual",
      headers: {
        cookie: jar.header(),
        "user-agent": UA,
        referer: `${BASE}/`,
        ...(hop === 0 && init.body
          ? { "content-type": "application/x-www-form-urlencoded" }
          : {}),
      },
    });

    jar.absorb(response);

    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      current = new URL(location, current).toString();
      continue;
    }

    return { url: current, html: await response.text() };
  }

  throw new Error(`ตามรีไดเรกต์เกิน ${maxHops} ครั้งที่ ${url}`);
}

async function get(url: string): Promise<string> {
  return (await request(url)).html;
}

async function login(): Promise<boolean> {
  await get(`${BASE}/`); // รับ session cookie ตั้งต้น

  await request(`${BASE}/?name=user&file=login`, {
    method: "POST",
    body: new URLSearchParams({
      username: USER ?? "",
      password: PASS ?? "",
      submit: "เข้าระบบ",
    }),
  });

  // หน้าเว็บจะมีลิงก์ "ออกจากระบบ" ก็ต่อเมื่อล็อกอินสำเร็จ
  return (await get(`${BASE}/`)).includes("ออกจากระบบ");
}

/** ดึงลิงก์แฟ้มรับต่าง ๆ จากเมนูรายงานระดับบุคคล */
function findInboxLinks(html: string): Array<{ label: string; href: string }> {
  const links: Array<{ label: string; href: string }> = [];
  const pattern = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(pattern)) {
    const href = match[1];
    const label = (match[2] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/\u00a0/g, " ")
      .trim();
    if (!href || !label) continue;
    if (label.startsWith("แฟ้มรับ") || label.startsWith("ทะเบียน")) {
      links.push({ label, href });
    }
  }
  return links;
}

function safeName(label: string): string {
  return label.replace(/[^฀-๿a-zA-Z0-9]+/g, "_").slice(0, 60);
}

async function main(): Promise<void> {
  if (!USER || !PASS) {
    console.error(
      "ยังไม่ได้ตั้ง MYOFFICE_USER / MYOFFICE_PASSWORD ใน .env\n" +
        "กรอกเองในไฟล์ .env แล้วรันใหม่",
    );
    process.exit(1);
  }

  await mkdir(OUT_DIR, { recursive: true });

  console.log(`กำลังล็อกอินเข้า ${BASE}...`);
  if (!(await login())) {
    console.error("ล็อกอินไม่สำเร็จ — ตรวจชื่อผู้ใช้/รหัสผ่านใน .env อีกครั้ง");
    process.exit(1);
  }
  console.log("ล็อกอินสำเร็จ");

  const home = await get(`${BASE}/`);
  await writeFile(join(OUT_DIR, "00_home.html"), home, "utf8");

  const links = findInboxLinks(home);
  console.log(`พบแฟ้ม/ทะเบียน ${links.length} รายการ`);

  let index = 1;
  for (const link of links) {
    const url = new URL(link.href, `${BASE}/`).toString();
    const html = await get(url);
    const file = `${String(index).padStart(2, "0")}_${safeName(link.label)}.html`;
    await writeFile(join(OUT_DIR, file), html, "utf8");
    console.log(`  เซฟ ${file}  (${html.length} ตัวอักษร)  ← ${link.label}`);
    index += 1;
  }

  console.log(`\nเสร็จแล้ว ไฟล์อยู่ที่ ${OUT_DIR}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
