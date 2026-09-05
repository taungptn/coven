/**
 * ตรวจกฎรายการซ้ำกับเคสจริงที่เคยพลาด
 *
 * งานแข่งขันงานเดียวกัน วันเดียวกัน ครูคนเดียวกัน แต่คนละระดับ/คนละรางวัล
 * คือคนละใบ ต้องบันทึกได้ทุกใบ — ที่เกณฑ์เดิม 0.85 หายไปสองใบจากหกใบ
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-duplicate.ts
 */
import { eq, like } from "drizzle-orm";

import { createRecord } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import { findDuplicates } from "../db/records.js";
import { recordKinds, staff, teacherRecords } from "../db/schema.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 80) });
};

await db.delete(teacherRecords).where(like(teacherRecords.title, "[DUP]%"));
const person = (await db.select({ id: staff.id }).from(staff).limit(1))[0]!.id;
const kind = (await db.select({ id: recordKinds.id }).from(recordKinds)
  .where(eq(recordKinds.recordType, "honor")).limit(1))[0]!.id;

const DATE = "2026-01-17";
const base = "[DUP] ครูผู้สอนนักเรียนได้รับรางวัลระดับ";
const certs = [
  base + "เหรียญเงิน การแข่งขันพูดภาษาจีน ระดับชั้น ม.๔-๖ ระดับขนาดโรงเรียน",
  base + "เหรียญเงิน การแข่งขันพูดภาษาจีน ระดับชั้น ม.๔-๖ ระดับสหวิทยาเขต",
  base + "เหรียญเงิน การแข่งขันพูดภาษาจีน ระดับชั้น ม.๔-๖ ระดับเขตพื้นที่การศึกษา",
  base + "เหรียญทอง ชนะเลิศ การแข่งขันพูดภาษาจีน ระดับชั้น ม.๑-๓ ระดับขนาดโรงเรียน",
  base + "เหรียญทอง รองชนะเลิศอันดับ ๑ การแข่งขันพูดภาษาจีน ระดับชั้น ม.๑-๓ ระดับสหวิทยาเขต",
  base + "เหรียญทอง รองชนะเลิศอันดับ ๒ การแข่งขันพูดภาษาจีน ระดับชั้น ม.๑-๓ ระดับเขตพื้นที่การศึกษา",
];

let blocked = 0;
for (const [i, title] of certs.entries()) {
  const dup = await findDuplicates({
    staffId: person, startDate: DATE, title, imageSha256: `sha-dup-${i}`,
  });
  if (dup.length > 0) blocked += 1;
  else {
    const id = await createRecord({ staffId: person, kindId: kind, title, organizer: "สพม.",
      venue: null, startDate: DATE, endDate: null, hours: null });
    // createRecord ไม่มีช่อง sha (หน้า dashboard กรอกเองไม่มีไฟล์) จึงเติมทีหลัง
    await db.update(teacherRecords).set({ imageSha256: `sha-dup-${i}` })
      .where(eq(teacherRecords.id, id));
  }
}
expect("ใบแข่งขัน 6 ใบคนละระดับ บันทึกได้ครบ ไม่ถูกมองว่าซ้ำ",
  blocked === 0, `ถูกบล็อก ${blocked} ใบ`);

// ส่งใบเดิมซ้ำเป๊ะ ต้องยังจับได้
const same = await findDuplicates({
  staffId: person, startDate: DATE, title: certs[0]!, imageSha256: "sha-other",
});
expect("ส่งใบเดิมซ้ำ (ชื่อตรงเป๊ะ) ยังจับได้",
  same.length > 0 && same[0]!.reason === "similar", JSON.stringify(same.map((r) => r.reason)));

// ไฟล์เดียวกันเป๊ะ ต้องจับได้เสมอแม้ชื่อจะต่าง
const sameFile = await findDuplicates({
  staffId: person, startDate: DATE, title: "[DUP] ชื่อคนละเรื่องไปเลย", imageSha256: "sha-dup-0",
});
expect("ไฟล์เดียวกันเป๊ะ จับได้แม้ชื่อต่าง",
  sameFile.length > 0 && sameFile[0]!.reason === "exact", JSON.stringify(sameFile.map((r) => r.reason)));

await db.delete(teacherRecords).where(like(teacherRecords.title, "[DUP]%"));

for (const { name, ok, detail } of results) {
  console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
if (failed > 0) process.exitCode = 1;
await closeDb();
