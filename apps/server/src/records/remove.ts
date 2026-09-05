import { rm } from "node:fs/promises";

import { deleteRecord } from "../db/admin.js";
import { clearRecordStoragePath } from "../db/records.js";
import { notifyAlert } from "../discord/notify.js";
import { getDriveClient } from "../integrations/drive/client.js";

/**
 * ลบผลงานพร้อมไฟล์ภาพบน Drive
 *
 * **ลำดับสำคัญ: ลบแถวในฐานข้อมูลก่อน แล้วค่อยลบไฟล์**
 *
 * ถ้าลบไฟล์ก่อนแล้วลบแถวไม่สำเร็จ จะเหลือรายการที่ชี้ไปยังไฟล์ที่หายไปแล้ว
 * ซึ่งมองจากหน้าเว็บไม่ออกว่าพัง กดดูรูปแล้วเจอ 404 เฉย ๆ
 * กลับกัน ลบแถวสำเร็จแล้วลบไฟล์พลาด จะเหลือแค่ไฟล์กำพร้าใน Drive
 * ซึ่งเห็นได้ ลบทิ้งเองได้ และไม่ทำให้ข้อมูลผิด
 *
 * ต้นฉบับบนดิสก์เซิร์ฟเวอร์ (image_storage_path) **ไม่ลบ** เพราะเป็นไฟล์แนบของ task
 * ที่ครูส่งเข้ามา ยังเป็นหลักฐานว่าเคยมีการส่งอะไรเข้ามาบ้าง
 */
export interface RemoveResult {
  deleted: boolean;
  /** true = มีไฟล์บน Drive และลบสำเร็จ */
  driveFileRemoved: boolean;
  /** ข้อความเตือนเมื่อลบแถวสำเร็จแต่ไฟล์ยังค้าง */
  warning?: string;
}

export async function removeRecordWithFile(id: string): Promise<RemoveResult> {
  const { deleted, driveFileId } = await deleteRecord(id);
  if (!deleted) return { deleted: false, driveFileRemoved: false };
  if (!driveFileId) return { deleted: true, driveFileRemoved: false };

  const client = getDriveClient();
  if (!client) {
    return {
      deleted: true,
      driveFileRemoved: false,
      warning: "ลบรายการแล้ว แต่ยังไม่ได้ตั้งค่า Drive จึงลบไฟล์ไม่ได้",
    };
  }

  try {
    await client.trashFile(driveFileId);
    return { deleted: true, driveFileRemoved: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[drive] ลบไฟล์ไม่สำเร็จ:", error);
    await notifyAlert(
      `⚠️ ลบรายการผลงานแล้ว แต่ลบไฟล์บน Drive ไม่สำเร็จ (${driveFileId}): ${detail}\n` +
        "ไฟล์ยังค้างอยู่ใน Drive ลบด้วยมือได้",
    ).catch(() => undefined);
    return {
      deleted: true,
      driveFileRemoved: false,
      warning: "ลบรายการแล้ว แต่ลบไฟล์บน Drive ไม่สำเร็จ — แจ้งเตือนเข้า Discord แล้ว",
    };
  }
}

/**
 * ทิ้งไฟล์บนดิสก์เมื่อ Drive มีสำเนาแล้ว
 *
 * เก็บสองที่ไม่มีประโยชน์ — หลังอัปสำเร็จ ไม่มีโค้ดไหนอ่านไฟล์บนดิสก์อีกเลย
 * (หน้า dashboard และรายงานดึงจาก drive_view_url ทั้งหมด)
 *
 * ที่ยังต้องเก็บคือ **ใบที่อัปไม่สำเร็จ** เพราะเป็นสำเนาเดียวที่เหลือ
 * จนกว่า upload-drive-backlog.ts จะมาเก็บตก จึงลบเฉพาะตอนอัปสำเร็จเท่านั้น
 *
 * ลบไฟล์ไม่ได้ไม่ถือว่าผิดพลาด — สำเนาบน Drive ปลอดภัยแล้ว ไฟล์ค้างแค่กินที่
 */
export async function discardLocalCopy(
  recordId: string,
  storagePath: string | null,
): Promise<void> {
  if (!storagePath) return;
  try {
    await rm(storagePath, { force: true });
  } catch (error) {
    console.warn("[records] ลบไฟล์ต้นฉบับบนดิสก์ไม่สำเร็จ:", error);
  }
  await clearRecordStoragePath(recordId).catch(() => undefined);
}
