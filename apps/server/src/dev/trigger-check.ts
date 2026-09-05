/** สั่งให้ worker ที่รันอยู่ตรวจ MyOffice ทันที ไม่ต้องรอ cron */
import { CHECK_MYOFFICE_QUEUE, startQueue, stopQueue } from "../queue/index.js";

async function main(): Promise<void> {
  const boss = await startQueue();
  const id = await boss.send(CHECK_MYOFFICE_QUEUE, {}, { retryLimit: 0 });
  console.log(`ส่งคำสั่งตรวจแล้ว (job ${id})`);
  await stopQueue();
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
