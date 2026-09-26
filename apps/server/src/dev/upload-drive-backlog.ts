/**
 * อัปภาพเกียรติบัตรที่ยังไม่ได้ขึ้น Drive ย้อนหลัง
 *
 * ผลงานถูกบันทึกลง Postgres ก่อนเสมอ ส่วนการอัป Drive เป็นงานรองที่พลาดได้
 * (เน็ตล่ม โควตาเต็ม หรือตอนยืนยันยังไม่ได้ตั้งค่า Drive) สคริปต์นี้กวาดตามเก็บ
 *
 * รันซ้ำได้ปลอดภัย — หยิบเฉพาะแถวที่ drive_file_id ยังว่าง
 *
 *   pnpm --filter @coven/server exec tsx src/dev/upload-drive-backlog.ts
 *   pnpm --filter @coven/server exec tsx src/dev/upload-drive-backlog.ts --dry-run
 */
import { config } from "../config.js";
import { closeDb } from "../db/client.js";
import {
  listRecordsPendingDriveUpload,
  setRecordDriveFile,
} from "../db/records.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import { guessMimeType, readStoredFile } from "../storage/files.js";

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");

  const pending = await listRecordsPendingDriveUpload();
  console.log(`ผลงานที่ยังไม่มีไฟล์บน Drive: ${pending.length} รายการ`);

  if (pending.length === 0) return;

  if (!config.googleDrive.enabled) {
    console.error(
      "\nยังไม่ได้ตั้งค่า Google Drive ใน .env — อัปไม่ได้\n" +
        "ผลงานยังอยู่ครบในฐานข้อมูล และภาพต้นฉบับยังอยู่บนเซิร์ฟเวอร์",
    );
    process.exitCode = 1;
    return;
  }

  if (dryRun) {
    for (const row of pending) {
      console.log(
        `  • ${row.firstName} ${row.lastName} · ${row.title.slice(0, 40)} · ${row.startDate}` +
          (row.imageStoragePath ? "" : "  ⚠️ ไม่มีไฟล์ภาพ ข้ามได้เลย"),
      );
    }
    console.log("\n(--dry-run: ยังไม่ได้อัปอะไรขึ้นไป)");
    return;
  }

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of pending) {
    const label = `${row.firstName} ${row.lastName} · ${row.title.slice(0, 40)}`;

    // ผลงานที่ครูกรอกเองโดยไม่มีรูป (เช่นบันทึกย้อนหลังจากที่อื่น) ไม่มีอะไรให้อัป
    if (!row.imageStoragePath) {
      console.log(`⏭  ${label} — ไม่มีไฟล์ภาพ`);
      skipped += 1;
      continue;
    }

    try {
      const data = await readStoredFile(row.imageStoragePath);
      const result = await uploadRecordImage({
        fiscalYear: row.fiscalYear,
        recordType: row.recordType,
        staffId: row.staffId,
        firstName: row.firstName,
        lastName: row.lastName,
        eventName: row.eventName ?? null,
        startDate: row.startDate,
        title: row.title,
        // ไม่มีรหัสร่างแล้วเพราะยืนยันไปนานแล้ว ใช้ต้นของ record id แทนให้ชื่อไฟล์ไม่ซ้ำ
        code: row.id.slice(0, 4).toUpperCase(),
        originalFilename: row.imageFilename,
        mimeType: guessMimeType(row.imageFilename ?? "cert.jpg"),
        data,
      });

      if (!result) {
        console.log(`⏭  ${label} — Drive ปิดอยู่`);
        skipped += 1;
        continue;
      }

      await setRecordDriveFile({
        recordId: row.id,
        driveFileId: result.fileId,
        driveViewUrl: result.webViewLink,
        imageFilename: result.filename,
      });
      console.log(`✅ ${label}`);
      uploaded += 1;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`❌ ${label} — ${detail}`);
      failed += 1;
    }
  }

  console.log(
    `\nอัปสำเร็จ ${uploaded} · ข้าม ${skipped} · ล้มเหลว ${failed}` +
      (failed > 0 ? "\nที่ล้มเหลวยังค้างอยู่ รันซ้ำได้" : ""),
  );
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
