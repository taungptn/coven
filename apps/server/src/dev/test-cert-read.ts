/**
 * ให้เอเจ้นท์เกียรติบัตรอ่านรูปจริง แล้วพิมพ์ผลกับค่าใช้จ่ายออกมา
 *
 * ยิงเข้า runAgent ตรง ๆ ไม่ผ่าน LINE ไม่ผ่านคิว จึงใช้จูน skill ซ้ำ ๆ ได้เร็ว
 * ลบ task ทดสอบทิ้งเมื่อจบ (เว้นแต่ใส่ --keep) แต่คงแถวใน model_usage ไว้ให้เห็นต้นทุนจริง
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-cert-read.ts ~/Downloads/cert.jpg
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-cert-read.ts a.jpg b.jpg c.jpg
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { eq } from "drizzle-orm";

import { runAgent } from "../agents/runtime.js";
import { closeDb, db } from "../db/client.js";
import {
  addTaskFile,
  createTask,
  listTaskFiles,
  markTaskDone,
} from "../db/repo.js";
import { tasks } from "../db/schema.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";

const PROMPT = "ช่วยอ่านเกียรติบัตรใบนี้ให้หน่อย";

async function readOne(path: string, keep: boolean): Promise<number> {
  const filename = basename(path);
  console.log(`\n${"─".repeat(60)}\n📄 ${filename}`);

  const data = await readFile(path);
  const task = await createTask({
    source: "line",
    // ทำให้เหมือนงานที่มาจาก LINE จริง เพื่อให้ skill ทำงานในบริบทเดียวกัน
    sourceRef: "line:Udev-test-cert-read",
    agentId: "moodsan",
    input: PROMPT,
  });

  const stored = await storeTaskFile(task.id, filename, data);
  await addTaskFile({
    taskId: task.id,
    filename: stored.filename,
    storagePath: stored.storagePath,
    mimeType: guessMimeType(stored.filename),
    sizeBytes: stored.sizeBytes,
    sha256: stored.sha256,
  });

  const started = Date.now();
  const files = await listTaskFiles(task.id);
  // ไม่ส่ง history เข้าไป — ทดสอบการอ่านใบเดียวล้วน ๆ ไม่ให้ใบก่อนหน้ามีอิทธิพล
  const result = await runAgent({ task, files, history: [] });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);

  await markTaskDone(task.id, result.text);

  console.log(`\n${result.text}\n`);
  console.log(
    `⏱  ${seconds} วิ · ${result.model} · $${result.costUsd.toFixed(4)}` +
      (result.toolCalls > 0 ? ` · tool ${result.toolCalls} ครั้ง` : ""),
  );

  if (!keep) {
    await db.delete(tasks).where(eq(tasks.id, task.id));
  } else {
    console.log(`   task ${task.id.slice(0, 8)} เก็บไว้`);
  }

  return result.costUsd;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const keep = argv.includes("--keep");
  const paths = argv.filter((arg) => !arg.startsWith("--"));

  if (paths.length === 0) {
    console.error(
      "ใส่ path ของรูปเกียรติบัตรมาด้วย เช่น\n" +
        "  pnpm --filter @ai-office/server exec tsx src/dev/test-cert-read.ts ~/Downloads/cert.jpg",
    );
    process.exitCode = 1;
    return;
  }

  let total = 0;
  let failed = 0;
  for (const path of paths) {
    try {
      total += await readOne(path, keep);
    } catch (error) {
      failed += 1;
      console.error(`\n❌ ${basename(path)} ล้มเหลว:`, error);
    }
  }

  console.log(`\n${"─".repeat(60)}`);
  console.log(
    `อ่านไป ${paths.length - failed}/${paths.length} ใบ · รวม $${total.toFixed(4)}` +
      (paths.length > failed
        ? ` · เฉลี่ยใบละ $${(total / (paths.length - failed)).toFixed(4)}`
        : ""),
  );
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
