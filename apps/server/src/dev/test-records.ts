/**
 * ทดสอบ tool บันทึกผลงาน — ยิงเข้าฐานข้อมูลจริง แต่ไม่เรียกโมเดล จึงไม่เสียเงิน
 *
 * เน้นทางลบที่สำคัญ: บันทึกทั้งที่ข้อมูลไม่ครบ · ยืนยันร่างของคนอื่น · รายการซ้ำ
 * และเรื่องที่ตกลงกันไว้ว่าเจ้าของผลงานคือคนบนใบ ไม่ใช่คนส่ง
 *
 * ล้างข้อมูลทดสอบทั้งหมดเมื่อจบ รันซ้ำได้เรื่อย ๆ
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-records.ts
 */
import { eq, like, or } from "drizzle-orm";

import { closeDb, db } from "../db/client.js";
import { fiscalYear } from "../db/records.js";
import {
  addTaskFile,
  createTask,
} from "../db/repo.js";
import {
  recordDrafts,
  staff,
  staffLineAccounts,
  tasks,
  teacherRecords,
  type TaskRow,
} from "../db/schema.js";
import { takeComposedReply } from "../line/composed-replies.js";
import { storeTaskFile } from "../storage/files.js";
import { buildToolsForAgent } from "../tools/registry.js";
import type { ToolContext } from "../tools/types.js";

const USER_SENDER = "Utest-sender-000000000000000001";
const USER_OTHER = "Utest-other-0000000000000000002";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: detail.replace(/\n/g, " ⏎ ").slice(0, 110) });
};

/** เรียก tool ตรง ๆ แบบเดียวกับที่ runtime ทำ */
async function callTool(
  task: TaskRow,
  name: string,
  input: Record<string, unknown>,
): Promise<string> {
  const ctx: ToolContext = { task, onToolCall: () => undefined };
  const tools = await buildToolsForAgent([name], ctx);
  const tool = tools[0] as unknown as {
    run: (args: unknown) => Promise<string>;
  };
  const toolResult = await tool.run(input);
  // ข้อความที่ครูเห็นจริงคือตัวที่ประกอบจากเทมเพลต ถ้าไม่มีค่อยใช้ค่าที่ tool คืน
  return takeComposedReply(task.id) ?? toolResult;
}

async function makeTask(sourceRef: string, withImage: string | null) {
  const task = await createTask({
    source: "line",
    sourceRef,
    agentId: "moodsan",
    input: "ทดสอบ",
  });
  if (withImage !== null) {
    const stored = await storeTaskFile(
      task.id,
      "เกียรติบัตร-test.png",
      Buffer.from(withImage, "utf8"),
    );
    await addTaskFile({
      taskId: task.id,
      filename: stored.filename,
      storagePath: stored.storagePath,
      mimeType: "image/png",
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256,
    });
  }
  return task;
}

async function cleanup(): Promise<void> {
  await db.delete(teacherRecords).where(like(teacherRecords.title, "[TEST]%"));
  await db
    .delete(recordDrafts)
    .where(like(recordDrafts.sourceRef, "line:Utest-%"));
  await db.delete(tasks).where(like(tasks.sourceRef, "line:Utest-%"));
  await db
    .delete(staffLineAccounts)
    .where(like(staffLineAccounts.lineUserId, "Utest-%"));
}

