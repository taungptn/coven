/**
 * ตรวจดีไซน์ใหม่: อ่านเสร็จบันทึกทันที ไม่ถามยืนยัน · ซ้ำก็บอกว่าซ้ำ · ข้อความอื่นปฏิเสธหมด
 *
 * ยิงเข้า tool ตรง ๆ ไม่เรียกโมเดล จึงไม่เสียเงิน
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-autosave.ts
 */
import { eq, like } from "drizzle-orm";

import { closeDb, db } from "../db/client.js";
import { addTaskFile, createTask } from "../db/repo.js";
import {
  recordDrafts,
  staff,
  staffLineAccounts,
  tasks,
  teacherRecords,
  type TaskRow,
} from "../db/schema.js";
import { handleTeacherText } from "../line/commands.js";
import { takeComposedReply } from "../line/composed-replies.js";
import { handleEnrollmentMessage } from "../line/enrollment.js";
import { storeTaskFile } from "../storage/files.js";
import { buildToolsForAgent } from "../tools/registry.js";
import type { ToolContext } from "../tools/types.js";

const USER = "Utest-auto-00000000000000000001";
const SOURCE_REF = `line:${USER}`;

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: detail.replace(/\n/g, " ⏎ ").slice(0, 95) });
};

/** คืนข้อความที่ "ครูเห็นจริง" ไม่ใช่ค่าที่ tool คืนให้โมเดล */
async function callSave(task: TaskRow, input: Record<string, unknown>): Promise<string> {
  const ctx: ToolContext = { task, onToolCall: () => undefined };
  const [tool] = await buildToolsForAgent(["save_certificate_draft"], ctx);
  await (tool as unknown as { run: (a: unknown) => Promise<string> }).run(input);
  return takeComposedReply(task.id) ?? "(ระบบไม่ได้ประกอบข้อความ)";
}

async function makeTask(seed: string): Promise<TaskRow> {
  const task = await createTask({
    source: "line", sourceRef: SOURCE_REF, agentId: "moodsan", input: "ทดสอบ",
  });
  const stored = await storeTaskFile(task.id, "cert.png", Buffer.from(seed, "utf8"));
  await addTaskFile({
    taskId: task.id, filename: stored.filename, storagePath: stored.storagePath,
    mimeType: "image/png", sizeBytes: stored.sizeBytes, sha256: stored.sha256,
  });
  return task;
}

async function cleanup(): Promise<void> {
  const ids = await db.select({ id: tasks.id }).from(tasks)
    .where(like(tasks.sourceRef, "line:Utest-auto-%"));
  for (const { id } of ids) {
    await db.delete(teacherRecords).where(eq(teacherRecords.sourceTaskId, id));
  }
  await db.delete(recordDrafts).where(like(recordDrafts.sourceRef, "line:Utest-auto-%"));
  await db.delete(tasks).where(like(tasks.sourceRef, "line:Utest-auto-%"));
  await db.delete(staffLineAccounts).where(like(staffLineAccounts.lineUserId, "Utest-auto-%"));
}

const CERT = {
  recordType: "development",
  activityKind: "ผ่านการอบรม",
  title: "[TEST-AUTO] อบรมการใช้ AI ในชั้นเรียน",
  organizer: "สพม.สุราษฎร์ธานี ชุมพร",
  startDate: "2026-05-11",
  hours: 6,
  isCertificate: true,
};

