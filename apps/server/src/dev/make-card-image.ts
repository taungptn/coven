/**
 * วาดรูปหัวการ์ดสำหรับ "ข้อความการ์ด" ใน LINE OA Manager
 *
 *   pnpm --filter @coven/server exec tsx src/dev/make-card-image.ts
 *
 * OA Manager ทำ Flex เองไม่ได้ (Flex เป็นของฝั่ง API) สิ่งที่ทำได้คือการ์ดแบบสินค้า
 * ซึ่งมีช่องรูปอยู่บนสุด หัวกล่องสีจึงต้องมาเป็นรูป ไฟล์นี้วาดให้ด้วยฟอนต์และสี
 * ชุดเดียวกับเมนูลัด เพื่อให้ทุกอย่างที่ครูเห็นดูเป็นระบบเดียวกัน
 *
 * 1040×350 เป็นแถบแนวนอน — สูงพอให้อ่านออกบนมือถือโดยไม่กินพื้นที่การ์ดจนปุ่มตกขอบ
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import sharp from "sharp";

import { PROJECT_ROOT } from "../config.js";
import { LOGO_CANDIDATES } from "../line/rich-menu-image.js";

const FONT = "'Noto Sans Thai','Thonburi','Sarabun','Arial Unicode MS',sans-serif";
const WIDTH = 1040;
const HEIGHT = 350;

/** แผ่นกลมของน้องมุดสังด้านซ้าย — ตัวเลขที่เหลือวัดจากตรงนี้ */
const DISC = 230;
const DISC_LEFT = 56;

const escapeXml = (text: string): string =>
  text.replace(/[<>&'"]/g, (c) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c] ?? c,
  );

function svg(): string {
  /* ข้อความเริ่มหลังแผ่นกลม และวางกลางแนวตั้งด้วย dominant-baseline
     ไม่ใช่เดาค่า y เอง — สระบนกับวรรณยุกต์ไทยทำให้กะด้วยตาพลาดเสมอ */
  const textLeft = DISC_LEFT + DISC + 52;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#E07714"/>
      <stop offset="1" stop-color="#B8530A"/>
    </linearGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
  <text x="${textLeft}" y="${HEIGHT / 2}" dominant-baseline="central"
        font-family="${FONT}" font-size="78" font-weight="700"
        fill="#FFFFFF">${escapeXml("คลังภาพผลงานครู")}</text>
</svg>`;
}

/**
 * น้องมุดสังบนแผ่นกลมขาว
 *
 * ครูเห็นหน้านี้ทุกที่อยู่แล้ว (รูปโปรไฟล์ OA · หัวหน้าครูใน LIFF · มุมเมนูลัด)
 * การ์ดที่ไม่มีหน้ามันจะดูเหมือนของที่ใครก็ได้ส่งมา ไม่ใช่ของระบบเดียวกัน
 * ใช้ไฟล์เดียวกับเมนูลัดผ่าน LOGO_CANDIDATES จึงไม่มีสำเนารูปสองที่ให้เพี้ยนกัน
 */
async function withMoodsan(base: Buffer): Promise<Buffer> {
  let avatar: Buffer | undefined;
  for (const path of LOGO_CANDIDATES) {
    avatar = await readFile(path).catch(() => undefined);
    if (avatar) break;
  }
  if (!avatar) {
    console.warn("⚠️  หารูปน้องมุดสังไม่เจอ — วาดแถบโดยไม่มีหน้า");
    return base;
  }

  const inset = 24;
  const plate = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${DISC}" height="${DISC}">` +
      `<circle cx="${DISC / 2}" cy="${DISC / 2}" r="${DISC / 2 - 3}" fill="#FFFFFF"/></svg>`,
  );
  const face = await sharp(avatar)
    .resize(DISC - inset * 2, DISC - inset * 2, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  const badge = await sharp(plate)
    .composite([{ input: face, left: inset, top: inset }])
    .png()
    .toBuffer();

  return sharp(base)
    .composite([
      { input: badge, left: DISC_LEFT, top: Math.round((HEIGHT - DISC) / 2) },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

const out = resolve(PROJECT_ROOT, "tmp/card-gallery.png");
await mkdir(dirname(out), { recursive: true });
const png = await withMoodsan(
  await sharp(Buffer.from(svg())).png({ compressionLevel: 9 }).toBuffer(),
);
await writeFile(out, png);
console.log(
  `🖼  วาดแถบหัวการ์ดแล้ว: ${out} (${Math.round(png.byteLength / 1024)}KB · ${WIDTH}×${HEIGHT})`,
);
