import type { Attachment } from "discord.js";

import { addTaskEvent, addTaskFile } from "../db/repo.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";

/** ไฟล์แนบใหญ่กว่านี้ไม่ดาวน์โหลด */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/**
 * ดึงไฟล์แนบจาก Discord มาเก็บไว้กับงาน
 *
 * แยกออกมาจาก handlers.ts เพราะมีสองทางที่สร้างงานพร้อมไฟล์: ข้อความธรรมดา
 * และคำสั่ง `/แยก <ชื่อเอเจ้นท์> <งาน>` ที่แนบไฟล์มากับคำสั่งเลย
 *
 * ไฟล์ใบเดียวโหลดไม่ได้ไม่ควรทำให้ทั้งงานล้ม — จดไว้บนไทม์ไลน์ของงานแล้วไปต่อ
 * เอเจ้นท์จะเห็นเองว่าไฟล์ที่คาดว่าจะมีไม่ได้มา ดีกว่างานหายไปทั้งใบ
 */
export async function storeAttachments(
  taskId: string,
  attachments: readonly Attachment[],
): Promise<number> {
  let saved = 0;

  for (const attachment of attachments) {
    try {
      if (attachment.size > MAX_ATTACHMENT_BYTES) {
        await addTaskEvent(
          taskId,
          "queued",
          `ข้ามไฟล์ ${attachment.name} เพราะใหญ่เกิน 20MB`,
        );
        continue;
      }

      const response = await fetch(attachment.url);
      if (!response.ok) {
        throw new Error(`ดาวน์โหลดไม่สำเร็จ (HTTP ${response.status})`);
      }

      const data = Buffer.from(await response.arrayBuffer());
      const stored = await storeTaskFile(taskId, attachment.name, data);

      await addTaskFile({
        taskId,
        filename: stored.filename,
        storagePath: stored.storagePath,
        mimeType: guessMimeType(stored.filename, attachment.contentType ?? undefined),
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
      });
      saved += 1;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await addTaskEvent(
        taskId,
        "queued",
        `เก็บไฟล์ ${attachment.name} ไม่สำเร็จ: ${detail}`,
      );
    }
  }

  return saved;
}
