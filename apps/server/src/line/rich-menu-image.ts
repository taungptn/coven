/**
 * วาดภาพเมนูลัด (2500×1686) จากผังใน rich-menu.ts
 *
 * วาดเป็น SVG แล้วให้ sharp แปลงเป็น PNG — sharp มีอยู่แล้วในโปรเจกต์ (ใช้ย่อรูปเกียรติบัตร)
 * จึงไม่ต้องเพิ่ม dependency ใด ๆ และไม่ต้องเปิดโปรแกรมออกแบบเพื่อขยับปุ่มทีละครั้ง
 *
 * เคยลองแนวสีน้ำ/ลายเส้นเทียนด้วยฟิลเตอร์ SVG (feTurbulence + feDisplacementMap) มาแล้ว
 * ทำได้จริง แต่เจ้าของระบบเลือกแบบเส้นเรียบนี้เพราะอ่านง่ายกว่าตอนย่อลงในแชท
 * ถ้าวันหนึ่งอยากกลับไปทางนั้น จุดที่ต้องแก้คือ ICONS กับ drawTile เท่านั้น
 *
 * ⚠ ตัวอักษรไทยใน SVG อาศัยฟอนต์ของ "เครื่องที่รันสคริปต์" ไม่ใช่ของเซิร์ฟเวอร์
 * บนเครื่อง mac มี Thonburi ให้อยู่แล้ว ส่วนใน container ที่ไม่มีฟอนต์ไทยจะได้กล่องสี่เหลี่ยม
 * จึงควรสร้างภาพจากเครื่องตัวเอง แล้วส่งไฟล์ไปติดตั้ง (ดู dev/setup-rich-menu.ts --image)
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

import {
  MENU_TILES,
  RICH_MENU_HEIGHT,
  RICH_MENU_WIDTH,
  type MenuTile,
} from "./rich-menu.js";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * ตราที่มุมบนซ้าย — ไล่หาตามลำดับ
 *
 * วางโลโก้โรงเรียนไว้ที่ assets/logo.png แล้วมันจะถูกใช้แทน
 * ไม่มีก็ใช้หน้าน้องมุดสัง ซึ่งเป็นหน้าที่ครูเห็นในแชทอยู่แล้ว จึงจำได้ว่านี่คือระบบเดียวกัน
 */
export const LOGO_CANDIDATES = [
  resolve(here, "assets/logo.png"),
  resolve(here, "../admin/avatars/moodsan.png"),
];

/** ด้านของกรอบโลโก้ที่มุมบนซ้าย */
const LOGO_BOX = 200;
const LOGO_MARGIN = 70;
/** ตัวการ์ตูนวางบนแผ่นกลม เว้นขอบไว้ไม่ให้หูชนเส้นวง */
const LOGO_INSET = 36;

/** วงกลมรูปน้องมุดสังในช่องที่ไม่มีหน้าที่ — ใหญ่กว่าตรามุมบนซ้ายมาก */
const PORTRAIT_BOX = 430;
const PORTRAIT_INSET = 26;

/** LINE รับทั้ง PNG และ JPEG — ภาพชุดนี้เป็นสีพื้นเรียบ PNG จึงทั้งเล็กและคมกว่า */
export const RICH_MENU_MIME = "image/png";
export const RICH_MENU_EXT = "png";

const FONT = "'Noto Sans Thai','Thonburi','Sarabun','Arial Unicode MS',sans-serif";

