/**
 * เทียบคุณภาพการอ่านเกียรติบัตรระหว่างโมเดล บนรูปชุดเดียวกัน
 *
 * เรียกโมเดลจริงทั้งสองตัว จึงเสียเงิน — ใช้ตอนต้องตัดสินใจว่าลดโมเดลลงได้ไหม
 * เทียบทีละช่องกับสิ่งที่บันทึกไว้จริง ไม่ใช่ดูด้วยตาว่า "อ่านออกไหม"
 * เพราะความเสี่ยงคือ **อ่านผิดเงียบ ๆ** ไม่ใช่อ่านไม่ออก
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-model-compare.ts <โฟลเดอร์รูป>
 */
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { readdir } from "node:fs/promises";

import { eq, like } from "drizzle-orm";

import { runAgent } from "../agents/runtime.js";
import { closeDb, db } from "../db/client.js";
import { addTaskFile, createTask, listTaskFiles } from "../db/repo.js";
import { recordDrafts, staffLineAccounts, staff, tasks } from "../db/schema.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";

/** ชุดที่จะเทียบ — แก้ตรงนี้เวลาอยากลองโมเดลหรือระดับการคิดอื่น */
const CONFIGS = [
  { label: "sonnet-medium", model: "claude-sonnet-5", effort: "medium" },
  { label: "opus-low", model: "claude-opus-5", effort: "low" },
] as const;
const MODELS = CONFIGS.map((c) => c.model);
const EFFORTS = CONFIGS.map((c) => c.label);
const USER = "Utest-compare-0000000000000000001";
const SOURCE_REF = `line:${USER}`;

const dir = process.argv[2];
if (!dir) {
  console.error("ใส่โฟลเดอร์ที่มีรูปเกียรติบัตรมาด้วย");
  process.exit(1);
}

async function cleanup(): Promise<void> {
  const rows = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.sourceRef, SOURCE_REF));
  for (const r of rows) await db.delete(recordDrafts).where(eq(recordDrafts.taskId, r.id));
  await db.delete(tasks).where(eq(tasks.sourceRef, SOURCE_REF));
  await db.delete(staffLineAccounts).where(eq(staffLineAccounts.lineUserId, USER));
}

await cleanup();
const person = (await db.select({ id: staff.id }).from(staff).limit(1))[0]!;
await db.insert(staffLineAccounts).values({
  lineUserId: USER, staffId: person.id, claimedName: "ทดสอบเทียบโมเดล", isActive: true,
});

const files = (await readdir(dir)).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
console.log(`รูปทดสอบ ${files.length} ใบ · ${EFFORTS.join(" vs ")}\n`);

type Read = { model: string; seconds: number; cost: number; draft: Record<string, unknown> | null; text: string };
const table: Array<{ file: string; reads: Read[] }> = [];

for (const file of files) {
  const data = await readFile(join(dir, file));
  const reads: Read[] = [];

  for (const [mi, model] of MODELS.entries()) {
    const task = await createTask({
      source: "line", sourceRef: SOURCE_REF, agentId: "moodsan",
      input: "ช่วยอ่านเกียรติบัตรใบนี้ให้หน่อย",
    });
    const stored = await storeTaskFile(task.id, file, data);
    await addTaskFile({
      taskId: task.id, filename: stored.filename, storagePath: stored.storagePath,
      mimeType: guessMimeType(file), sizeBytes: stored.sizeBytes, sha256: stored.sha256,
    });

    const started = Date.now();
    let cost = 0;
    let text = "";
    try {
      const result = await runAgent({
        task, files: await listTaskFiles(task.id), history: [],
        modelOverride: CONFIGS[mi]!.model, effortOverride: CONFIGS[mi]!.effort,
      });
      cost = result.costUsd;
      text = result.text;
    } catch (error) {
      text = "ล้มเหลว: " + (error instanceof Error ? error.message : String(error));
    }

    const [draft] = await db.select().from(recordDrafts).where(eq(recordDrafts.taskId, task.id));
    reads.push({
      model, seconds: Math.round((Date.now() - started) / 1000), cost, text,
      draft: draft
        ? {
            ชื่อบนใบ: draft.nameOnCertificate, เรื่อง: draft.title,
            หน่วยงาน: draft.organizer, วันที่: draft.startDate,
            ถึงวันที่: draft.endDate, ชั่วโมง: draft.hours, สถานที่: draft.venue,
          }
        : null,
    });
  }
  table.push({ file, reads });
}

for (const { file, reads } of table) {
  console.log("═".repeat(76));
  console.log("📄 " + basename(file));
  const keys = ["ชื่อบนใบ", "เรื่อง", "หน่วยงาน", "วันที่", "ถึงวันที่", "ชั่วโมง", "สถานที่"];
  let diffs = 0;
  for (const k of keys) {
    const vals = reads.map((r) => String(r.draft?.[k] ?? "—"));
    if (vals.every((v) => v === vals[0])) continue;
    diffs += 1;
    console.log(`  ≠ ${k.padEnd(10)} ${vals.map((v, i) => `${EFFORTS[i]}: ${v.slice(0, 70)}`).join("\n               ")}`);
  }
  if (diffs === 0) console.log("  = ตรงกันทุกช่อง");
  console.log("  " + reads.map((r) => `${EFFORTS[reads.indexOf(r)]} ${r.seconds}วิ $${r.cost.toFixed(4)}`).join(" · "));
  for (const r of reads) {
    if (!r.draft) console.log(`  ⚠️ ${EFFORTS[reads.indexOf(r)]} ไม่ได้บันทึกร่าง — ตอบว่า: ${r.text.replace(/\s+/g, " ").slice(0, 220)}`);
  }
}

console.log("═".repeat(76));
for (const [i, model] of MODELS.entries()) {
  const total = table.reduce((sum, row) => sum + (row.reads[i]?.cost ?? 0), 0);
  const secs = table.reduce((sum, row) => sum + (row.reads[i]?.seconds ?? 0), 0);
  const missed = table.filter((row) => !row.reads[i]?.draft).length;
  console.log(`${(EFFORTS[i] ?? model).padEnd(20)} รวม $${total.toFixed(4)} · ${secs} วิ · อ่านไม่ได้ ${missed} ใบ`);
}

if (!process.argv.includes("--keep")) await cleanup();
await closeDb();
