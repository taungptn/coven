/**
 * เดินโฟลว์ผูกบัญชี LINE จริงกับฐานข้อมูล แล้วล้างข้อมูลทดสอบทิ้ง
 *
 * ดีไซน์ปัจจุบัน: พิมพ์ชื่อต้นอย่างเดียว เจอคนเดียวก็ผูกให้เลย ไม่มีขั้นถามใช่/ไม่ใช่
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-enrollment.ts
 */
import { eq, like } from "drizzle-orm";

import { closeDb, db } from "../db/client.js";
import { staff, staffLineAccounts } from "../db/schema.js";
import { findLinkedStaff, unlinkStaffAccount } from "../db/staff.js";
import { handleEnrollmentMessage } from "../line/enrollment.js";

const USER_A = "Utest-aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const USER_B = "Utest-bbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: detail.replace(/\n/g, " ⏎ ").slice(0, 90) });
};

const cleanup = (): Promise<unknown> =>
  db.delete(staffLineAccounts).where(like(staffLineAccounts.lineUserId, "Utest-%"));

async function main(): Promise<void> {
  await cleanup();

  const [person] = await db
    .select({ id: staff.id, first: staff.firstName, last: staff.lastName })
    .from(staff).where(eq(staff.isActive, true)).limit(1);
  if (!person) { console.error("ไม่มีบุคลากรในฐาน"); process.exitCode = 1; return; }
  console.log(`ครูตัวอย่าง: ${person.first} ${person.last}\n`);

  // ๑. ชื่อที่ไม่มีในทะเบียน
  const notFound = await handleEnrollmentMessage({
    lineUserId: USER_A, text: "สมมติไม่มีจริงแน่นอน",
  });
  expect("ชื่อไม่มีในทะเบียน → ปฏิเสธ",
    notFound.text.includes("ไม่พบชื่อนี้") && !notFound.linked,
    notFound.text.split("\n")[0] ?? "");

  // ๒. คำทักทายต้องไม่ถูกเอาไปค้นทะเบียน
  const greet = await handleEnrollmentMessage({ lineUserId: USER_A, text: "สวัสดีครับ" });
  expect("ทักทาย → ชวนพิมพ์ชื่อ ไม่หาว่าไม่มีในทะเบียน",
    !greet.text.includes("ไม่พบชื่อนี้"), greet.text.split("\n")[0] ?? "");

  // ๓. ชื่อต้นอย่างเดียว → ผูกทันที
  const linked = await handleEnrollmentMessage({
    lineUserId: USER_A, text: person.first, displayName: "ครูทดสอบ",
  });
  expect("พิมพ์ชื่อต้น → ผูกบัญชีทันที ไม่ถามยืนยัน",
    linked.linked && !linked.text.includes("ใช่ไหม"), linked.text.split("\n")[0] ?? "");
  expect("findLinkedStaff เจอครูคนที่ถูกต้อง",
    (await findLinkedStaff(USER_A))?.staffId === person.id,
    `staffId ${(await findLinkedStaff(USER_A))?.staffId ?? "—"} ต้องการ ${person.id}`);

  // ๔. ชื่อเต็มก็ยังใช้ได้ (คนที่พิมพ์มาครบ)
  await cleanup();
  const full = await handleEnrollmentMessage({
    lineUserId: USER_A, text: `${person.first} ${person.last}`,
  });
  expect("พิมพ์ชื่อเต็ม → ยังผูกได้เหมือนเดิม", full.linked,
    full.text.split("\n")[0] ?? "");

  // ๕. คนที่สองอ้างชื่อเดิม → ถูกกัน
  const impostor = await handleEnrollmentMessage({ lineUserId: USER_B, text: person.first });
  expect("คนที่สองอ้างชื่อเดิม → ถูกปฏิเสธ",
    !impostor.linked && impostor.text.includes("ผูกอยู่แล้ว"),
    impostor.text.split("\n")[0] ?? "");
  expect("คนที่สองไม่ได้บัญชี",
    (await findLinkedStaff(USER_B)) === undefined, "findLinkedStaff คืน undefined");

  // ๖. ผู้ดูแลปลดแล้วผูกใหม่จากเครื่องใหม่ได้
  expect("ปลดบัญชีได้", (await unlinkStaffAccount(person.id)) === 1, "ลบไป 1 แถว");
  const relinked = await handleEnrollmentMessage({ lineUserId: USER_B, text: person.first });
  expect("ปลดแล้วผูกใหม่จากเครื่องใหม่ได้", relinked.linked,
    relinked.text.split("\n")[0] ?? "");

  await cleanup();

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด (ล้างข้อมูลทดสอบแล้ว)" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e: unknown) => { console.error(e); process.exitCode = 1; })
  .finally(() => closeDb());