const COLORS = {
  /**
   * ชุดเดียวกับหน้า dashboard และหน้าครู: พื้นงาช้างอุ่น + สีเน้นส้มของน้องมุดสัง
   *   #F9871A ตัวแมว · #C9600F ลายและขอบ · #2A251E ตัวหนังสือ
   *
   * เคยลองถมส้มทั้งช่องแล้วดังเกินไปเมื่อกินพื้นที่ครึ่งจอ
   * ส้มจึงอยู่แค่ไอคอน ตัวหนังสือของช่องหลัก และวงขอบรอบหน้าน้องมุดสัง
   */
  primary: "#FBEBD9",
  primaryText: "#8F4A0C",
  primaryHint: "#A9784F",
  accentBg: "#F7F3EA",
  accentText: "#2A251E",
  plainBg: "#FFFDF9",
  plainText: "#2A251E",
  icon: "#C9600F",
  primaryIcon: "#C9600F",
  line: "#E4DED1",
  /** ส้มสดของตัวแมว — วงขอบแผ่นโลโก้ */
  stripe: "#F9871A",
  badge: "#FFFDF9",
} as const;

/** เส้นไอคอนวาดในกล่อง 100×100 แล้วค่อยย่อ/ขยายเข้าไปในช่อง */
const ICONS: Record<MenuTile["icon"], string> = {
  certificate:
    '<circle cx="50" cy="40" r="26"/>' +
    '<path d="M50 26v14l9 6"/>' +
    '<path d="M34 62 26 94l24-12 24 12-8-32"/>',
  camera:
    '<path d="M10 34h18l9-12h26l9 12h18a6 6 0 0 1 6 6v42a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V40a6 6 0 0 1 6-6z"/>' +
    '<circle cx="50" cy="60" r="17"/>',
  clipboard:
    '<path d="M30 18h-6a8 8 0 0 0-8 8v58a8 8 0 0 0 8 8h52a8 8 0 0 0 8-8V26a8 8 0 0 0-8-8h-6"/>' +
    '<rect x="34" y="8" width="32" height="20" rx="6"/>' +
    '<path d="M34 56l11 11 21-24"/>',
  calendar:
    '<rect x="10" y="22" width="80" height="70" rx="9"/>' +
    '<path d="M10 44h80M32 10v22M68 10v22"/>' +
    '<path d="M32 62h10M46 62h10M60 62h10M32 78h10M46 78h10"/>',
  gallery:
    // โฟลเดอร์ที่มีรูปอยู่ข้างใน — ภูเขากับดวงอาทิตย์เป็นสัญลักษณ์สากลของ "รูป"
    '<path d="M8 26a8 8 0 0 1 8-8h22l10 12h28a8 8 0 0 1 8 8v46a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8z"/>' +
    '<circle cx="34" cy="50" r="6"/>' +
    '<path d="M18 78l18-18 12 12 14-16 20 22"/>',
  form:
    '<path d="M26 8h30l22 22v62a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6z"/>' +
    '<path d="M56 8v24h22"/>' +
    '<path d="M34 52h32M34 68h22"/>',
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** ไอคอนหนึ่งตัว วางกึ่งกลางที่ (cx, cy) ให้สูงเท่า size */
export function icon(name: MenuTile["icon"], cx: number, cy: number, size: number, color: string): string {
  const scale = size / 100;
  const x = cx - size / 2;
  const y = cy - size / 2;
  return (
    `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${color}" ` +
    `stroke-width="6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`
  );
}

function lines(
  text: string,
  cx: number,
  top: number,
  fontSize: number,
  lineHeight: number,
  color: string,
  weight = 700,
): string {
  return text
    .split("\n")
    .map(
      (line, index) =>
        `<text x="${cx}" y="${top + index * lineHeight}" text-anchor="middle" ` +
        `font-family="${FONT}" font-size="${fontSize}" font-weight="${weight}" ` +
        `fill="${color}">${escapeXml(line)}</text>`,
    )
    .join("");
}

/** แผ่นกลมรองตัวการ์ตูน — วาดไว้เสมอ ตัวรูปค่อยไปวางทับตอน composite */
function logoBadge(cx: number, cy: number): string {
  return (
    `<circle cx="${cx}" cy="${cy}" r="${LOGO_BOX / 2}" fill="${COLORS.badge}"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${LOGO_BOX / 2}" fill="none" stroke="${COLORS.stripe}" stroke-width="5"/>`
  );
}

/**
 * ตำแหน่งและขนาดของช่องไอคอนในแต่ละช่อง
 *
 * แยกออกมาเพราะช่องที่ใช้ "หน้าน้องมุดสัง" แทนไอคอน ต้องเอารูปจริงไปวางทับ
 * ตอน composite ซึ่งเป็นคนละขั้นกับการวาด SVG — ถ้าต่างคนต่างคำนวณเอง
 * รูปจะเยื้องจากที่ควรอยู่ทันทีที่มีใครแก้ขนาดป้ายหรือบรรทัดคำใบ้
 */
export function iconRect(tile: MenuTile): { left: number; top: number; size: number } {
  const { x, y, width, height } = tile.bounds;
  const isBig = tile.tone !== "plain";
  const lineHeight = isBig ? 124 : 96;
  const labelLines = tile.label.split("\n").length;
  const size = isBig ? 150 : 120;
  const blockHeight = size + 60 + labelLines * lineHeight + (tile.hint ? 70 : 0);
  const top = y + (height - blockHeight) / 2;
  return { left: x + (width - size) / 2, top, size };
}

/** ขนาดหน้าน้องมุดสังเมื่อใช้แทนไอคอน — ใหญ่กว่าไอคอนเส้นนิดหน่อยให้น้ำหนักเท่ากัน */
const FACE_SCALE = 1.45;

function drawTile(tile: MenuTile): string {
  const { x, y, width, height } = tile.bounds;
  const cx = x + width / 2;

  const background =
    tile.tone === "primary"
      ? COLORS.primary
      : tile.tone === "accent"
        ? COLORS.accentBg
        : COLORS.plainBg;
  const textColor =
    tile.tone === "primary"
      ? COLORS.primaryText
      : tile.tone === "accent"
        ? COLORS.accentText
        : COLORS.plainText;
  const iconColor = tile.tone === "primary" ? COLORS.primaryIcon : COLORS.icon;

  const parts: string[] = [
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${background}"/>`,
  ];

  /* ช่องรูปน้องมุดสัง — วาดแค่วงกลมรอง ตัวรูปไปวางทับตอน composite */
  if (tile.portrait) {
    const pcy = y + height / 2;
    parts.push(
      `<circle cx="${cx}" cy="${pcy}" r="${PORTRAIT_BOX / 2}" fill="${COLORS.badge}"/>` +
        `<circle cx="${cx}" cy="${pcy}" r="${PORTRAIT_BOX / 2}" fill="none" ` +
        `stroke="${COLORS.stripe}" stroke-width="6"/>`,
    );
    return parts.join("");
  }

  const isBig = tile.tone !== "plain";
  const labelSize = isBig ? 104 : 78;
  const lineHeight = isBig ? 124 : 96;
  const labelLines = tile.label.split("\n").length;

  const slot = iconRect(tile);
  const iconSize = slot.size;
  const blockTop = slot.top;

  /* ช่องที่ใช้หน้าน้องมุดสังแทนไอคอน เว้นที่ไว้เฉย ๆ ตัวรูปไปวางทับตอน composite
     ไม่วาดวงกลมรองด้วย — หน้าตัวการ์ตูนมีขอบของตัวเองอยู่แล้ว */
  if (!tile.face) {
    parts.push(icon(tile.icon, cx, blockTop + iconSize / 2, iconSize, iconColor));
  }

  const labelTop = blockTop + iconSize + 60 + labelSize * 0.8;
  parts.push(lines(tile.label, cx, labelTop, labelSize, lineHeight, textColor));

  if (tile.hint) {
    const hintColor = tile.tone === "primary" ? COLORS.primaryHint : "#8A7460";
    parts.push(
      lines(
        tile.hint,
        cx,
        labelTop + (labelLines - 1) * lineHeight + 78,
        46,
        58,
        hintColor,
        400,
      ),
    );
  }

  return parts.join("");
}

/** เส้นคั่นระหว่างช่อง — วาดทีหลังทุกช่องเพื่อไม่ให้พื้นหลังทับ */
function dividers(): string {
  const row = RICH_MENU_HEIGHT / 2;
  const thickness = 3;
  const vertical = MENU_TILES.filter((tile) => tile.bounds.x > 0 && tile.tone === "plain")
    .map(
      (tile) =>
        `<rect x="${tile.bounds.x - thickness / 2}" y="${row + 40}" width="${thickness}" ` +
        `height="${row - 80}" fill="${COLORS.line}"/>`,
    )
    .join("");
  return `${vertical}<rect x="0" y="${row - thickness / 2}" width="${RICH_MENU_WIDTH}" height="${thickness}" fill="${COLORS.line}"/>`;
}

export function buildRichMenuSvg(): string {
  const tiles = MENU_TILES.map((tile) => drawTile(tile)).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${RICH_MENU_WIDTH}" height="${RICH_MENU_HEIGHT}" ` +
    `viewBox="0 0 ${RICH_MENU_WIDTH} ${RICH_MENU_HEIGHT}">` +
    `<rect width="${RICH_MENU_WIDTH}" height="${RICH_MENU_HEIGHT}" fill="${COLORS.plainBg}"/>` +
    tiles +
    dividers() +
    "</svg>"
  );
}

