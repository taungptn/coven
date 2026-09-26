/**
 * สร้างภาพเมนูลัด และติดตั้งขึ้น LINE OA
 *
 * แยกเป็นสองขั้นโดยตั้งใจ — ขั้นสร้างภาพไม่แตะบัญชีจริงเลย ดูภาพให้พอใจก่อน
 * ค่อยสั่ง --apply ซึ่งเปลี่ยนสิ่งที่ครูทุกคนเห็นทันทีโดยไม่ต้องรอรอบ deploy
 *
 *   # 1) สร้างภาพไว้ดูก่อน (ไม่แตะ LINE)
 *   pnpm --filter @coven/server exec tsx src/dev/setup-rich-menu.ts
 *
 *   # 2) พอใจแล้วค่อยติดตั้งจริง
 *   pnpm --filter @coven/server exec tsx src/dev/setup-rich-menu.ts --apply
 *
 * ตัวเลือก:
 *   --out <ไฟล์>    ที่เก็บภาพที่สร้าง (ค่าเริ่มต้น tmp/rich-menu.jpg)
 *   --image <ไฟล์>  ใช้ภาพที่มีอยู่แล้วแทนการวาดใหม่ — สำหรับติดตั้งจากเครื่อง
 *                   ที่ไม่มีฟอนต์ไทย (เช่น container บน VPS) ให้วาดจาก mac แล้วส่งไฟล์ไป
 *   --keep-old      ไม่ลบเมนูเก่าชื่อเดียวกันทิ้ง
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

import { config, PROJECT_ROOT } from "../config.js";
import { createLineClient } from "../line/client.js";
import {
  RICH_MENU_EXT,
  RICH_MENU_MIME,
  renderRichMenuImage,
} from "../line/rich-menu-image.js";
import {
  buildRichMenuDefinition,
  MENU_TILES,
  MAX_ACTION_LABEL,
  RICH_MENU_NAME,
} from "../line/rich-menu.js";

/** LINE ไม่รับไฟล์เกิน 1MB */
const MAX_IMAGE_BYTES = 1024 * 1024;

interface Args {
  apply: boolean;
  keepOld: boolean;
  out: string;
  image?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false, keepOld: false, out: `tmp/rich-menu.${RICH_MENU_EXT}` };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") args.apply = true;
    else if (arg === "--keep-old") args.keepOld = true;
    else if (arg === "--out" || arg === "--image") {
      const value = argv[i + 1];
      if (!value) throw new Error(`${arg} ต้องตามด้วยพาธไฟล์`);
      if (arg === "--out") args.out = value;
      else args.image = value;
      i += 1;
    } else {
      throw new Error(`ไม่รู้จักตัวเลือก ${arg}`);
    }
  }

  return args;
}

