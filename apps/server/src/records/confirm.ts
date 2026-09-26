import {
  confirmDraft,
  findDraftByCode,
  findDuplicates,
  fiscalYear,
  setRecordDriveFile,
  staffDisplayName,
  staffNameParts,
  thaiDate,
} from "../db/records.js";
import type { RecordDraftRow } from "../db/schema.js";
import {
  ensureEvent,
  ensureOrganizers,
  setRecordEvent,
  setRecordOrganizers,
} from "../db/taxonomy.js";
import { notifyAlert } from "../discord/notify.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import { discardLocalCopy } from "./remove.js";
import { guessMimeType, readStoredFile } from "../storage/files.js";
import type { Quad } from "../storage/perspective.js";

/**
 * การบันทึกผลงานลงฐานข้อมูลจริง — เรียกจาก save_certificate_draft ทันทีหลังอ่านใบเสร็จ
 *
 * อยู่เหนือชั้นฐานข้อมูล เพราะประกอบสองอย่างเข้าด้วยกัน: บันทึกลง Postgres แล้วอัป Drive
 * ส่วน db/records.ts เก็บไว้เป็นการเข้าถึงข้อมูลล้วน ๆ ไม่รู้จัก Drive
 *
 * `text` ที่คืนไปเป็นข้อความ **สำหรับครูโดยตรง** ไม่ใช่คำสั่งสำหรับโมเดล
 *
 * กฎทั้งหมด (ช่องบังคับ · ตรวจซ้ำ · กันยืนยันข้ามคน) อยู่ที่นี่ที่เดียว
 */
export type ConfirmOutcome =
  | { status: "saved"; text: string; recordId: string; ownerName: string }
  | { status: "duplicate"; text: string }
  | { status: "incomplete"; text: string }
  | { status: "not_found"; text: string }
  | { status: "already_done"; text: string };

export async function confirmDraftForTeacher(args: {
  code: string;
  sourceRef: string;
  /** รายชื่อหน่วยงานที่แยกไว้แล้ว — ตัวที่ใช้ทำรายงาน */
  organizerNames?: string[];
  eventName?: string | null;
  /** กรอบเกียรติบัตรสี่มุมที่โมเดลอ่านได้ — ส่งต่อไปให้ Drive ตัดขอบก่อนเก็บ */
  corners?: Quad;
}): Promise<ConfirmOutcome> {
  const code = args.code.trim().toUpperCase();

  // ค้นด้วย sourceRef ด้วยเสมอ — รหัสของคนอื่นใช้ไม่ได้แม้จะเดาถูก
  const draft = await findDraftByCode(code, args.sourceRef);
  if (!draft) {
    return { status: "not_found", text: `ไม่พบรายการรหัส ${code} ครับ` };
  }
  if (draft.status === "confirmed") {
    return {
      status: "already_done",
      text: `รายการ ${code} บันทึกไปแล้วครับ ไม่ต้องบันทึกซ้ำ`,
    };
  }
  if (draft.status === "cancelled") {
    return {
      status: "not_found",
      text: `รายการ ${code} ถูกยกเลิกไปแล้วครับ ถ้าต้องการบันทึก รบกวนส่งรูปใหม่`,
    };
  }

  // ช่องบังคับ — บังคับในโค้ด ไม่ใช่แค่เขียนห้ามไว้ใน prompt
  const missing: string[] = [];
  if (!draft.staffId) missing.push("เจ้าของผลงาน (ชื่อบนเกียรติบัตร)");
  if (!draft.kindId) missing.push("ชนิดกิจกรรม");
  if (!draft.title) missing.push("เรื่อง");
  if (!draft.startDate) missing.push("วันเดือนปีที่ได้");
  if (!draft.imageStoragePath) missing.push("ภาพเกียรติบัตร");

  if (
    missing.length > 0 ||
    !draft.staffId ||
    !draft.kindId ||
    !draft.title ||
    !draft.startDate
  ) {
    return {
      status: "incomplete",
      text:
        `ยังบันทึกไม่ได้ครับ ข้อมูลไม่ครบ — ขาด ${missing.join(", ")}\n\n` +
        "รบกวนส่งรูปเกียรติบัตรที่ชัดกว่านี้เข้ามาใหม่ครับ",
    };
  }

  /**
   * ตรวจรายการซ้ำ — เกิดง่ายเพราะครูส่งแทนกันได้ เจ้าตัวอาจส่งเองไปแล้ว
   *
   * ไม่มีทางข้ามการตรวจนี้ ทาง LINE ครูยืนยันสวนกลับไม่ได้ตั้งแต่ตัดคำสั่งพิมพ์ออก
   * เกณฑ์จึงตั้งไว้เข้มมาก (ดู TITLE_SIMILARITY) ใบซ้ำที่หลุดเข้ามาลบทีหลังได้
   */
  {
    const duplicates = await findDuplicates({
      staffId: draft.staffId,
      startDate: draft.startDate,
      title: draft.title,
      imageSha256: draft.imageSha256,
    });

    if (duplicates.length > 0) {
      const owner = (await staffDisplayName(draft.staffId)) ?? "ครูท่านนี้";
      const lines = duplicates.map((row) => {
        const why =
          row.reason === "exact" ? "รูปเดียวกัน" : "วันเดียวกัน เรื่องใกล้เคียง";
        const org = row.organizer ? ` · ${row.organizer}` : "";
        return `• ${row.title}${org}\n  ${thaiDate(row.startDate)} (${why})`;
      });

      return {
        status: "duplicate",
        text:
          `ยังไม่บันทึกครับ เพราะพบรายการของ ${owner} ที่อาจซ้ำกันอยู่แล้ว\n\n` +
          `${lines.join("\n")}\n\n` +
          'ถ้าเป็นคนละงานกัน พิมพ์ "ยืนยันซ้ำ" เพื่อบันทึกเพิ่ม\n' +
          'ถ้าเป็นงานเดียวกัน พิมพ์ "ยกเลิก" ครับ',
      };
    }
  }

  const recordId = await confirmDraft({
    draft,
    staffId: draft.staffId,
    kindId: draft.kindId,
    title: draft.title,
    startDate: draft.startDate,
  });

  // ผูกหน่วยงานกับงานใหญ่ — ทำก่อนอัป Drive เพราะเป็นข้อมูลหลัก ไม่ใช่ของแถม
  if (args.organizerNames && args.organizerNames.length > 0) {
    await setRecordOrganizers(
      recordId,
      await ensureOrganizers(args.organizerNames),
    ).catch((error: unknown) => {
      console.error("[records] ผูกหน่วยงานไม่สำเร็จ:", error);
    });
  }
  if (args.eventName) {
    const eventId = await ensureEvent(args.eventName).catch(() => null);
    if (eventId) await setRecordEvent(recordId, eventId).catch(() => undefined);
  }

  // อัป Drive เป็นงานรอง ทำหลังบันทึกลงฐานเสร็จแล้วเสมอ
  //
  // ครูส่งรูปมาแล้ว งานเขาต้องถูกบันทึก — Drive ล่มหรือยังไม่ได้ตั้งค่า
  // ห้ามทำให้การยืนยันล้มไปด้วย ต้นฉบับยังอยู่บนดิสก์เซิร์ฟเวอร์เสมอ
  // ที่ค้างไว้จะถูกสคริปต์ upload-drive-backlog.ts กวาดตามเก็บทีหลัง
  await uploadToDrive({
    recordId,
    draft,
    staffId: draft.staffId,
    title: draft.title,
    startDate: draft.startDate,
    recordType: draft.recordType,
    eventName: args.eventName ?? null,
    corners: args.corners,
  }).catch(async (error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[drive] อัปไฟล์ล้มเหลว:", error);
    await notifyAlert(
      `⚠️ อัปเกียรติบัตรขึ้น Drive ไม่สำเร็จ (record ${recordId.slice(0, 8)}): ${detail}\n` +
        "ไฟล์ยังอยู่บนเซิร์ฟเวอร์ รัน upload-drive-backlog.ts เพื่อลองใหม่",
    ).catch(() => undefined);
  });

  const ownerName = (await staffDisplayName(draft.staffId)) ?? "";
  const onBehalf =
    draft.submittedByStaffId !== draft.staffId
      ? `\nบันทึกในนามของ ${ownerName} ตามชื่อบนเกียรติบัตรครับ`
      : "";

  return {
    status: "saved",
    recordId,
    ownerName,
    text: `บันทึกเรียบร้อยแล้วครับ (${code})${onBehalf}`,
  };
}

