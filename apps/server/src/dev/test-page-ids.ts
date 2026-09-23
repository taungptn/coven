/**
 * ดักบั๊ก "getElementById ของ id ที่ไม่มีใครสร้าง" — ไม่เรียกโมเดล ไม่แตะฐานข้อมูล
 *
 * ที่มา: teacher/page.ts ผูก onchange ของ f_image2 แต่มาร์กอัปไม่เคยสร้างช่องนั้นเลย
 * getElementById คืน null แล้วโยนกลางคัน ที่เหลือของฟังก์ชันไม่ได้ทำงาน —
 * ปุ่มบันทึก ปุ่มลบ และตัวช่วยพิมพ์ตายเงียบ ไม่มี error ให้ใครเห็นเพราะเป็น async
 * ที่ถูกเรียกลอย ๆ ครูแก้รายงานตัวเองไม่ได้อยู่นานโดยไม่มีอะไรฟ้อง
 *
 * หลักการตรวจ: ชื่อ id ที่โผล่ **ครั้งเดียวในไฟล์** และครั้งนั้นอยู่ใน getElementById
 * แปลว่าไม่มีที่ไหนสร้างมันขึ้นมา — ของจริงต้องโผล่อย่างน้อยสองที่เสมอ
 * (ที่สร้าง กับ ที่หยิบ) ตรวจแบบข้อความล้วน จึงไม่ต้องลง jsdom บน VPS 2GB
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const FILES = ["teacher/page.ts", "admin/page.ts"];

let failures = 0;

for (const relative of FILES) {
  const source = await readFile(join(here, "..", relative), "utf8");

  // ชื่อที่ถูกหยิบมาใช้ — ทั้ง getElementById และ $("#ชื่อ") ที่ admin ใช้
  const used = new Set<string>();
  for (const m of source.matchAll(/getElementById\(\s*["']([A-Za-z0-9_-]+)["']/g)) {
    used.add(m[1]!);
  }
  for (const m of source.matchAll(/\$\(\s*["']#([A-Za-z0-9_-]+)["']/g)) {
    used.add(m[1]!);
  }

  const orphans: string[] = [];
  for (const id of used) {
    /**
     * นับทุกที่ที่ชื่อนี้โผล่เป็นคำเต็ม — ที่สร้าง (id="x") ที่ชี้ (for="x")
     * และที่ส่งเป็นอาร์กิวเมนต์ให้ตัวช่วยสร้างช่อง ล้วนนับหมด
     * เหลือครั้งเดียวเมื่อไหร่ แปลว่ามีแต่คนหยิบ ไม่มีคนสร้าง
     */
    const times = [...source.matchAll(new RegExp("\\b" + id + "\\b", "g"))].length;
    if (times <= 1) orphans.push(id);
  }

  if (orphans.length === 0) {
    console.log("✅ " + relative + " — ตรวจ " + used.size + " id ไม่มีตัวกำพร้า");
  } else {
    console.log("❌ " + relative + " — id ที่ไม่มีใครสร้าง: " + orphans.join(", "));
    failures++;
  }
}

/**
 * ตรวจสคริปต์ของหน้าเว็บด้วยตัวแปล JS จริง
 *
 * ทั้งสองไฟล์เก็บหน้าเว็บเป็น String.raw ก้อนเดียว **tsc มองไม่เห็นข้างในเลย**
 * เครื่องหมายคำพูดเพี้ยนตัวเดียวก็หน้าขาวทั้งหน้าโดย typecheck ผ่านฉลุย
 * (เคยเกิดมาแล้วตอนเขียนหน้าจัดหมวดหมู่ — ปิดสตริงด้วย " ทั้งที่เปิดด้วย ')
 *
 * และตรวจด้วยว่าฟังก์ชันที่ถูกเรียกมีคนนิยามไว้จริง — showTaxonomy ถูกเรียก
 * ตั้งแต่ commit แรกโดยไม่เคยมีตัวฟังก์ชัน กดเมนูแล้ว ReferenceError ทั้งหน้า
 */
const PAGES = [
  { file: "teacher/page.ts", render: "teacherHtml" },
  { file: "admin/page.ts", render: "adminHtml" },
];

for (const page of PAGES) {
  const source = await readFile(join(here, "..", page.file), "utf8");

  // เอาเฉพาะเนื้อใน <script> ที่ไม่ใช่ src ภายนอก
  const scripts = [...source.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1]!)
    .join("\n;\n");

  if (scripts.trim().length === 0) {
    console.log("❌ " + page.file + " — หาสคริปต์ในหน้าไม่เจอ (รูปแบบไฟล์เปลี่ยนไปหรือเปล่า)");
    failures++;
    continue;
  }

  try {
    new vm.Script(scripts, { filename: page.file });
    console.log("✅ " + page.file + " — สคริปต์แปลผ่าน (" + scripts.split("\n").length + " บรรทัด)");
  } catch (error) {
    console.log("❌ " + page.file + " — สคริปต์แปลไม่ผ่าน: " + (error as Error).message);
    failures++;
    continue;
  }

  /**
   * ฟังก์ชันที่ถูกเรียกแต่ไม่มีใครนิยาม
   *
   * ดูเฉพาะชื่อที่ขึ้นต้นด้วย show/render/paint/sync/wire ซึ่งเป็นฟังก์ชันของหน้านี้เอง
   * ไม่ใช่ของเบราว์เซอร์หรือไลบรารี — กันการฟ้องผิดโดยไม่ต้องไล่รายชื่อ built-in ทั้งหมด
   */
  const defined = new Set(
    [...scripts.matchAll(/function\s+([A-Za-z0-9_$]+)/g)].map((m) => m[1]!),
  );
  for (const m of scripts.matchAll(/\b(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:function|\()/g)) {
    defined.add(m[1]!);
  }

  const missing = new Set<string>();
  // ต้องไม่ใช่การเรียกเมท็อด — dialog.showModal() ของเบราว์เซอร์ก็ขึ้นต้นด้วย show
  for (const m of scripts.matchAll(/(?<![.$\w])((?:show|render|paint|sync|wire)[A-Z][A-Za-z0-9_$]*)\s*\(/g)) {
    if (!defined.has(m[1]!)) missing.add(m[1]!);
  }

  if (missing.size === 0) {
    console.log("✅ " + page.file + " — ฟังก์ชันที่เรียกมีครบ");
  } else {
    console.log("❌ " + page.file + " — เรียกฟังก์ชันที่ไม่มีใครนิยาม: " + [...missing].join(", "));
    failures++;
  }
}

console.log(failures === 0 ? "\nผ่านทั้งหมด" : "\nไม่ผ่าน " + failures + " ข้อ");
process.exit(failures === 0 ? 0 : 1);
