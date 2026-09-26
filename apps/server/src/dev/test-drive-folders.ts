/**
 * ตรวจกฎการเลือกโฟลเดอร์บน Drive — ไม่เรียกโมเดล ไม่แตะเครือข่าย ไม่แตะฐานข้อมูล
 *
 * กฎนี้ตัดสินว่าไฟล์ของแต่ละใบไปอยู่ตรงไหน และมันพังแบบเงียบได้ — ไฟล์ยังเปิดได้
 * เพราะลิงก์อ้างด้วย file id แต่ไปโผล่ผิดโฟลเดอร์ ซึ่งจะรู้ตัวก็ต่อเมื่อมีคนเปิด
 * Drive ไล่ดูแล้วหาไม่เจอ
 */
import { buildImageFilename, recordFolderName } from "../integrations/drive/folders.js";
import { guessMimeType, imageRejectMessage, isImageMime } from "../storage/files.js";

let failures = 0;
function check(label: string, got: string, want: string): void {
  const ok = got === want;
  console.log(`${ok ? "✅" : "❌"} ${label}\n      ได้ "${got}"${ok ? "" : `  ต้องการ "${want}"`}`);
  if (!ok) failures++;
}

const ครู = { staffId: 15, firstName: "ชุติมา", lastName: "ทองชนะ" };

check(
  "รางวัลที่มีชื่องาน → โฟลเดอร์ชื่องาน (รวมทุกคนไว้ด้วยกัน)",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "honor",
    title: "การแข่งขันพูดภาษาจีน ระดับชั้น ม.๑-๓",
    eventName: "งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒",
  }),
  "งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒",
);

check(
  "รางวัลที่ไม่มีชื่องาน → ใช้ชื่อรายการ ไม่ใช่ชื่อครู",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "honor",
    title: "รางวัลครูดีในดวงใจ", eventName: null,
  }),
  "รางวัลครูดีในดวงใจ",
);

check(
  "ชื่องานเป็นช่องว่างล้วน → ถือว่าไม่มี ใช้ชื่อรายการ",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "honor",
    title: "รางวัลครูดีในดวงใจ", eventName: "   ",
  }),
  "รางวัลครูดีในดวงใจ",
);

check(
  "พัฒนาตนเอง → แยกตามครูเหมือนเดิม",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "development",
    title: "อบรมการใช้ AI", eventName: "งานอบรมประจำปี",
  }),
  "015-ชุติมา ทองชนะ",
);

check(
  "ไปราชการ → แยกตามครูเหมือนเดิม",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "other",
    title: "ประชุมเชิงปฏิบัติการ", eventName: null,
  }),
  "015-ชุติมา ทองชนะ",
);

/** อักขระพวกนี้ทำให้ path บน Drive เพี้ยน ต้องถูกตัดออกก่อนเสมอ */
check(
  "ชื่องานมีอักขระต้องห้าม → ถูกตัดออก",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "honor",
    title: "x", eventName: 'การแข่งขัน/ประกวด: "รอบชิง" <ระดับชาติ>',
  }),
  "การแข่งขัน ประกวด รอบชิง ระดับชาติ",
);

const ยาว = "งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒ ระดับชาติ ภาคตะวันออกเฉียงเหนือ จังหวัดนครราชสีมา ประจำปีการศึกษา ๒๕๖๙";
const ตัดแล้ว = recordFolderName({
  ...ครู, fiscalYear: 2569, recordType: "honor", title: "x", eventName: ยาว,
});
console.log(
  (ตัดแล้ว.length <= 80 && !ตัดแล้ว.endsWith(" ") ? "✅" : "❌") +
    ` ชื่อยาวถูกตัดที่ ๘๐ ตัวและไม่ค้างช่องว่าง\n      ได้ ${ตัดแล้ว.length} ตัว "${ตัดแล้ว}"`,
);
if (ตัดแล้ว.length > 80 || ตัดแล้ว.endsWith(" ")) failures++;

check(
  "ชื่องานว่างเปล่าและชื่อรายการว่างด้วย → ไม่ปล่อยให้โฟลเดอร์ไม่มีชื่อ",
  recordFolderName({
    ...ครู, fiscalYear: 2569, recordType: "honor", title: "  ", eventName: "",
  }),
  "ไม่ระบุ",
);

/**
 * ── นามสกุลไฟล์กับชนิดภาพที่รับได้ ──────────────────────────
 *
 * สองเรื่องนี้พังแบบเงียบเหมือนกัน: ปฏิเสธไฟล์ที่ควรรับ ครูเห็นแค่ "รับเฉพาะไฟล์ภาพ"
 * ทั้งที่เลือกภาพมาจริง · ตั้งนามสกุลผิด ไฟล์ขึ้น Drive ไปแล้วแต่เปิดไม่ขึ้น
 */
const ไฟล์ = {
  startDate: "2026-07-20", firstName: "ชุติมา", lastName: "ทองชนะ",
  title: "อบรม AI", code: "AB12", originalFilename: "IMG_1234.HEIC",
};

check("ย่อสำเร็จได้ JPEG → นามสกุล .jpg",
  buildImageFilename({ ...ไฟล์, mimeType: "image/jpeg" }).slice(-4), ".jpg");
check("ย่อไม่สำเร็จ ต้นฉบับเป็น heic → ต้องไม่ตั้งชื่อว่า .jpg",
  buildImageFilename({ ...ไฟล์, mimeType: "image/heic" }).slice(-5), ".heic");
check("ต้นฉบับเป็น bmp → .bmp ไม่ใช่ .jpg",
  buildImageFilename({ ...ไฟล์, mimeType: "image/bmp" }).slice(-4), ".bmp");
check("png ยังเป็น .png เหมือนเดิม",
  buildImageFilename({ ...ไฟล์, mimeType: "image/png" }).slice(-4), ".png");

/**
 * รับเฉพาะชนิดที่ย่อเป็น JPEG ได้จริง — heic กับ bmp ย่อไม่ได้ (วัดมาแล้ว)
 * จึงต้องถูกปฏิเสธ **พร้อมบอกวิธีแก้** ไม่ใช่ปฏิเสธเฉย ๆ ว่า "รับเฉพาะไฟล์ภาพ"
 */
for (const [name, want] of [
  ["หน้าจอ.png", true], ["รูป.jpg", true], ["สแกน.TIFF", true], ["ใหม่.avif", true],
  ["IMG_1234.HEIC", false], ["scan.bmp", false],
  ["เกียรติบัตร.pdf", false], ["รายชื่อ.xlsx", false],
] as const) {
  check(`"${name}" นับเป็นภาพ`, String(isImageMime(guessMimeType(name))), String(want));
}

for (const [name, ต้องมีคำว่า] of [
  ["IMG_1234.HEIC", "ไลน์"], ["scan.bmp", "JPEG"], ["รายชื่อ.xlsx", "รับเฉพาะไฟล์ภาพ"],
] as const) {
  const msg = imageRejectMessage(guessMimeType(name));
  check(`คำปฏิเสธของ "${name}" บอกทางออก`, String(msg.includes(ต้องมีคำว่า)), "true");
}

console.log(failures === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failures} ข้อ`);
process.exit(failures === 0 ? 0 : 1);
