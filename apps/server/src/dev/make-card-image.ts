/**
 * วาดรูปหัวการ์ดสำหรับ "ข้อความการ์ด" ใน LINE OA Manager
 *
 *   pnpm --filter @coven/server exec tsx src/dev/make-card-image.ts
 *
 * OA Manager ทำ Flex เองไม่ได้ (Flex เป็นของฝั่ง API) สิ่งที่ทำได้คือการ์ดแบบสินค้า
 * ซึ่งมีช่องรูปอยู่บนสุด — หัวกล่องสีจึงต้องมาเป็นรูป ไฟล์นี้วาดให้ด้วยฟอนต์และสี
 * ชุดเดียวกับเมนูลัด เพื่อให้ทุกอย่างที่ครูเห็นดูเป็นระบบเดียวกัน
 *
 * ขนาด 1040×1040 (1:1) ซึ่งเป็นสัดส่วนที่การ์ดแบบสินค้าใช้
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import sharp from "sharp";

import { PROJECT_ROOT } from "../config.js";

const FONT = "'Noto Sans Thai','Thonburi','Sarabun','Arial Unicode MS',sans-serif";
const SIZE = 1040;

const escapeXml = (text: string): string =>
  text.replace(/[<>&'"]/g, (c) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c] ?? c,
  );

/** โฟลเดอร์ซ้อนกันสามใบ สื่อว่าเป็นคลังที่มีของอยู่ข้างใน */
const artwork = `
  <g transform="translate(520 430)" fill="none" stroke="#FFFFFF" stroke-width="13"
     stroke-linecap="round" stroke-linejoin="round" opacity="0.95">
    <path d="M-150 -70h58l26 30h116a20 20 0 0 1 20 20v112a20 20 0 0 1-20 20h-200a20 20 0 0 1-20-20v-142a20 20 0 0 1 20-20z"
          opacity="0.35"/>
    <path d="M-170 -24h58l26 30h116a20 20 0 0 1 20 20v108a20 20 0 0 1-20 20h-200a20 20 0 0 1-20-20v-138a20 20 0 0 1 20-20z"
          opacity="0.6"/>
    <path d="M-190 24h58l26 30h116a20 20 0 0 1 20 20v104a20 20 0 0 1-20 20h-200a20 20 0 0 1-20-20v-134a20 20 0 0 1 20-20z"/>
    <circle cx="-96" cy="120" r="17"/>
    <path d="M-176 176l52-52 34 34 40-46 60 64"/>
  </g>`;

function svg(): string {
  const line = (text: string, y: number, size: number, weight: number, fill: string) =>
    `<text x="${SIZE / 2}" y="${y}" text-anchor="middle" font-family="${FONT}" ` +
    `font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(text)}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#E07714"/>
      <stop offset="1" stop-color="#B8530A"/>
    </linearGradient>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#bg)"/>
  ${artwork}
  ${line("คลังภาพเกียรติบัตร", 760, 92, 700, "#FFFFFF")}
  ${line("รางวัล · พัฒนาตนเอง · ไปราชการ", 848, 46, 400, "#FFE4C7")}
  ${line("ทุกปีงบประมาณ", 916, 42, 400, "#FFD3A8")}
</svg>`;
}

const out = resolve(PROJECT_ROOT, "tmp/card-gallery.png");
await mkdir(dirname(out), { recursive: true });
const png = await sharp(Buffer.from(svg())).png({ compressionLevel: 9 }).toBuffer();
await writeFile(out, png);
console.log(`🖼  วาดรูปหัวการ์ดแล้ว: ${out} (${Math.round(png.byteLength / 1024)}KB · ${SIZE}×${SIZE})`);
