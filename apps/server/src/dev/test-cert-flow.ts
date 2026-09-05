/**
 * เดินโฟลว์เต็มกับรูปจริง: อ่าน → บันทึกทันที → ตอบครูจากเทมเพลต
 * แล้วส่งใบเดิมซ้ำ เพื่อดูว่าตัวกันรายการซ้ำทำงานจริงไหม
 *
 * เรียกโมเดลจริง จึงเสียเงินราวใบละ $0.02 — ใช้ตอนต้องการพิสูจน์ทั้งเส้นทาง
 * ล้างข้อมูลทดสอบเมื่อจบ (ใส่ --keep เพื่อเก็บไว้ดูในฐานข้อมูล)
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-cert-flow.ts รูป1.jpeg [รูปซ้ำ.jpeg]
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { eq, like } from "drizzle-orm";

import { runAgent } from "../agents/runtime.js";
import { takeComposedReply } from "../line/composed-replies.js";
import { closeDb, db } from "../db/client.js";
import { addTaskFile, createTask, listTaskFiles, markTaskDone } from "../db/repo.js";
import {
  recordDrafts,
  staff,
  staffLineAccounts,
  tasks,
  teacherRecords,
} from "../db/schema.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";

const USER = "Utest-flow-00000000000000000001";
const SOURCE_REF = `line:${USER}`;

async function cleanup(): Promise<void> {
  const taskIds = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.sourceRef, SOURCE_REF));
  for (const { id } of taskIds) {
    await db.delete(teacherRecords).where(eq(teacherRecords.sourceTaskId, id));
  }
  await db.delete(recordDrafts).where(eq(recordDrafts.sourceRef, SOURCE_REF));
  await db.delete(tasks).where(eq(tasks.sourceRef, SOURCE_REF));
  await db
    .delete(staffLineAccounts)
    .where(like(staffLineAccounts.lineUserId, "Utest-%"));
}

/** หนึ่งเทิร์นของบทสนทนา — คืนคำตอบที่ครูจะเห็น */
async function turn(
  input: string,
  imagePath: string | null,
  history: Array<{ input: string; result: string }>,
): Promise<{
  text: string;
  modelText: string;
  costUsd: number;
  rounds: number;
  tools: Record<string, number>;
}> {
  const task = await createTask({
    source: "line",
    sourceRef: SOURCE_REF,
    agentId: "moodsan",
    input,
  });

  if (imagePath) {
    const data = await readFile(imagePath);
    const stored = await storeTaskFile(task.id, basename(imagePath), data);
    await addTaskFile({
      taskId: task.id,
      filename: stored.filename,
      storagePath: stored.storagePath,
      mimeType: guessMimeType(stored.filename),
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256,
    });
  }

  const files = await listTaskFiles(task.id);
  const result = await runAgent({ task, files, history });
  await markTaskDone(task.id, result.text);
  // ข้อความที่ครูได้รับจริงคือตัวที่โค้ดประกอบจากเทมเพลต ไม่ใช่คำตอบของโมเดล
  return {
    text: takeComposedReply(task.id) ?? result.text,
    modelText: result.text,
    costUsd: result.costUsd,
    rounds: result.rounds,
    tools: result.toolBreakdown,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const keep = argv.includes("--keep");
  const paths = argv.filter((arg) => !arg.startsWith("--"));

  if (paths.length === 0) {
    console.error("ใส่ path ของรูปเกียรติบัตรมาด้วย (ใบที่สองใส่ใบซ้ำเพื่อทดสอบตัวกันซ้ำ)");
    process.exitCode = 1;
    return;
  }

  await cleanup();

  // ผูกบัญชีให้ผู้ส่งทดสอบ
  const [sender] = await db
    .select({ id: staff.id, first: staff.firstName, last: staff.lastName })
    .from(staff)
    .where(eq(staff.isActive, true))
    .limit(1);
  if (!sender) {
    console.error("ไม่มีข้อมูลบุคลากรในฐาน");
    process.exitCode = 1;
    return;
  }
  await db.insert(staffLineAccounts).values({
    lineUserId: USER,
    staffId: sender.id,
    claimedName: "ทดสอบ",
  });
  console.log(`ผู้ส่ง: ${sender.first} ${sender.last}\n`);

  const history: Array<{ input: string; result: string }> = [];
  let total = 0;
  let modelCalls = 0;

  for (const [index, path] of paths.entries()) {
    const label = index === 0 ? "ใบแรก" : `ใบที่ ${index + 1}`;
    console.log(`${"═".repeat(64)}\n📤 ${label}: ${basename(path)}`);

    const prompt = "ช่วยอ่านเกียรติบัตรใบนี้ให้หน่อย";
    const read = await turn(prompt, path, history);
    total += read.costUsd;
    modelCalls += 1;
    console.log(`\n📱 ครูเห็น (จากเทมเพลต):\n${read.text}\n`);
    console.log(`   [โมเดลเขียนว่า "${read.modelText.trim()}" — ไม่ได้ถูกส่ง]\n`);
    console.log(
      `   เรียกโมเดล ${read.rounds} รอบ · tool ที่ใช้: ` +
        (Object.entries(read.tools).map(([n, c]) => `${n}×${c}`).join(" · ") || "ไม่มี") +
        ` · $${read.costUsd.toFixed(4)}\n`,
    );
    history.push({ input: prompt, result: read.text });

    // ตั้งแต่เฟส G ระบบบันทึกให้ทันทีตอนอ่านเสร็จ ไม่มีเทิร์นยืนยันอีกแล้ว
  }

  const saved = await db
    .select({
      title: teacherRecords.title,
      startDate: teacherRecords.startDate,
      hours: teacherRecords.hours,
      staffId: teacherRecords.staffId,
      submittedBy: teacherRecords.submittedByStaffId,
      nameOnCert: teacherRecords.nameOnCertificate,
    })
    .from(teacherRecords)
    .where(like(teacherRecords.imageFilename, "%"))
    .orderBy(teacherRecords.createdAt);

  const mine = saved.filter((row) => row.submittedBy === sender.id);
  console.log(`${"═".repeat(64)}`);
  console.log(`บันทึกลงฐานข้อมูลจริง ${mine.length} รายการ`);
  for (const row of mine) {
    console.log(
      `  • ${row.title} · ${row.startDate}${row.hours ? ` · ${row.hours} ชม.` : ""}` +
        ` · เจ้าของ staff#${row.staffId} (บนใบ: ${row.nameOnCert ?? "—"})`,
    );
  }
  console.log(`รวมค่าโมเดล $${total.toFixed(4)}`);
  console.log(
    `เรียกโมเดล ${modelCalls} ครั้ง สำหรับ ${paths.length} ใบ` +
      (modelCalls === paths.length ? "  ✅ ใบละครั้งเดียว" : "  ⚠️ มากกว่าที่ควร"),
  );

  if (!keep) {
    await cleanup();
    console.log("ล้างข้อมูลทดสอบแล้ว");
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
