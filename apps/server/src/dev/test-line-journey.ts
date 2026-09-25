/**
 * จำลองเส้นทางของครูคนหนึ่งทาง LINE ตั้งแต่แอดเพื่อนจนส่งเกียรติบัตร
 *
 * ยิงเข้า handleLineEvents ตรง ๆ ด้วย deps ปลอม จึงไม่ต้องเปิดเซิร์ฟเวอร์
 * ไม่ต้องมีคิว และไม่ส่งข้อความหา OA จริงแม้แต่ข้อความเดียว
 * (งานที่สร้างจะค้างอยู่ในคิว ไม่ถูกประมวลผล — ส่วนนั้นทดสอบแยกด้วย test-cert-flow)
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-line-journey.ts [รูป.jpeg]
 */
import { readFile } from "node:fs/promises";

import { desc, eq, like } from "drizzle-orm";

import { closeDb, db } from "../db/client.js";
import { ensureTestStaff, removeTestStaff } from "./fixtures.js";
import { listTaskFiles } from "../db/repo.js";
import {
  recordDrafts,
  staff,
  staffLineAccounts,
  tasks,
} from "../db/schema.js";
import {
  handleLineEvents,
  type LineHandlerDeps,
} from "../line/handlers.js";
import type { LineWebhookEvent } from "../line/types.js";

const USER = "Utest-journey-00000000000000001";
const SOURCE_REF = `line:${USER}`;

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: detail.replace(/\n/g, " ⏎ ").slice(0, 100) });
};

/** เก็บข้อความที่ระบบจะตอบกลับ แทนการยิงไป LINE จริง */
const sent: string[] = [];

function makeDeps(imagePath: string | null): LineHandlerDeps {
  return {
    reply: async (_token, messages) => {
      // การ์ด Flex ไม่มี text — เก็บ altText แทน เพื่อให้เทสต์ที่เทียบข้อความยังใช้ได้
      for (const m of messages) sent.push(m.type === "text" ? m.text : m.altText);
    },
    fetchContent: async () => {
      if (!imagePath) throw new Error("ไม่ได้ระบุรูปสำหรับทดสอบ");
      return { data: await readFile(imagePath), mimeType: "image/jpeg" };
    },
  };
}

function textEvent(text: string): LineWebhookEvent {
  return {
    type: "message",
    replyToken: "a".repeat(32),
    source: { type: "user", userId: USER },
    timestamp: Date.now(),
    deliveryContext: { isRedelivery: false },
    message: { id: String(Date.now()), type: "text", text },
  };
}

function lastReply(): string {
  return sent[sent.length - 1] ?? "";
}

async function cleanup(): Promise<void> {
  await db.delete(recordDrafts).where(eq(recordDrafts.sourceRef, SOURCE_REF));
  await db.delete(tasks).where(eq(tasks.sourceRef, SOURCE_REF));
  await db
    .delete(staffLineAccounts)
    .where(like(staffLineAccounts.lineUserId, "Utest-%"));
}