function toAbsolute(path: string): string {
  return isAbsolute(path) ? path : resolve(PROJECT_ROOT, path);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  const image = args.image
    ? await readFile(toAbsolute(args.image))
    : await renderRichMenuImage();

  if (image.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(
      `ภาพใหญ่ ${Math.round(image.byteLength / 1024)}KB — LINE รับไม่เกิน 1MB`,
    );
  }

  if (!args.image) {
    const out = toAbsolute(args.out);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, image);
    console.log(`🖼  วาดภาพเมนูแล้ว: ${out} (${Math.round(image.byteLength / 1024)}KB)`);
  }

  /**
   * พิมพ์จากโครงที่จะส่งให้ LINE จริง ไม่ใช่จาก MENU_TILES
   * เพราะบางปุ่มเปลี่ยนปลายทางตามค่าใน .env (ปุ่มตรวจสอบแก้ไขรายงานชี้ไป LIFF เมื่อตั้ง LIFF_ID)
   * ถ้าพิมพ์จากผังตั้งต้น บรรทัดนี้จะโกหกว่าปุ่มยังเป็น postback อยู่
   */
  const definition = buildRichMenuDefinition();

  console.log(`\nปุ่มบนเมนู ${definition.areas.length} ปุ่ม:`);
  for (const area of definition.areas) {
    const { x, y, width, height } = area.bounds;
    /**
     * แสดงปลายทางด้วย ไม่ใช่แค่ชนิด — ปุ่มชนิด message ส่งคำที่ต้องตรงกับคำหลัก
     * ใน OA Manager เป๊ะ ๆ ไม่เห็นคำตอนตรวจก็ตรวจไม่ได้ว่าตรงหรือเปล่า
     */
    const target =
      area.action.type === "uri"
        ? ` → ${area.action.uri}`
        : area.action.type === "message"
          ? ` → พิมพ์ "${area.action.text}" (ต้องตรงกับคำหลักใน OA Manager)`
          : "";
    console.log(
      `  • ${area.action.label.padEnd(24)} ${area.action.type.padEnd(10)} ` +
        `[${x},${y} ${width}×${height}]${target}`,
    );
  }

  if (!args.apply) {
    console.log(
      "\nยังไม่ได้ติดตั้งขึ้น LINE — เปิดไฟล์ภาพดูให้พอใจก่อน\n" +
        "พอใจแล้วสั่งซ้ำโดยเติม --apply",
    );
    return;
  }

  if (!config.line.enabled) {
    throw new Error(
      "ยังไม่ได้ตั้ง LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN ใน .env",
    );
  }

  /**
   * ตรวจความยาว label ก่อนแตะ LINE เลย
   *
   * LINE ปฏิเสธทั้งคำขอถ้ามี label ไหนยาวเกิน ๒๐ ตัว และข้อความ error ของมัน
   * บอกแค่เลขช่อง (areas[3]) ไม่บอกว่าปุ่มไหน — ตรวจเองตรงนี้ชื่อปุ่มจะอยู่ในมือ
   */
  const tooLong = definition.areas.filter(
    (area) => area.action.label.length > MAX_ACTION_LABEL,
  );
  if (tooLong.length > 0) {
    for (const area of tooLong) {
      console.error(
        `❌ label ยาว ${area.action.label.length} ตัว (เกิน ${MAX_ACTION_LABEL}): "${area.action.label}"`,
      );
    }
    console.error("แก้ label ใน line/rich-menu.ts ให้สั้นลงก่อน — ยังไม่ได้แตะเมนูบน LINE");
    process.exitCode = 1;
    return;
  }

  const client = createLineClient();

  /**
   * **สร้างใหม่ให้สำเร็จก่อน แล้วค่อยลบของเก่า** — เคยทำกลับลำดับแล้วเจ็บมาแล้ว
   *
   * ลบเมนูเก่าไปก่อน พอสร้างใหม่ล้ม (label ยาวเกิน) ครูทั้งโรงเรียนเหลือแชทเปล่า ๆ
   * ไม่มีเมนูให้กดเลย ทั้งที่ความผิดพลาดเป็นแค่ชื่อปุ่มยาวไปเจ็ดตัว
   * ลำดับนี้อย่างแย่ที่สุดคือเหลือเมนูซ้ำ ซึ่งลบทีหลังได้เสมอ
   */
  const richMenuId = await client.createRichMenu(definition);
  console.log(`✅ สร้างเมนู ${richMenuId}`);

  // ไฟล์ที่ส่งมาเองด้วย --image อาจเป็น PNG ก็ได้ — ดูจากนามสกุล ไม่ใช่เดาว่าเป็นชนิดเดียวกับที่วาดเอง
  const mime =
    args.image && /\.png$/i.test(args.image) ? "image/png" : RICH_MENU_MIME;
  await client.uploadRichMenuImage(richMenuId, image, mime);
  console.log("✅ อัปโหลดภาพแล้ว");

  await client.setDefaultRichMenu(richMenuId);
  console.log("✅ ตั้งเป็นเมนูเริ่มต้นของครูทุกคนแล้ว");

  /**
   * เก็บของเก่าหลังตัวใหม่ใช้งานได้แล้ว — LINE เก็บเมนูเก่าไว้ให้ทุกอัน
   * (โควตา 1,000 อัน/บัญชี) ติดตั้งซ้ำสิบครั้งโดยไม่ลบ = ขยะสิบอัน
   * ลบไม่สำเร็จก็แค่เตือน ไม่ล้มทั้งคำสั่ง เพราะเมนูใหม่ใช้งานได้แล้ว
   */
  if (!args.keepOld) {
    const existing = await client.listRichMenus();
    for (const menu of existing.filter(
      (item) => item.name === RICH_MENU_NAME && item.richMenuId !== richMenuId,
    )) {
      await client
        .deleteRichMenu(menu.richMenuId)
        .then(() => console.log(`🗑  ลบเมนูเก่า ${menu.richMenuId}`))
        .catch((error: unknown) =>
          console.warn(`⚠️  ลบเมนูเก่า ${menu.richMenuId} ไม่สำเร็จ:`, error),
        );
    }
  }

  console.log(
    "\nเปิดแชท LINE ของ OA แล้วดึงหน้าจอลงเพื่อรีเฟรช ถ้ายังเห็นเมนูเก่าให้ปิดเปิดแอปใหม่",
  );
}

main().catch((error: unknown) => {
  console.error("ติดตั้งเมนูลัดไม่สำเร็จ:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
