import type { TaskRow } from "../db/schema.js";
import {
  notifyTaskFailed as notifyDiscordTaskFailed,
  notifyTaskFinished as notifyDiscordTaskFinished,
  type FinishInfo,
} from "../discord/notify.js";
import {
  notifyLineTaskFailed,
  notifyLineTaskFinished,
} from "../line/notify.js";

export type { FinishInfo };

/**
 * ทางออกของผลงาน — จุดเดียวที่รู้ว่างานนี้มาจากช่องทางไหน
 *
 * ห้อง #job-updates กับ #alerts ยังได้ทุกงานเหมือนเดิม เพราะเป็นหน้าจอของเจ้าของระบบ
 * ไม่ใช่ของผู้ใช้ปลายทาง — ส่วนคำตอบจริงวิ่งกลับไปเฉพาะช่องทางที่งานเข้ามา
 * (ตัวฟังก์ชันฝั่ง Discord เช็ค task.source === "discord" ให้อยู่แล้ว)
 */
export async function notifyTaskFinished(
  task: TaskRow,
  info: FinishInfo,
): Promise<void> {
  await notifyDiscordTaskFinished(task, info).catch((error: unknown) => {
    console.error("[notify] แจ้งผลทาง Discord ล้มเหลว:", error);
  });

  if (task.source === "line") {
    await notifyLineTaskFinished(task).catch((error: unknown) => {
      console.error("[notify] ส่งผลลัพธ์ทาง LINE ล้มเหลว:", error);
    });
  }
}

export async function notifyTaskFailed(
  taskId: string,
  message: string,
): Promise<void> {
  await notifyDiscordTaskFailed(taskId, message).catch((error: unknown) => {
    console.error("[notify] แจ้งงานล้มเหลวทาง Discord ไม่สำเร็จ:", error);
  });

  await notifyLineTaskFailed(taskId).catch((error: unknown) => {
    console.error("[notify] แจ้งงานล้มเหลวทาง LINE ไม่สำเร็จ:", error);
  });
}
