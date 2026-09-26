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
  const { deleted, driveFileIds } = await deleteRecord(id);
  if (!deleted) return { deleted: false, driveFileRemoved: false };
  if (driveFileIds.length === 0) return { deleted: true, driveFileRemoved: false };

  const client = getDriveClient();
  if (!client) {
    return {
      deleted: true,
      driveFileRemoved: false,
      warning: "ลบรายการแล้ว แต่ยังไม่ได้ตั้งค่า Drive จึงลบไฟล์ไม่ได้",
    };
  }

  /**
   * ลบให้ครบทุกใบ และ **ลบใบที่เหลือต่อแม้ใบหนึ่งจะล้ม**
   *
   * หนึ่งรายการมีไฟล์ได้ถึงสามใบ (ภาพหลัก · ภาพเพิ่มเติม · สำเนาภาพเต็มของเก่า)
   * ถ้าหยุดตั้งแต่ใบแรกที่ล้ม ใบที่เหลือจะค้างทั้งที่ลบได้ — และเจ้าของระบบ
   * ลบเองไม่ได้ด้วย เพราะไฟล์เป็นของ service account ไม่ใช่ของบัญชีตัวเอง
   */
  const failed: string[] = [];
  for (const fileId of driveFileIds) {
    await client.trashFile(fileId).catch((error: unknown) => {
      console.error(`[drive] ลบไฟล์ ${fileId} ไม่สำเร็จ:`, error);
      failed.push(fileId);
    });
  }

  if (failed.length === 0) return { deleted: true, driveFileRemoved: true };

  await notifyAlert(
    `⚠️ ลบรายการผลงานแล้ว แต่ลบไฟล์บน Drive ไม่สำเร็จ ${failed.length} จาก ${driveFileIds.length} ใบ\n` +
      failed.join(" · ") +
      "\nไฟล์ยังค้างอยู่ใน Drive",
  ).catch(() => undefined);

  return {
    deleted: true,
    driveFileRemoved: failed.length < driveFileIds.length,
    warning: `ลบรายการแล้ว แต่ลบไฟล์บน Drive ไม่สำเร็จ ${failed.length} ใบ — แจ้งเตือนเข้า Discord แล้ว`,
  };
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
