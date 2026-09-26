import { recordForUpload } from "../db/admin.js";
import { recordsOfEvent } from "../db/taxonomy.js";
import { notifyAlert } from "../discord/notify.js";
import { moveRecordImagesToFolder } from "../integrations/drive/folders.js";

/**
 * ทำให้ไฟล์บน Drive อยู่โฟลเดอร์ที่ตรงกับสภาพปัจจุบันของรายการ
 *
 * **ไม่ต้องบอกว่าเปลี่ยนอะไรไป** — อ่านสถานะปัจจุบันแล้วย้ายถ้ายังไม่อยู่ที่ควรอยู่
 * เรียกซ้ำกี่ครั้งก็ไม่เสียหาย เพราะไฟล์ที่อยู่ถูกที่แล้วจะไม่ถูกแตะ (moveFile
 * เช็ค parent ก่อน) กฎที่คนเขียนโค้ดต้องจำจึงเหลือข้อเดียว:
 * **แก้รายการเสร็จแล้วเรียกตัวนี้** ไม่ต้องคิดว่าการแก้นั้นกระทบโฟลเดอร์ไหม
 *
 * แบบเดิมรับ previousType มา ซึ่งแปลว่าทุกจุดที่แก้ข้อมูลต้องรู้เองว่าต้องย้ายไหม
 * — ลืมไปแล้วจริงหลายที่: แก้ชื่องาน · ผสานงาน · แก้ชื่อรายการ · แก้วันที่ข้ามปีงบ
 *
 * ล้มเหลวต้องไม่ทำให้การแก้ข้อมูลล้มตาม ข้อมูลในฐานถูกแก้ไปแล้ว และลิงก์ยังเปิดได้
 * เสมอเพราะอ้างด้วย file id ไม่ใช่ path — ผิดแค่ว่าอยู่ผิดโฟลเดอร์เวลาเปิด Drive ดู
 */
export async function syncRecordFolder(recordId: string): Promise<void> {
  try {
    const record = await recordForUpload(recordId);
    if (!record) return;

    const fileIds = [
      record.driveFileId,
      record.extraDriveFileId,
      record.fullDriveFileId,
    ];
    if (!fileIds.some(Boolean)) return;

    const moved = await moveRecordImagesToFolder({
      fiscalYear: record.fiscalYear,
      recordType: record.recordType,
      staffId: record.staffId,
      firstName: record.firstName,
      lastName: record.lastName,
      title: record.title,
      eventName: record.eventName,
      fileIds,
    });

    if (moved > 0) {
      console.log(`[drive] ย้ายไฟล์ ${moved} ไฟล์ของรายการ ${recordId.slice(0, 8)} ตามที่แก้`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[drive] จัดโฟลเดอร์ตามที่แก้ไม่สำเร็จ:", error);
    await notifyAlert(
      `⚠️ แก้รายการ ${recordId.slice(0, 8)} แล้วแต่ย้ายไฟล์บน Drive ไม่สำเร็จ: ${detail}\n` +
        "ลิงก์ยังเปิดได้ตามปกติ แต่ไฟล์อยู่ผิดโฟลเดอร์",
    ).catch(() => undefined);
  }
}

/**
 * จัดโฟลเดอร์ให้ทุกใบที่อยู่ใต้งานหนึ่ง
 *
 * ใช้ตอนเปลี่ยนชื่องานหรือผสานสองงานเข้าด้วยกัน — หมวดรางวัลใช้ชื่องานเป็นชื่อ
 * โฟลเดอร์ การเปลี่ยนชื่องานครั้งเดียวจึงกระทบไฟล์ของทุกคนในงานนั้นพร้อมกัน
 *
 * ทำทีละใบและไม่หยุดเมื่อใบหนึ่งล้ม — ใบที่เหลือย้ายได้ก็ควรได้ย้าย
 */
export async function syncEventFolder(eventId: number): Promise<void> {
  for (const recordId of await recordsOfEvent(eventId)) {
    await syncRecordFolder(recordId);
  }
}
