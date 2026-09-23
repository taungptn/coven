/** ตรวจกฎวันที่บนเกียรติบัตร — ไม่เรียกโมเดล ไม่แตะฐานข้อมูล */
import { checkCertificateDate, parseThaiDateText, thaiToArabic } from "../records/date-check.js";

const TODAY = new Date("2026-09-23T12:00:00+07:00");
let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

check("แปลงเลขไทยเป็นอารบิก", thaiToArabic("๒๔ สิงหาคม ๒๕๖๙") === "24 สิงหาคม 2569");

const p = parseThaiDateText("ให้ไว้ ณ วันที่ ๒๔ เดือนสิงหาคม พุทธศักราช ๒๕๖๙");
check("อ่านวัน เดือน ปี จากประโยคเต็ม", p.day === 24 && p.month === 8 && p.buddhistYear === 2569,
  JSON.stringify(p));

const range = parseThaiDateText("๑๙–๒๑ กรกฎาคม ๒๕๖๙");
check("งานหลายวัน เอาวันแรก", range.day === 19 && range.month === 7 && range.buddhistYear === 2569,
  JSON.stringify(range));

check("ไม่เอาปีไปเป็นวัน", parseThaiDateText("๒๕๖๙").day === undefined);

const ok = checkCertificateDate({ dateText: "๒๔ สิงหาคม ๒๕๖๙", startDate: "2026-08-24", today: TODAY });
check("ใบปกติผ่าน", ok.retry === null && ok.warn === null, ok.retry ?? ok.warn ?? "");

/* นี่คือเคสที่เจ้าของระบบยกมา: มอง ๙ เป็น ๔ */
const misread = checkCertificateDate({ dateText: "๒๔ สิงหาคม ๒๕๖๔", startDate: "2021-08-24", today: TODAY });
check("มองปีผิดทั้งสองช่องเหมือนกัน → เตือน (ไม่ตีตก)", misread.retry === null && misread.warn !== null,
  misread.warn ?? "ไม่เตือน");

const future = checkCertificateDate({ dateText: "๒๔ สิงหาคม ๒๕๗๙", startDate: "2036-08-24", today: TODAY });
check("วันที่ในอนาคต → ให้อ่านใหม่", future.retry !== null, future.retry?.slice(0, 40) ?? "ไม่ตีตก");

const wrongYear = checkCertificateDate({ dateText: "๒๔ สิงหาคม ๒๕๖๙", startDate: "2021-08-24", today: TODAY });
check("ลบ ๕๔๓ พลาด (ปีไม่ตรง dateText) → ให้อ่านใหม่", wrongYear.retry !== null,
  wrongYear.retry?.slice(0, 40) ?? "ไม่ตีตก");

const wrongMonth = checkCertificateDate({ dateText: "๒๔ สิงหาคม ๒๕๖๙", startDate: "2026-04-24", today: TODAY });
check("สลับวันกับเดือน → ให้อ่านใหม่", wrongMonth.retry !== null, wrongMonth.retry?.slice(0, 40) ?? "ไม่ตีตก");

const dayOff = checkCertificateDate({ dateText: "๑๙–๒๑ กรกฎาคม ๒๕๖๙", startDate: "2026-07-21", today: TODAY });
check("วันในช่วงหลายวันไม่ตรง → เตือนอย่างเดียว", dayOff.retry === null && dayOff.warn !== null,
  dayOff.warn ?? "ไม่เตือน");

const noText = checkCertificateDate({ dateText: null, startDate: "2026-08-24", today: TODAY });
check("ไม่มี dateText ก็ยังผ่าน", noText.retry === null && noText.warn === null);

const thisYearOld = checkCertificateDate({ dateText: "๒๔ สิงหาคม ๒๕๖๗", startDate: "2024-08-24", today: TODAY });
check("ใบเก่าสองปี ยังไม่เตือน", thisYearOld.retry === null && thisYearOld.warn === null, thisYearOld.warn ?? "");

console.log(failures === 0 ? "\nผ่านทั้งหมด" : "\nไม่ผ่าน " + failures + " ข้อ");
process.exit(failures === 0 ? 0 : 1);
