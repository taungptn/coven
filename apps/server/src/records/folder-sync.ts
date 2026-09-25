import { recordForUpload } from "../db/admin.js";
import { notifyAlert } from "../discord/notify.js";
import { moveRecordImagesToFolder } from "../integrations/drive/folders.js";

/**
 * ย้ายไฟล์บน Drive ให้ตรงกับหมวดปัจจุบันของรายการ
 *
 * เรียกหลังแก้หมวดสำเร็จแล้วเท่านั้น และ **ห้ามทำให้การแก้หมวดล้มตาม** —
 * ข้อมูลในฐานถูกแก้ไปแล้ว ถ้าโยน error กลับไป คนแก้จะเข้าใจว่าไม่สำเร็จ
 * แล้วกดซ้ำ ทั้งที่ของจริงเปลี่ยนไปแล้ว ส่วนไฟล์ที่ย้ายไม่ได้ยังเปิดได้ตามปกติ
 * เพราะลิงก์อ้างด้วย id ไม่ใช่ path — ผิดแค่ว่าอยู่ผิดโฟลเดอร์เวลาเปิด Drive ดู
 *
 * ใช้ร่วมกันทั้งฝั่งผู้ดูแลและฝั่งครู หมวดเปลี่ยนทางไหนไฟล์ก็ต้องตามไปทางนั้น
 */
export async function syncRecordFolder(args: {
  recordId: string;
  /** หมวดก่อนแก้ — เท่ากับของใหม่เมื่อไหร่ ไม่ต้องย้าย */
  previousType: string;
}): Promise<void> {
  try {
    const record = await recordForUpload(args.recordId);
    if (!record) return;
    if (record.recordType === args.previousType) return;
    if (!record.driveFileId && !record.extraDriveFileId) return;

    const moved = await moveRecordImagesToFolder({
      fiscalYear: record.fiscalYear,
      recordType: record.recordType,
      staffId: record.staffId,
      firstName: record.firstName,
      lastName: record.lastName,
      fileIds: [record.driveFileId, record.extraDriveFileId],
    });

    if (moved > 0) {
      console.log(
        `[drive] ย้ายไฟล์ ${moved} ไฟล์ตามหมวดใหม่ (${args.previousType} → ${record.recordType})`,
      );
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[drive] ย้ายไฟล์ตามหมวดใหม่ไม่สำเร็จ:", error);
    await notifyAlert(
      `⚠️ แก้หมวดของรายการ ${args.recordId.slice(0, 8)} แล้วแต่ย้ายไฟล์บน Drive ไม่สำเร็จ: ${detail}\n` +
        "ลิงก์ยังเปิดได้ตามปกติ แต่ไฟล์ยังอยู่โฟลเดอร์หมวดเดิม",
    ).catch(() => undefined);
  }
}
