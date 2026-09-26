/**
 * ตรวจกฎการเลือกโฟลเดอร์บน Drive — ไม่เรียกโมเดล ไม่แตะเครือข่าย ไม่แตะฐานข้อมูล
 *
 * กฎนี้ตัดสินว่าไฟล์ของแต่ละใบไปอยู่ตรงไหน และมันพังแบบเงียบได้ — ไฟล์ยังเปิดได้
 * เพราะลิงก์อ้างด้วย file id แต่ไปโผล่ผิดโฟลเดอร์ ซึ่งจะรู้ตัวก็ต่อเมื่อมีคนเปิด
 * Drive ไล่ดูแล้วหาไม่เจอ
 */
import { recordFolderName } from "../integrations/drive/folders.js";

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

console.log(failures === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failures} ข้อ`);
process.exit(failures === 0 ? 0 : 1);