/**
 * สร้างไฟล์ภาพของเมนู
 *
 * LINE จำกัดไฟล์ไม่เกิน 1MB — ภาพนี้เป็นสีพื้นกับตัวอักษร บีบแล้วเหลือหลักร้อย KB
 * ถ้าวันหนึ่งใส่ภาพถ่ายหรือไล่เฉดจนเกิน ให้เปลี่ยนไปออกเป็น JPEG คุณภาพ 88
 * (ต้องตั้ง chromaSubsampling 4:4:4 ด้วย ไม่งั้นขอบสระไทยเลอะ)
 */
export async function renderRichMenuImage(): Promise<Buffer> {
  const base = sharp(Buffer.from(buildRichMenuSvg())).png({ compressionLevel: 9 });

  let logo: Buffer | undefined;
  for (const path of LOGO_CANDIDATES) {
    logo = await readFile(path).catch(() => undefined);
    if (logo) break;
  }

  if (!logo) return base.toBuffer();

  /**
   * รูปน้องมุดสังถูกวางสองที่ที่ขนาดต่างกัน — ตรามุมบนซ้ายของช่องแรก
   * กับรูปเต็มช่องของช่องที่ยังไม่มีหน้าที่ ย่อทีละขนาดตามที่ต้องใช้จริง
   */
  const overlays: { input: Buffer; left: number; top: number }[] = [];

  const fit = async (box: number): Promise<Buffer> =>
    sharp(logo)
      .resize(box, box, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

  for (const tile of MENU_TILES) {
    if (tile.withLogo) {
      overlays.push({
        input: await fit(LOGO_BOX - LOGO_INSET * 2),
        left: Math.round(tile.bounds.x + LOGO_MARGIN + LOGO_INSET),
        top: Math.round(tile.bounds.y + LOGO_MARGIN + LOGO_INSET),
      });
    }
    if (tile.face) {
      const slot = iconRect(tile);
      const size = Math.round(slot.size * FACE_SCALE);
      overlays.push({
        input: await fit(size),
        left: Math.round(slot.left + (slot.size - size) / 2),
        top: Math.round(slot.top + (slot.size - size) / 2),
      });
    }
    if (tile.portrait) {
      const size = PORTRAIT_BOX - PORTRAIT_INSET * 2;
      overlays.push({
        input: await fit(size),
        left: Math.round(tile.bounds.x + (tile.bounds.width - size) / 2),
        top: Math.round(tile.bounds.y + (tile.bounds.height - size) / 2),
      });
    }
  }

  if (overlays.length === 0) return base.toBuffer();
  return base.composite(overlays).png({ compressionLevel: 9 }).toBuffer();
}
