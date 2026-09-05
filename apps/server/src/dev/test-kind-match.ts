/**
 * ตรวจว่าชื่อชนิดที่โมเดลเคยรู้จัก ยังหาเจอหลังเจ้าของระบบยุบและเปลี่ยนชื่อ
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-kind-match.ts
 */
import { like } from "drizzle-orm";
import { closeDb, db } from "../db/client.js";
import { findRecordKind } from "../db/records.js";
import { recordKinds } from "../db/schema.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 80) });
};

/**
 * จำลองสภาพจริงบนโปรดักชัน: ยุบ 12 ชนิดเหลือ 5 แล้วตั้งชื่อรวม
 *
 * ใช้ชนิดชั่วคราวใน record_type ของตัวเอง จะได้ไม่ชนกับของจริงในฐานข้อมูล
 * และเทียบชื่อได้ตรงตามที่โมเดลจะส่งมาจริง ๆ โดยไม่มีคำนำหน้าแปลกปลอม
 */
const DEV = "kindtest_dev";
const HONOR = "kindtest_honor";
await db.delete(recordKinds).where(like(recordKinds.recordType, "kindtest%"));
const made = await db.insert(recordKinds).values([
  { recordType: DEV, name: "ผ่านการอบรม ทดสอบ", sort: 90 },
  { recordType: DEV, name: "เข้าร่วมประชุม สัมมนา", sort: 91 },
  { recordType: HONOR, name: "ได้รับรางวัล/การยกย่องเชิดชูเกียรติ", sort: 92 },
]).returning({ id: recordKinds.id, name: recordKinds.name });

const cases: Array<[string, string, string | null]> = [
  [DEV, "ผ่านการอบรม ทดสอบ", "ผ่านการอบรม ทดสอบ"],
  [DEV, "ผ่านการอบรม", "ผ่านการอบรม ทดสอบ"],
  [DEV, "ทดสอบ", "ผ่านการอบรม ทดสอบ"],
  [DEV, "สัมมนา", "เข้าร่วมประชุม สัมมนา"],
  [DEV, "  เข้าร่วมประชุม   สัมมนา ", "เข้าร่วมประชุม สัมมนา"],
  [DEV, "ผ่านการอบรบ", "ผ่านการอบรม ทดสอบ"], // สะกดเพี้ยนหนึ่งตัว
  [HONOR, "ได้รับรางวัล", "ได้รับรางวัล/การยกย่องเชิดชูเกียรติ"],
  [HONOR, "การยกย่องเชิดชูเกียรติ", "ได้รับรางวัล/การยกย่องเชิดชูเกียรติ"],
  [HONOR, "อะไรก็ไม่รู้ที่ไม่มีในระบบเลย", null],
  [DEV, "ได้รับรางวัล", null], // ผิดประเภท ต้องไม่ข้ามฝั่ง
];

for (const [type, input, want] of cases) {
  const found = await findRecordKind(type, input);
  const got = found?.name ?? null;
  expect(`${type} · "${input.trim()}"`, got === want, got ?? "ไม่พบ");
}

await db.delete(recordKinds).where(like(recordKinds.recordType, "kindtest%"));
void made;

for (const { name, ok, detail } of results) {
  console.log(`${ok ? "✅" : "❌"} ${name} → ${detail}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
if (failed > 0) process.exitCode = 1;
await closeDb();
