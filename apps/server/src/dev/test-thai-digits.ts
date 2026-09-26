/**
 * ตรวจการแปลงเลขไทยเป็นอารบิกก่อนเก็บ — ไม่เรียกโมเดล ไม่แตะฐานข้อมูล
 *
 * ที่ต้องมีเทสต์เพราะมันพังแบบเงียบที่สุดในระบบ: "ครั้งที่ ๗๒" กับ "ครั้งที่ 72"
 * เป็นคนละสตริง จึงเป็นงานสองงานในตาราง ทั้งที่คือครั้งเดียวกัน แล้วการรวมงาน
 * ก็พลาดไปโดยไม่มีใครเห็น
 */
import { arabicDigits, arabicDigitsOrNull } from "../db/text.js";
import { parseTagNames } from "../db/taxonomy.js";

let failures = 0;
function check(label: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "✅" : "❌"} ${label}\n      ได้ ${JSON.stringify(got)}` +
    (ok ? "" : `  ต้องการ ${JSON.stringify(want)}`));
  if (!ok) failures++;
}

check("ชื่องานที่มีเลขไทย", arabicDigits("งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒"),
  "งานศิลปหัตถกรรมนักเรียน ครั้งที่ 72");
check("ข้อความวันที่บนใบ", arabicDigits("๑๙–๒๑ กรกฎาคม ๒๕๖๙"), "19–21 กรกฎาคม 2569");
check("เลขไทยปนอารบิกอยู่แล้ว", arabicDigits("รุ่นที่ ๓/2569"), "รุ่นที่ 3/2569");
check("ไม่มีเลขก็ไม่เปลี่ยนอะไร", arabicDigits("รางวัลครูดีในดวงใจ"), "รางวัลครูดีในดวงใจ");
check("ศูนย์ไทยต้องเป็น 0 ไม่ใช่ -1", arabicDigits("ห้อง ๐๑"), "ห้อง 01");

check("null ผ่านไปตามเดิม", arabicDigitsOrNull(null), null);
check("undefined ผ่านไปตามเดิม", arabicDigitsOrNull(undefined), undefined);

check("แท็กก็ต้องแปลงด้วย ไม่งั้นแท็กเดียวกันแตกเป็นสอง",
  parseTagNames(["#ครั้งที่๗๒", "ครั้งที่72"]), ["ครั้งที่72"]);

console.log(failures === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failures} ข้อ`);
process.exit(failures === 0 ? 0 : 1);