async function main(): Promise<void> {
  await cleanup();

  const imagePath = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? null;
  const deps = makeDeps(imagePath);

  // ฐานว่าง (CI หรือเครื่องใหม่) ให้สร้างครูทดสอบเอง แล้วลบทิ้งตอนจบ
  const fixture = await ensureTestStaff();
  const person = { id: fixture.id, first: fixture.firstName, last: fixture.lastName };
  console.log(`ครูตัวอย่าง: ${person.first} ${person.last}\n`);

  // ๑. แอดเพื่อน
  await handleLineEvents(
    [
      {
        type: "follow",
        replyToken: "b".repeat(32),
        source: { type: "user", userId: USER },
        timestamp: Date.now(),
        deliveryContext: { isRedelivery: false },
      },
    ],
    deps,
  );
  expect(
    "แอดเพื่อน → ชวนผูกบัญชี",
    lastReply().includes("กรุณาพิมพ์ ชื่อ"),
    lastReply(),
  );

  // ๒. ทักมาลอย ๆ ก่อนผูกบัญชี
  await handleLineEvents([textEvent("สวัสดีครับ")], deps);
  expect(
    "ทักลอย ๆ → ชวนผูกบัญชี ไม่หาว่าไม่มีในทะเบียน",
    !lastReply().includes("ไม่พบชื่อนี้"),
    lastReply(),
  );

  // ๓. ส่งรูปก่อนผูกบัญชี — ต้องไม่สร้างงาน
  if (imagePath) {
    await handleLineEvents(
      [{ ...textEvent(""), message: { id: "img-early", type: "image" } }],
      deps,
    );
    const early = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.sourceRef, SOURCE_REF));
    expect(
      "ส่งรูปก่อนผูกบัญชี → ไม่สร้างงาน ไม่เสียค่าโมเดล",
      early.length === 0,
      `มีงาน ${early.length} รายการ`,
    );
  }

  // ๔. พิมพ์ชื่อต้น → ผูกทันที ไม่ถามยืนยัน
  await handleLineEvents([textEvent(person.first)], deps);
  expect(
    "พิมพ์ชื่อต้น → ผูกบัญชีทันที",
    lastReply().includes("ผูกบัญชีเรียบร้อย"),
    lastReply().split("\n")[0] ?? "",
  );

  // ๕. ข้อความหลังผูกแล้ว → ปฏิเสธสุภาพ ไม่สร้างงาน
  const beforeText = (
    await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.sourceRef, SOURCE_REF))
  ).length;
  await handleLineEvents([textEvent("ขอบคุณครับ")], deps);
  const afterText = (
    await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.sourceRef, SOURCE_REF))
  ).length;
  expect(
    "ข้อความหลังผูกแล้ว → ปฏิเสธ ไม่สร้างงาน",
    lastReply().includes("รับเฉพาะรูปเกียรติบัตร") && afterText === beforeText,
    lastReply().split("\n")[0] ?? "",
  );

  // ๖. ส่งสติกเกอร์
  await handleLineEvents(
    [{ ...textEvent(""), message: { id: "stk", type: "sticker" } }],
    deps,
  );
  expect(
    "ส่งสติกเกอร์ → ตอบสำเร็จรูป ไม่สร้างงาน",
    lastReply().includes("ข้อความกับรูปภาพ"),
    lastReply(),
  );

  // ๗. ส่งรูปเกียรติบัตรจริง
  if (imagePath) {
    await handleLineEvents(
      [{ ...textEvent(""), message: { id: "img-real", type: "image" } }],
      deps,
    );

    const [task] = await db
      .select({ id: tasks.id, agentId: tasks.agentId, input: tasks.input })
      .from(tasks)
      .where(eq(tasks.sourceRef, SOURCE_REF))
      .orderBy(desc(tasks.createdAt))
      .limit(1);

    expect(
      "ส่งรูป → สร้างงานให้ มุดสัง",
      task?.agentId === "moodsan",
      `agent = ${task?.agentId ?? "ไม่มีงาน"}`,
    );

    if (task) {
      const files = await listTaskFiles(task.id);
      expect(
        "ไฟล์รูปถูกแนบกับงาน",
        files.length === 1 && files[0]?.mimeType.startsWith("image/") === true,
        `${files.length} ไฟล์ · ${files[0]?.mimeType ?? "—"} · ${files[0]?.sizeBytes ?? 0} bytes`,
      );
    }
  } else {
    console.log("(ไม่ได้ใส่ path รูป — ข้ามการทดสอบเส้นทางรูปภาพ)\n");
  }

  // ๘. เลิกติดตาม → ปิดบัญชี แต่ไม่ลบ
  await handleLineEvents(
    [
      {
        type: "unfollow",
        source: { type: "user", userId: USER },
        timestamp: Date.now(),
        deliveryContext: { isRedelivery: false },
      },
    ],
    deps,
  );
  const [account] = await db
    .select({ isActive: staffLineAccounts.isActive })
    .from(staffLineAccounts)
    .where(eq(staffLineAccounts.lineUserId, USER));
  expect(
    "เลิกติดตาม → ปิดบัญชีแต่ไม่ลบทิ้ง",
    account?.isActive === false,
    account ? `is_active = ${account.isActive}` : "แถวหายไป!",
  );

  await cleanup();
  await removeTestStaff(fixture);

  console.log();
  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name}\n     ${detail}`);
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