/**
 * อัปภาพขึ้น Drive แล้วจดว่าไปอยู่ที่ไหน
 * เงียบไปเฉย ๆ เมื่อยังไม่ได้ตั้งค่า Drive — ไม่ถือว่าผิดพลาด
 */
async function uploadToDrive(args: {
  recordId: string;
  draft: RecordDraftRow;
  staffId: number;
  title: string;
  startDate: string;
  recordType: string;
  /** ชื่องานที่เพิ่งผูกให้รายการนี้ — ใบรางวัลใช้เป็นชื่อโฟลเดอร์ */
  eventName: string | null;
  corners?: Quad;
}): Promise<void> {
  const { draft } = args;
  if (!draft.imageStoragePath) return;

  const name = await staffNameParts(args.staffId);
  if (!name) return;

  const data = await readStoredFile(draft.imageStoragePath);
  const uploaded = await uploadRecordImage({
    fiscalYear: fiscalYear(args.startDate),
    recordType: args.recordType,
    staffId: args.staffId,
    firstName: name.firstName,
    lastName: name.lastName,
    eventName: args.eventName,
    startDate: args.startDate,
    title: args.title,
    code: draft.code,
    originalFilename: draft.imageFilename,
    mimeType: guessMimeType(draft.imageFilename ?? "cert.jpg"),
    data,
    corners: args.corners,
  });

  if (!uploaded) return; // ยังไม่ได้ตั้งค่า Drive

  await setRecordDriveFile({
    recordId: args.recordId,
    driveFileId: uploaded.fileId,
    driveViewUrl: uploaded.webViewLink,
    imageFilename: uploaded.filename,
    fullDriveFileId: uploaded.fullFileId,
  });

  // Drive มีสำเนาแล้ว ไฟล์บนดิสก์หมดหน้าที่ — ไม่เก็บซ้ำสองที่
  await discardLocalCopy(args.recordId, draft.imageStoragePath);
}
