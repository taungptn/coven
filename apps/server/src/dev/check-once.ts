/** สั่งตรวจ MyOffice หนึ่งรอบทันที ไม่ต้องรอ cron */
import { closeDb } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { checkMyOffice } from "../integrations/myoffice/monitor.js";

async function main(): Promise<void> {
  await runMigrations();
  const results = await checkMyOffice();
  console.log("\n=== ผลการตรวจ ===");
  for (const r of results) {
    console.log(
      r.seeded
        ? `  ${r.label}: บันทึกครั้งแรก ${r.found} ฉบับ (ไม่แจ้งเตือน)`
        : `  ${r.label}: พบ ${r.found} ฉบับ · ใหม่ ${r.isNew} ฉบับ`,
    );
  }
}

main()
  .then(() => closeDb())
  .catch(async (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    await closeDb();
    process.exit(1);
  });