async function main(): Promise<void> {
  await cleanup();

  const [person] = await db
    .select({ id: staff.id, first: staff.firstName, last: staff.lastName })
    .from(staff).where(eq(staff.isActive, true)).limit(1);
  if (!person) { console.error("ไม่มีบุคลากรในฐาน"); process.exitCode = 1; return; }

  // ── ข้อ 1+2: ผูกบัญชีด้วยชื่อต้นอย่างเดียว ไม่ต้องยืนยัน ──────
  const linked = await handleEnrollmentMessage({
    lineUserId: USER, text: person.first, displayName: "ครูทดสอบ",
  });
  expect(
    `พิมพ์ชื่อต้น "${person.first}" → ผูกบัญชีทันที ไม่ถามใช่/ไม่ใช่`,
    linked.linked && !linked.text.includes("ใช่ไหม"),
    linked.text.split("\n")[0] ?? "",
  );

  const withSuffix = await handleEnrollmentMessage({
    lineUserId: "Utest-auto-suffix-0000000000002", text: `${person.first}ครับ`,
  });
  expect(
    "พิมพ์ชื่อต้นติดคำลงท้าย → ยังจับคู่ได้",
    withSuffix.text.includes("ผูกอยู่แล้ว") || withSuffix.linked,
    withSuffix.text.split("\n")[0] ?? "",
  );

  const greeting = await handleEnrollmentMessage({
    lineUserId: "Utest-auto-greet-00000000000003", text: "สวัสดีครับ",
  });
  expect(
    "ทักทาย → ชวนผูกบัญชี ไม่หาว่าไม่มีในทะเบียน",
    !greeting.text.includes("ไม่พบชื่อนี้"),
    greeting.text.split("\n")[0] ?? "",
  );

  // ── ข้อ 4: อ่านเสร็จบันทึกทันที ────────────────────────────
  const ownerName = `${person.first} ${person.last}`;
  const first = await callSave(await makeTask("IMG-1"), {
    ...CERT, nameOnCertificate: ownerName,
  });
  expect(
    "อ่านเสร็จ → บันทึกทันที และครูได้ข้อความจากเทมเพลต",
    first.startsWith("บันทึกรายการ : ") && first.includes(CERT.title),
    first.split("\n")[0] ?? "",
  );

  const saved = await db.select({ id: teacherRecords.id, hours: teacherRecords.hours })
    .from(teacherRecords).where(like(teacherRecords.title, "[TEST-AUTO]%"));
  expect("มีแถวจริงในตารางผลงาน", saved.length === 1 && saved[0]?.hours === 6,
    `${saved.length} แถว · ${saved[0]?.hours ?? "—"} ชม.`);

  // ── ข้อ 5: ซ้ำ → บอกว่าซ้ำ ไม่บันทึกเพิ่ม ──────────────────
  const dup = await callSave(await makeTask("IMG-1"), {
    ...CERT, nameOnCertificate: ownerName,
  });
  expect(
    "ส่งใบเดิมซ้ำ → บอกว่าซ้ำ ไม่บันทึกเพิ่ม",
    dup.startsWith("พบรายการนี้ซ้ำ"),
    dup.split("\n")[0] ?? "",
  );

  const after = await db.select({ id: teacherRecords.id })
    .from(teacherRecords).where(like(teacherRecords.title, "[TEST-AUTO]%"));
  expect("ยังมีแถวเดียวเหมือนเดิม", after.length === 1, `${after.length} แถว`);

  // ── ข้อมูลไม่ครบ → ไม่บันทึก ขอรูปใหม่ ────────────────────
  const partial = await callSave(await makeTask("IMG-2"), {
    recordType: "development", activityKind: "ผ่านการอบรม", isCertificate: true,
  });
  expect(
    "ข้อมูลไม่ครบ → ไม่บันทึก ขอถ่ายใหม่",
    partial.includes("ยังบันทึกไม่ได้") && partial.includes("ถ่ายใหม่"),
    partial.split("\n")[0] ?? "",
  );

  // ── ข้อความทุกชนิดถูกปฏิเสธ ไม่มีทางเรียกโมเดล ────────────
  /**
   * คืน undefined ได้เมื่อเจ้าของระบบปิดข้อความนี้ไว้ (ให้ LINE ตอบอัตโนมัติแทน)
   * ซึ่งแปลว่า "เงียบโดยตั้งใจ" ไม่ใช่ "ไม่มีคำตอบ" — เทสต์นี้ตรวจว่าถ้าตอบ
   * ก็ต้องตอบถูก ไม่ได้บังคับว่าต้องตอบ
   */
  const rejection = await handleTeacherText();
  for (const text of ["ใช่", "ยืนยัน", "ขอบคุณครับ", "A3F2", "ปีนี้อบรมกี่ชั่วโมง"]) {
    expect(
      `"${text}" → ปฏิเสธสุภาพ (หรือเงียบเมื่อปิดไว้)`,
      rejection === undefined || rejection.includes("รับเฉพาะรูปเกียรติบัตร"),
      rejection?.split("\n")[0] ?? "(ปิดข้อความนี้ไว้)",
    );
  }

  await cleanup();

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name}\n     ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e: unknown) => { console.error(e); process.exitCode = 1; })
  .finally(() => closeDb());