async function main(): Promise<void> {
  await cleanup();

  const people = await db
    .select({ id: staff.id, first: staff.firstName, last: staff.lastName })
    .from(staff)
    .where(eq(staff.isActive, true))
    .limit(3);
  const sender = people[0];
  const owner = people[1];
  const stranger = people[2];
  if (!sender || !owner || !stranger) {
    console.error("ต้องมีบุคลากรอย่างน้อย 3 คนในฐานข้อมูล");
    process.exitCode = 1;
    return;
  }

  // ผูกบัญชีให้ผู้ส่งสองคน
  await db.insert(staffLineAccounts).values([
    { lineUserId: USER_SENDER, staffId: sender.id, claimedName: "test" },
    { lineUserId: USER_OTHER, staffId: stranger.id, claimedName: "test" },
  ]);

  const senderRef = `line:${USER_SENDER}`;
  const otherRef = `line:${USER_OTHER}`;
  const ownerName = `${owner.first} ${owner.last}`;

  // ── ปีงบประมาณ ───────────────────────────────────────────────
  expect("ปีงบประมาณ: ก.ย. อยู่ปีเดิม", fiscalYear("2025-09-30") === 2568, String(fiscalYear("2025-09-30")));
  expect("ปีงบประมาณ: ต.ค. ขึ้นปีใหม่", fiscalYear("2025-10-01") === 2569, String(fiscalYear("2025-10-01")));

  // ── ๑. บันทึกร่างของ "คนอื่น" — เจ้าของต้องเป็นคนบนใบ ไม่ใช่คนส่ง ──
  const task1 = await makeTask(senderRef, "IMAGE-A");
  const saved = await callTool(task1, "save_certificate_draft", {
    nameOnCertificate: ownerName,
    recordType: "development",
    activityKind: "ผ่านการอบรม",
    title: "[TEST] การอบรมเชิงปฏิบัติการ PA",
    organizer: "สพม.สุราษฎร์ธานี ชุมพร",
    startDate: "2026-04-07",
    endDate: "2026-04-08",
    hours: 12,
    isCertificate: true,
  });
  expect("อ่านเสร็จ → บันทึกทันที", saved.startsWith("บันทึกรายการ : "), saved.split("\n")[0] ?? "");
  expect(
    "เจ้าของผลงานเป็นคนบนใบ ไม่ใช่คนส่ง",
    saved.includes(owner.first) && !saved.includes(sender.first),
    saved.split("\n")[2] ?? "",
  );

  // ── ๒. บันทึกทันที ไม่มีขั้นยืนยัน ──────────────────────────
  const [record] = await db
    .select()
    .from(teacherRecords)
    .where(like(teacherRecords.title, "[TEST]%"));
  expect(
    "staff_id = เจ้าของ (คนบนใบ)",
    record?.staffId === owner.id,
    `ได้ ${record?.staffId} ต้องการ ${owner.id}`,
  );
  expect(
    "submitted_by_staff_id = คนส่ง",
    record?.submittedByStaffId === sender.id,
    `ได้ ${record?.submittedByStaffId} ต้องการ ${sender.id}`,
  );
  expect("เก็บชั่วโมงถูก", record?.hours === 12, String(record?.hours));
  expect(
    "คำนวณปีงบประมาณตอนบันทึก",
    record?.fiscalYear === 2569,
    String(record?.fiscalYear),
  );

  // ── ๓. คนอื่นส่งใบเดียวกันเข้ามา — ต้องเจอว่าซ้ำ ไม่ใช่บันทึกให้ ──
  const taskOther = await makeTask(otherRef, "IMAGE-A");
  const crossUser = await callTool(taskOther, "save_certificate_draft", {
    nameOnCertificate: ownerName,
    recordType: "development",
    activityKind: "ผ่านการอบรม",
    title: "[TEST] การอบรมเชิงปฏิบัติการ PA",
    organizer: "สพม.สุราษฎร์ธานี ชุมพร",
    startDate: "2026-04-07",
    hours: 12,
    isCertificate: true,
  });
  expect(
    "คนอื่นส่งใบเดิมซ้ำ → บอกว่าซ้ำ ไม่บันทึกเพิ่ม",
    crossUser.startsWith("พบรายการนี้ซ้ำ"),
    crossUser.split("\n")[0] ?? "",
  );

  // ── ๔. คนละงานจริง ต้องบันทึกได้เลย ─────────────────────────
  const task4 = await makeTask(senderRef, "IMAGE-C");
  const diffResult = await callTool(task4, "save_certificate_draft", {
    nameOnCertificate: ownerName,
    recordType: "honor",
    activityKind: "เป็นผู้ฝึกซ้อม",
    title: "[TEST] การแข่งขันทักษะคอมพิวเตอร์ ม.๑-ม.๓",
    organizer: "อบจ.สุราษฎร์ธานี",
    startDate: "2026-07-19",
    isCertificate: true,
  });
  expect("คนละงานจริง → บันทึกได้เลย", diffResult.startsWith("บันทึกรายการ : "), diffResult.split("\n")[0] ?? "");

  // ── ๙ก. ภาพกิจกรรมทางไลน์ → ปฏิเสธตั้งแต่ต้น ครูต้องกรอกเอง ────
  const task5 = await makeTask(senderRef, "IMAGE-D");
  const photo = await callTool(task5, "save_certificate_draft", {
    recordType: "development",
    activityKind: "ผ่านการอบรม",
    isCertificate: false,
  });
  expect(
    "ภาพกิจกรรม → ไม่บันทึก บอกครูให้กรอกเอง",
    photo.includes("ไม่ใช่เกียรติบัตร"),
    photo.split("\n")[0] ?? "",
  );

  // ── ๙ข. เกียรติบัตรที่อ่านได้ไม่ครบ ต้องยังไม่บันทึกและบอกว่าขาดอะไร ──
  const task5b = await makeTask(senderRef, "IMAGE-D2");
  const partial = await callTool(task5b, "save_certificate_draft", {
    recordType: "development",
    activityKind: "ผ่านการอบรม",
    isCertificate: true,
  });
  expect(
    "เกียรติบัตรข้อมูลไม่ครบ → ไม่บันทึก บอกว่าขาดอะไร",
    partial.includes("ยังบันทึกไม่ได้") && partial.includes("ขาด"),
    partial.split("\n")[0] ?? "",
  );

  // ── ๑๐. ชื่อบนใบไม่มีในทะเบียน → ไม่ตกไปใช้ชื่อคนส่ง ────────
  const task6 = await makeTask(senderRef, "IMAGE-E");
  const unknownName = await callTool(task6, "save_certificate_draft", {
    nameOnCertificate: "สมมติ ไม่มีจริงเลย",
    recordType: "development",
    activityKind: "ผ่านการอบรม",
    title: "[TEST] อบรมของคนนอก",
    organizer: "หน่วยงานภายนอก",
    startDate: "2026-05-01",
    isCertificate: true,
  });
  expect(
    "ชื่อไม่มีในทะเบียน → ไม่บันทึก และไม่ตกไปใช้ชื่อคนส่ง",
    unknownName.includes("ยังบันทึกไม่ได้") &&
      unknownName.includes("เจ้าของผลงาน") &&
      !unknownName.includes(sender.first),
    unknownName.split("\n")[0] ?? "",
  );

  // ── ๑๑. ชนิดกิจกรรมผิด → บอกรายการที่ถูก ───────────────────
  const task7 = await makeTask(senderRef, null);
  const badKind = await callTool(task7, "save_certificate_draft", {
    recordType: "development",
    activityKind: "อะไรก็ไม่รู้",
    isCertificate: true,
  });
  expect(
    "ชนิดผิด → คืนรายการที่ถูกให้โมเดลแก้เอง",
    badKind.includes("ไม่รู้จักชนิด") && badKind.includes("ผ่านการอบรม"),
    badKind,
  );

  // ── ๑๒. ส่งปี พ.ศ. มา → บังคับให้แปลงก่อน ───────────────────
  const buddhistYear = await callTool(task7, "save_certificate_draft", {
    recordType: "development",
    activityKind: "ผ่านการอบรม",
    startDate: "2569-04-07",
    isCertificate: true,
  });
  expect(
    "ส่งปี พ.ศ. มา → ปฏิเสธ บอกให้ลบ 543",
    buddhistYear.includes("ยังเป็น พ.ศ."),
    buddhistYear,
  );

  // ── ๑๔. view แยกสองตารางถูกต้อง ─────────────────────────────
  const dev = await db.execute(
    "select count(*)::int n from v_self_development where title like '[TEST]%'",
  );
  const honor = await db.execute(
    "select count(*)::int n from v_honors where title like '[TEST]%'",
  );
  const devCount = Number((dev.rows[0] as { n: number }).n);
  const honorCount = Number((honor.rows[0] as { n: number }).n);
  // บันทึกจริงใบเดียว — อีกใบถูกกันเพราะซ้ำ
  expect(
    "v_self_development เห็นเฉพาะการพัฒนาตนเองและวิชาชีพ",
    devCount === 1,
    `${devCount} รายการ (ต้องการ 1)`,
  );
  expect("v_honors เห็นเฉพาะรางวัล", honorCount === 1, `${honorCount} รายการ (ต้องการ 1)`);

  await cleanup();

  const leftover = await db
    .select({ id: teacherRecords.id })
    .from(teacherRecords)
    .where(like(teacherRecords.title, "[TEST]%"));
  expect("ล้างข้อมูลทดสอบหมด", leftover.length === 0, `เหลือ ${leftover.length} แถว`);

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
