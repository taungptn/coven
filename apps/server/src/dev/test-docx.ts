/**
 * ตรวจตัวเขียนไฟล์ .docx — ไม่เรียกโมเดล ไม่แตะฐานข้อมูล ไม่แตะเครือข่าย
 *
 * สิ่งที่ตรวจคือของที่ **พังแบบเงียบ**: ไฟล์เปิดได้ปกติแต่ตัวหนังสือไทยออกมา
 * ผิดขนาด เพราะ Word แยก "ตัวอักษรธรรมดา" กับ "complex script" ออกจากกัน
 * แล้วภาษาไทยไปใช้ชุดหลัง — ตั้ง w:sz อย่างเดียวจึงไม่มีผลกับตัวหนังสือไทยเลย
 */
import { buildDocx, buildDocxParts, escapeXml, type DocxImage } from "../docx/document.js";

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  console.log((ok ? "✅ " : "❌ ") + label + (ok || !detail ? "" : "\n      " + detail));
  if (!ok) failures++;
}

const image = (seed: number): DocxImage => ({
  data: Buffer.from([0x89, 0x50, 0x4e, 0x47, seed]),
  extension: ".png",
  width: 800,
  height: 600,
});

const parts = buildDocxParts([
  { kind: "heading", text: "หัวเรื่อง & <ทดสอบ>" },
  { kind: "text", text: "ข้อความปกติ" },
  {
    kind: "table",
    rows: [
      { images: [image(1), image(2)], lines: ["24 กรกฎาคม 2569", "ชื่อรายการ"] },
      { images: [], lines: ["1 เมษายน 2569"] },
    ],
  },
]);

const doc = parts["word/document.xml"]!.toString("utf8");
const rels = parts["word/_rels/document.xml.rels"]!.toString("utf8");

check("มีชิ้นส่วนครบตามที่ Word ต้องการ",
  ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml",
   "word/_rels/document.xml.rels"].every((name) => parts[name] !== undefined));

check("หัวเรื่อง 18pt (w:sz=36) และตั้ง szCs คู่เสมอ",
  doc.includes('<w:sz w:val="36"/><w:szCs w:val="36"/>'),
  "ไม่ตั้ง szCs ตัวหนังสือไทยจะไม่เป็น 18pt");
check("ตัวอื่น 16pt (w:sz=32) และตั้ง szCs คู่เสมอ",
  doc.includes('<w:sz w:val="32"/><w:szCs w:val="32"/>'));
check("หัวเรื่องหนา และตั้ง bCs คู่กับ b",
  doc.includes("<w:b/><w:bCs/>"),
  "ไม่ตั้ง bCs ตัวหนังสือไทยจะไม่หนา");
check("ฟอนต์ตั้งครบสามช่อง รวม w:cs ซึ่งเป็นช่องที่ภาษาไทยใช้จริง",
  doc.includes('w:ascii="TH Sarabun New"') && doc.includes('w:cs="TH Sarabun New"'));

check("อักขระพิเศษถูก escape ไม่ทำให้ XML เสีย",
  doc.includes("&amp;") && doc.includes("&lt;") && !doc.includes("& <"),
  escapeXml("a & <b>"));

check("ตารางมีสองคอลัมน์", (doc.match(/<w:gridCol /g) ?? []).length === 2);
check("ช่องที่ไม่มีรูปยังมีย่อหน้าอยู่ข้างใน",
  !doc.includes("<w:tcPr><w:tcW") || !/<\/w:tcPr><\/w:tc>/.test(doc),
  "ช่องตารางว่างเปล่าทำให้ Word ฟ้องว่าไฟล์เสีย");

check("รูปสองใบในแถวเดียวกันวางซ้อนกันในช่องแรก",
  (doc.match(/<w:drawing>/g) ?? []).length === 2);
check("รูปทุกใบมี relation ที่ประกาศไว้จริง",
  [...doc.matchAll(/r:embed="(rId\d+)"/g)].every((m) => rels.includes('Id="' + m[1] + '"')));

/* รูปเดียวกันใช้ซ้ำต้องไม่ถูกฝังสองรอบ ไม่งั้นรายงานทั้งโรงเรียนบวมเป็นเท่าตัว */
const twice = buildDocxParts([
  { kind: "table", rows: [{ images: [image(9), image(9)], lines: ["x"] }] },
]);
check("รูปเดียวกันฝังลงไฟล์ครั้งเดียว",
  Object.keys(twice).filter((n) => n.startsWith("word/media/")).length === 1);

const file = buildDocx([{ kind: "text", text: "สวัสดี" }]);
check("ไฟล์ที่ได้เป็นซิปจริง (ขึ้นต้นด้วย PK)", file.subarray(0, 2).toString() === "PK");
check("มี End of central directory ปิดท้าย",
  file.subarray(file.length - 22, file.length - 18).readUInt32LE(0) === 0x06054b50);

console.log(failures === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failures} ข้อ`);
process.exit(failures === 0 ? 0 : 1);
