/**
 * ตรวจด่านก่อนเรียกโมเดล — ไฟล์เดิมที่เคยบันทึกแล้วต้องไม่ถูกอ่านซ้ำ
 *
 * ยิงเข้า handleLineEvents ตรง ๆ ด้วย fetchContent ปลอม จึงไม่แตะ LINE จริง
 * และไม่เรียกโมเดลเลย — วัดด้วยจำนวนแถวใน tasks ว่าเกิดงานขึ้นหรือไม่
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-image-gate.ts
 */
import { createHash } from "node:crypto";
import { eq, like } from "drizzle-orm";

import { createRecord } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import { recordKinds, staff, staffLineAccounts, tasks, teacherRecords } from "../db/schema.js";
import { handleLineEvents } from "../line/handlers.js";
import type { LineWebhookEvent } from "../line/types.js";

const USER = "Utest-gate-000000000000000000001";
const SOURCE_REF = `line:${USER}`;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const BIG = Buffer.alloc(11 * 1024 * 1024, 1);

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 90) });
};

async function cleanup(): Promise<void> {
  await db.delete(teacherRecords).where(like(teacherRecords.title, "[GATE]%"));
  await db.delete(tasks).where(eq(tasks.sourceRef, SOURCE_REF));
  await db.delete(staffLineAccounts).where(eq(staffLineAccounts.lineUserId, USER));
}

await cleanup();

const person = (await db.select({ id: staff.id }).from(staff).limit(1))[0]!;
const kind = (await db.select({ id: recordKinds.id }).from(recordKinds).limit(1))[0]!;
await db.insert(staffLineAccounts).values({
  lineUserId: USER, staffId: person.id, claimedName: "ทดสอบด่าน", isActive: true,
});

const replies: string[] = [];
const send = async (data: Buffer): Promise<void> => {
  replies.length = 0;
  const event: LineWebhookEvent = {
    type: "message", source: { type: "user", userId: USER },
    replyToken: "gate-token", timestamp: Date.now(),
    message: { type: "image", id: "img-" + data.byteLength },
  } as LineWebhookEvent;
  await handleLineEvents([event], {
    reply: async (_t, msgs) => {
      for (const m of msgs) if (m.type === "text") replies.push(m.text);
    },
    fetchContent: async () => ({ data, mimeType: "image/png" }),
  });
};

const taskCount = async (): Promise<number> =>
  (await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.sourceRef, SOURCE_REF))).length;

// ── ๑. รูปที่ยังไม่เคยเห็น ต้องสร้างงานให้โมเดลอ่าน ──────────
await send(PNG);
expect("รูปใหม่ → สร้างงานให้โมเดลอ่าน", (await taskCount()) === 1, `${await taskCount()} งาน`);

// ── ๒. ไฟล์เดิมที่ "ยังไม่ได้บันทึก" ต้องยังได้อ่านอีกครั้ง ──
await send(PNG);
expect("ส่งซ้ำตอนยังไม่มีรายการที่บันทึกไว้ → ยังได้อ่าน",
  (await taskCount()) === 2, `${await taskCount()} งาน`);

// ── ๓. พอมีรายการที่บันทึกจากไฟล์นี้แล้ว ต้องไม่อ่านซ้ำ ──────
const sha = createHash("sha256").update(PNG).digest("hex");
const recordId = await createRecord({
  staffId: person.id, kindId: kind.id, title: "[GATE] อบรมทดสอบด่านรูปซ้ำ",
  organizer: null, venue: null, startDate: "2026-03-04", endDate: null, hours: null,
});
await db.update(teacherRecords).set({ imageSha256: sha }).where(eq(teacherRecords.id, recordId));

const before = await taskCount();
await send(PNG);
expect("ไฟล์เดิมที่บันทึกแล้ว → ไม่สร้างงาน ไม่เสียค่าโมเดล",
  (await taskCount()) === before, `${await taskCount()} งาน (ก่อนหน้า ${before})`);
expect("ตอบครูว่าซ้ำ พร้อมบอกว่าซ้ำกับใบไหน",
  replies.some((r) => r.includes("ซ้ำ") && r.includes("[GATE] อบรมทดสอบด่านรูปซ้ำ")),
  replies.join(" / "));

// ── ๔. รูปใหญ่เกิน ต้องตอบเลย ไม่สร้างงาน ────────────────────
const beforeBig = await taskCount();
await send(BIG);
expect("รูปใหญ่เกิน 10MB → ตอบเลย ไม่สร้างงาน",
  (await taskCount()) === beforeBig, `${await taskCount()} งาน`);
expect("บอกครูว่ารูปใหญ่เกิน", replies.some((r) => r.includes("ใหญ่เกินไป")), replies.join(" / "));

await cleanup();

for (const { name, ok, detail } of results) {
  console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
if (failed > 0) process.exitCode = 1;
await closeDb();
