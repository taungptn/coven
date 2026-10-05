// pg-boss v12 เป็น named export (v10 เคยเป็น default)
import { PgBoss } from "pg-boss";

import { config } from "../config.js";

export const RUN_TASK_QUEUE = "run-task";
export const CHECK_MYOFFICE_QUEUE = "check-myoffice";
export const SYNC_VAULT_QUEUE = "sync-vault";

export interface RunTaskJob {
  taskId: string;
}

let boss: PgBoss | undefined;

export async function startQueue(): Promise<PgBoss> {
  if (boss) return boss;

  const instance = new PgBoss({
    connectionString: config.databaseUrl,
    // pg-boss สร้าง schema ของตัวเองในฐานข้อมูลเดียวกับแอป
    schema: "pgboss",
  });

  instance.on("error", (error) => {
    console.error("[queue] error:", error);
  });

  await instance.start();
  await instance.createQueue(RUN_TASK_QUEUE);
  await instance.createQueue(CHECK_MYOFFICE_QUEUE);
  await instance.createQueue(SYNC_VAULT_QUEUE);

  boss = instance;
  return instance;
}

export function getQueue(): PgBoss {
  if (!boss) throw new Error("ยังไม่ได้เรียก startQueue()");
  return boss;
}

export async function enqueueTask(taskId: string): Promise<void> {
  await getQueue().send(RUN_TASK_QUEUE, { taskId } satisfies RunTaskJob, {
    retryLimit: 0,
  });
}

export async function stopQueue(): Promise<void> {
  if (!boss) return;
  await boss.stop({ graceful: true });
  boss = undefined;
}

/**
 * ตั้งตารางตรวจ MyOffice อัตโนมัติ
 *
 * pg-boss เก็บตารางไว้ในฐานข้อมูล การเรียกซ้ำด้วย cron เดิมจึงไม่สร้างซ้ำ
 * แต่ถ้าผู้ใช้เปลี่ยนความถี่ใน .env ตารางจะถูกอัปเดตตาม
 */
export async function scheduleMyOfficeCheck(cron: string): Promise<void> {
  await getQueue().schedule(
    CHECK_MYOFFICE_QUEUE,
    cron,
    {},
    { tz: "Asia/Bangkok", retryLimit: 0 },
  );

  console.log(`[scout] ตั้งตรวจ MyOffice ตามตาราง "${cron}" (เวลาไทย)`);
}

export async function unscheduleMyOfficeCheck(): Promise<void> {
  await getQueue().unschedule(CHECK_MYOFFICE_QUEUE);
}

/**
 * เขียน Second Brain ตามตาราง — ตาข่ายรองรับการเปลี่ยนทุกทาง
 *
 * ข้อมูลใน vault เปลี่ยนได้จากหลายที่ (แก้ทะเบียนจากหน้าเว็บ · หนังสือเข้า · ปิดกล่อง)
 * แทนที่จะไปแทรกคำสั่งเขียนทุกจุด ตรวจทุกครึ่งชั่วโมงแล้วเขียนเฉพาะไฟล์ที่เนื้อเปลี่ยน
 * รอบที่ไม่มีอะไรเปลี่ยนจึงไม่แตะ Drive เลย (ดู planWrites ใน vault/render.ts)
 */
export async function scheduleVaultSync(): Promise<void> {
  await getQueue().schedule(
    SYNC_VAULT_QUEUE,
    "*/30 * * * *",
    {},
    { tz: "Asia/Bangkok", retryLimit: 0 },
  );
}
