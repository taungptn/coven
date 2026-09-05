import { config } from "../config.js";
import { getTask } from "../db/repo.js";
import { getTemplate } from "../db/templates.js";
import type { TaskRow } from "../db/schema.js";
import { getLineClient } from "./client.js";
import { toLineTextMessages } from "./format.js";
import { takeComposedReply } from "./composed-replies.js";
import { takeReplyToken } from "./reply-tokens.js";

/** ปลายทางของ push — sourceRef เก็บเป็น "line:U…" */
const SOURCE_PREFIX = "line:";


export function lineUserIdFromSourceRef(sourceRef: string): string {
  return sourceRef.slice(SOURCE_PREFIX.length);
}

export function toLineSourceRef(userId: string): string {
  return `${SOURCE_PREFIX}${userId}`;
}

/**
 * ส่งคำตอบกลับไปที่แชท LINE
 *
 * ลองใช้ replyToken ก่อนเพราะฟรี ถ้าหมดอายุแล้วค่อย push
 */
export async function notifyLineTaskFinished(task: TaskRow): Promise<void> {
  const client = getLineClient();
  if (!client || task.source !== "line" || !task.sourceRef || !task.result) {
    return;
  }

  /**
   * ใช้ข้อความที่โค้ดประกอบจากเทมเพลตก่อนเสมอ ถ้ามี
   * คำตอบของโมเดลเป็นทางสำรอง — ใช้เมื่อไม่ได้ผ่าน tool (เช่นอ่านรูปไม่สำเร็จ)
   */
  const messages = toLineTextMessages(
    takeComposedReply(task.id) ?? task.result,
  );
  const token = takeReplyToken(task.id);

  if (token) {
    try {
      await client.reply(token, messages);
      return;
    } catch (error) {
      // โทเคนหมดอายุหรือถูกใช้ไปแล้ว — ไม่ใช่เรื่องผิดปกติ ตกไป push ต่อ
      console.warn("[line] ตอบด้วย replyToken ไม่สำเร็จ ใช้ push แทน:", error);
    }
  }

  await client.push(lineUserIdFromSourceRef(task.sourceRef), messages);
}

/**
 * แจ้งครูเมื่องานล้มเหลว
 *
 * ห้ามส่งข้อความ error ดิบให้ครู — ครูอ่านไม่รู้เรื่องและอาจมีรายละเอียดภายในระบบปนอยู่
 * รายละเอียดทางเทคนิคไปที่ห้อง #alerts ตามเดิม (discord/notify.ts จัดการให้แล้ว)
 */
export async function notifyLineTaskFailed(taskId: string): Promise<void> {
  if (!config.line.enabled) return;

  const client = getLineClient();
  if (!client) return;

  const task = await getTask(taskId);
  if (task?.source !== "line" || !task.sourceRef) return;

  const messages = [
    { type: "text" as const, text: await getTemplate("task_failed") },
  ];

  const token = takeReplyToken(taskId);
  if (token) {
    try {
      await client.reply(token, messages);
      return;
    } catch {
      // ตกไป push
    }
  }

  await client.push(lineUserIdFromSourceRef(task.sourceRef), messages);
}
