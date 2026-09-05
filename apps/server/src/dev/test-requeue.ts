/**
 * ตรวจว่างานที่ค้างตอนเซิร์ฟเวอร์รีสตาร์ต ถูกส่งกลับเข้าคิว ไม่ใช่ทิ้ง
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-requeue.ts
 */
import { eq, like } from "drizzle-orm";

import { closeDb, db } from "../db/client.js";
import { createTask, recoverStaleRunningTasks } from "../db/repo.js";
import { taskEvents, tasks } from "../db/schema.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 80) });
};

await db.delete(tasks).where(like(tasks.input, "[REQ]%"));

const task = await createTask({
  source: "line", sourceRef: "line:Utest-requeue", agentId: "moodsan",
  input: "[REQ] งานทดสอบการกู้คืน",
});
const id = task.id;
await db.update(tasks).set({ status: "running", startedAt: new Date() })
  .where(eq(tasks.id, id));

const sent: string[] = [];
const first = await recoverStaleRunningTasks(async (taskId) => { sent.push(taskId); });
const [afterFirst] = await db.select({ status: tasks.status, startedAt: tasks.startedAt })
  .from(tasks).where(eq(tasks.id, id));

expect("ครั้งแรก: ส่งกลับเข้าคิว ไม่ปิดทิ้ง",
  first.requeued === 1 && first.failed === 0, JSON.stringify(first));
expect("สถานะกลับเป็น queued และล้างเวลาเริ่ม",
  afterFirst?.status === "queued" && afterFirst.startedAt === null,
  `${afterFirst?.status} · startedAt=${String(afterFirst?.startedAt)}`);
expect("ถูกส่งเข้าคิวจริง", sent.length === 1 && sent[0] === id, JSON.stringify(sent));

// ล้มซ้ำรอบสอง — ต้องไม่วนส่งกลับอีก
await db.update(tasks).set({ status: "running", startedAt: new Date() })
  .where(eq(tasks.id, id));
const second = await recoverStaleRunningTasks(async (taskId) => { sent.push(taskId); });
const [afterSecond] = await db.select({ status: tasks.status, error: tasks.error })
  .from(tasks).where(eq(tasks.id, id));

expect("ครั้งที่สอง: ปิดเป็น failed ไม่วนซ้ำ",
  second.requeued === 0 && second.failed === 1, JSON.stringify(second));
expect("สถานะเป็น failed พร้อมเหตุผล",
  afterSecond?.status === "failed" && Boolean(afterSecond.error),
  `${afterSecond?.status} · ${afterSecond?.error ?? ""}`);
expect("ไม่ถูกส่งเข้าคิวรอบสอง", sent.length === 1, JSON.stringify(sent));

const trail = await db.select({ type: taskEvents.type }).from(taskEvents)
  .where(eq(taskEvents.taskId, id));
expect("มีร่องรอย requeued ใน timeline",
  trail.some((e) => e.type === "requeued"), trail.map((e) => e.type).join(" · "));

await db.delete(tasks).where(like(tasks.input, "[REQ]%"));

for (const { name, ok, detail } of results) {
  console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
if (failed > 0) process.exitCode = 1;
await closeDb();
