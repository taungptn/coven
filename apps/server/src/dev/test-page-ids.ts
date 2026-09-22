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

console.log(failures === 0 ? "\nผ่านทั้งหมด" : "\nไม่ผ่าน " + failures + " ไฟล์");
process.exit(failures === 0 ? 0 : 1);
