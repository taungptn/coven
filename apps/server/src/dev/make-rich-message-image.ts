/**
 * วาดรูปสำหรับ "Rich Message" ใน LINE OA Manager — แบ่งครึ่งเป็นสองปุ่ม
 *
 *   pnpm --filter @coven/server exec tsx src/dev/make-rich-message-image.ts
 *
 * Rich Message คือรูปหนึ่งใบที่ OA Manager แบ่งเป็นพื้นที่กดได้หลายช่องตามแม่แบบ
 * ที่เลือก — ตัวรูปต้องวาดให้ตรงกับแม่แบบเอง ระบบไม่ได้วาดเส้นแบ่งให้
 *
 * 1040×585 แบ่งครึ่งตามแนวตั้ง = ช่องละ **520×585**
 *
 * ใช้ไอคอนและฟอนต์ชุดเดียวกับเมนูลัด (line/rich-menu-image.ts) แต่เปลี่ยนเป็น
 * โทนอ่อนแบบหน้าครู เพราะรูปนี้ไปอยู่ในสายแชทปนกับข้อความ ไม่ใช่แถบเมนูด้านล่าง
 * สีเข้มเต็มใบจะดังกว่าทุกอย่างรอบตัวจนรบกวนสายตา
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import sharp from "sharp";

import { PROJECT_ROOT } from "../config.js";
import { icon } from "../line/rich-menu-image.js";

const FONT = "'Noto Sans Thai','Thonburi','Sarabun','Arial Unicode MS',sans-serif";
const WIDTH = 1040;
const HEIGHT = 585;
const HALF = WIDTH / 2;

/** โทนสีชุดเดียวกับหน้าครู (teacher/page.ts :root) */
const COLORS = {
  /**
   * สองฝั่งสีเดียวกัน แยกด้วยเส้นคั่นอย่างเดียว
   *
   * เคยไล่สีต่างกันนิดเดียวเพื่อให้เห็นว่าเป็นสองปุ่ม แต่บนจอมือถือที่ปรับความสว่าง
   * อัตโนมัติ มันอ่านออกเป็น "ฝั่งหนึ่งจางกว่า" มากกว่า "สองปุ่ม" ซึ่งดูเหมือนภาพเพี้ยน
   */
  left: "#fff7ea", // --bg
  right: "#fff7ea", // --bg (เหมือนกันโดยตั้งใจ)
  divider: "#f2e4d0", // --line
  icon: "#c9600f", // --brand
  ink: "#33261b", // --ink
  soft: "#7b6a57", // --soft
};

const escapeXml = (text: string): string =>
  text.replace(/[<>&'"]/g, (c) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c] ?? c,
  );

/**
 * ครึ่งหนึ่งของรูป — ไอคอนบน ป้ายล่าง จัดกลางทั้งคู่
 *
 * วางป้ายด้วย dominant-baseline ไม่ใช่กะค่า y เอง เพราะสระบนกับวรรณยุกต์ไทย
 * ทำให้กะด้วยตาพลาดเสมอ และพลาดคนละแบบกันในแต่ละช่อง
 */
function half(args: {
  x: number;
  background: string;
  iconName: Parameters<typeof icon>[0];
  title: string;
  hint: string;
}): string {
  const cx = args.x + HALF / 2;
  return (
    `<rect x="${args.x}" y="0" width="${HALF}" height="${HEIGHT}" fill="${args.background}"/>`
    + icon(args.iconName, cx, 228, 132, COLORS.icon)
    + `<text x="${cx}" y="372" text-anchor="middle" dominant-baseline="central" `
    + `font-family="${FONT}" font-size="54" font-weight="700" fill="${COLORS.ink}">`
    + escapeXml(args.title) + "</text>"
    + `<text x="${cx}" y="434" text-anchor="middle" dominant-baseline="central" `
    + `font-family="${FONT}" font-size="30" font-weight="400" fill="${COLORS.soft}">`
    + escapeXml(args.hint) + "</text>"
  );
}

function svg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
  ${half({
    x: 0,
    background: COLORS.left,
    iconName: "gallery",
    title: "Drive คลังภาพ",
    hint: "เกียรติบัตร รางวัล ภาพกิจกรรม",
  })}
  ${half({
    x: HALF,
    background: COLORS.right,
    iconName: "form",
    title: "ฟอร์มงานบุคคล",
    hint: "แบบฟอร์มและเอกสารที่ใช้บ่อย",
  })}
  <rect x="${HALF - 1}" y="52" width="2" height="${HEIGHT - 104}" fill="${COLORS.divider}"/>
</svg>`;
}

async function main(): Promise<void> {
  const out = resolve(PROJECT_ROOT, "tmp/rich-message.png");
  await mkdir(dirname(out), { recursive: true });
  const png = await sharp(Buffer.from(svg())).png({ compressionLevel: 9 }).toBuffer();
  await writeFile(out, png);
  console.log(`🖼  ${out} (${Math.round(png.length / 1024)}KB) · ${WIDTH}×${HEIGHT}`);
  console.log(`   แบ่งครึ่งแนวตั้ง → ช่องละ ${HALF}×${HEIGHT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
