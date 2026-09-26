/**
 * ตรวจกฎของรายงาน .docx — ไม่เรียกโมเดล ไม่แตะฐานข้อมูล ไม่แตะเครือข่าย
 *
 * สองเรื่องที่พังเงียบได้ง่ายที่สุด:
 *
 * ๑. **ขอบเขตวันที่ของปีงบประมาณ** ครึ่งแรกคร่อมปี ค.ศ. (ต.ค. 2025 อยู่ในปีงบ ๒๕๖๙)
 *    เขียนผิดแล้วรายงานยังออกมาสวยงามครบถ้วน แค่ขาดผลงานไตรมาสแรกไปทั้งก้อน
 * ๒. **ลำดับชั้นของหัวข้อ** ประเภท → กลุ่มสาระ → ครู ผิดลำดับแล้วรายการของคนหนึ่ง
 *    ไปโผล่ใต้ชื่ออีกคน ซึ่งเป็นความผิดพลาดที่ร้ายแรงที่สุดของเอกสารแบบนี้
 */
import { halfRange, SECTION_TYPES, type ReportRecord } from "../db/reports.js";
import { reportBlocks } from "../reports/docx.js";

let failures = 0;
function check(label: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "✅" : "❌"} ${label}\n      ได้ ${JSON.stringify(got)}` +
    (ok ? "" : `\n      ต้องการ ${JSON.stringify(want)}`));
  if (!ok) failures++;
}

check("ทั้งปีงบ 2569 = 1 ต.ค. 2025 ถึง 30 ก.ย. 2026",
  halfRange(2569, "all"), { from: "2025-10-01", to: "2026-09-30" });
check("ครึ่งแรกคร่อมปี ค.ศ. — ต.ค. ปีก่อนหน้า ถึง มี.ค.",
  halfRange(2569, "h1"), { from: "2025-10-01", to: "2026-03-31" });
check("ครึ่งหลัง เม.ย. ถึง 30 ก.ย.",
  halfRange(2569, "h2"), { from: "2026-04-01", to: "2026-09-30" });
check('หมวด "อื่นๆ/ไปราชการ" นับรวมในการพัฒนาตนเอง ไม่ใช่หมวดแยก',
  SECTION_TYPES, { development: ["development", "other"], honor: ["honor"] });

const base = {
  dateText: null, eventName: null, organizer: null, venue: null,
  driveFileId: null, extraDriveFileId: null,
};
const record = (
  id: string, section: "development" | "honor",
  group: string, staffId: number, owner: string, startDate: string, title: string,
): ReportRecord => ({
  ...base, id, section, staffId, ownerName: owner,
  subjectGroupId: staffId, subjectGroupName: group, startDate, title,
});

/** เทสต์ไม่แตะ Drive — ลำดับหัวข้อไม่เกี่ยวกับว่ามีรูปหรือไม่มี */
const noImages = async (): Promise<[]> => [];

const rows = [
  record("1", "development", "ภาษาไทย", 1, "ครูหนึ่ง", "2026-07-01", "อบรมล่าสุด"),
  record("2", "development", "ภาษาไทย", 1, "ครูหนึ่ง", "2026-01-01", "อบรมเก่ากว่า"),
  record("3", "development", "คณิตศาสตร์", 2, "ครูสอง", "2026-05-01", "อบรมของครูสอง"),
  record("4", "honor", "ภาษาไทย", 1, "ครูหนึ่ง", "2026-06-01", "รางวัลของครูหนึ่ง"),
];

const blocks = await reportBlocks(
  { records: rows, fiscalYear: 2569, half: "all", scopeLabel: "ทั้งโรงเรียน", showSubjectGroups: true },
  noImages,
);

check("ลำดับหัวข้อ: ประเภท → กลุ่มสาระ → ครู",
  blocks.filter((b) => b.kind === "heading").map((b) => (b as { text: string }).text),
  [
    "รายงานผลการพัฒนาตนเองและวิชาชีพ การได้รับการยกย่องเชิดชูเกียรติ ปีงบประมาณ 2569",
    "การพัฒนาตนเองและวิชาชีพ", "ภาษาไทย", "ครูหนึ่ง", "คณิตศาสตร์", "ครูสอง",
    "รางวัล และการได้รับการยกย่องเชิดชูเกียรติ", "ภาษาไทย", "ครูหนึ่ง",
  ]);

const tables = blocks.filter((b) => b.kind === "table") as {
  rows: { lines: (string | { text: string; bold: true })[] }[];
}[];
const textOf = (line: string | { text: string }): string =>
  typeof line === "string" ? line : line.text;

check("แยกตารางตามคน ไม่รวมของสองคนไว้ตารางเดียว",
  tables.map((t) => t.rows.length), [2, 1, 1]);
check("ตารางแรกเป็นของครูหนึ่ง เรียงตามที่ส่งเข้ามา (ล่าสุดอยู่บน)",
  tables[0]!.rows.map((r) => textOf(r.lines[1]!)), ["อบรมล่าสุด", "อบรมเก่ากว่า"]);

/* ── ถ้อยคำในคอลัมน์ขวา ตามที่เจ้าของระบบกำหนด ── */
check("วันที่มีคำว่า \"วันที่\" นำหน้า",
  textOf(tables[0]!.rows[0]!.lines[0]!), "วันที่ 1 กรกฎาคม 2569");
check("ชื่อรายการเป็นตัวหนา",
  tables[0]!.rows[0]!.lines[1], { text: "อบรมล่าสุด", bold: true });

const withDetails = await reportBlocks({
  records: [{
    ...record("9", "honor", "ภาษาไทย", 1, "ครูหนึ่ง", "2026-06-01", "ชนะเลิศการแข่งขัน"),
    eventName: "งานศิลปหัตถกรรม ครั้งที่ 72", organizer: "สพฐ.", venue: "ออนไลน์",
  }],
  fiscalYear: 2569, half: "all", scopeLabel: "x", showSubjectGroups: false,
}, noImages);
const honorRow = (withDetails.find((b) => b.kind === "table") as {
  rows: { lines: (string | { text: string })[] }[];
}).rows[0]!;
check("หมวดรางวัลเติมคำว่า \"รางวัล\" นำหน้าชื่อ · ชื่องานไม่มีคำว่า \"งาน:\" · ผู้จัดมี \"โดย\"",
  honorRow.lines.map(textOf),
  ["วันที่ 1 มิถุนายน 2569", "รางวัลชนะเลิศการแข่งขัน", "งานศิลปหัตถกรรม ครั้งที่ 72", "โดย สพฐ.", "ออนไลน์"]);

const already = await reportBlocks({
  records: [record("10", "honor", "ภาษาไทย", 1, "ครูหนึ่ง", "2026-06-01", "รางวัลชนะเลิศ")],
  fiscalYear: 2569, half: "all", scopeLabel: "x", showSubjectGroups: false,
}, noImages);
check("ชื่อที่ขึ้นต้นว่ารางวัลอยู่แล้ว ต้องไม่กลายเป็น \"รางวัลรางวัล\"",
  textOf(((already.find((b) => b.kind === "table") as {
    rows: { lines: (string | { text: string })[] }[];
  }).rows[0]!.lines[1])!), "รางวัลชนะเลิศ");

/** รายคน ไม่ต้องมีหัวข้อกลุ่มสาระ เพราะทั้งฉบับเป็นของคนเดียวอยู่แล้ว */
const solo = await reportBlocks(
  { records: [rows[0]!], fiscalYear: 2569, half: "h1", scopeLabel: "ครูหนึ่ง", showSubjectGroups: false },
  noImages,
);
check("รายงานรายคนไม่มีหัวข้อกลุ่มสาระ",
  solo.filter((b) => b.kind === "heading").map((b) => (b as { text: string }).text),
  ["รายงานผลการพัฒนาตนเองและวิชาชีพ การได้รับการยกย่องเชิดชูเกียรติ ปีงบประมาณ 2569", "การพัฒนาตนเองและวิชาชีพ", "ครูหนึ่ง"]);

const empty = await reportBlocks(
  { records: [], fiscalYear: 2569, half: "all", scopeLabel: "ทั้งโรงเรียน", showSubjectGroups: true },
  noImages,
);
check("ไม่มีผลงานก็ยังได้เอกสารที่บอกว่าไม่มี ไม่ใช่ไฟล์เปล่า",
  empty.some((b) => b.kind === "text" && b.text.includes("ไม่พบผลงาน")), true);

console.log(failures === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failures} ข้อ`);
process.exit(failures === 0 ? 0 : 1);
