import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "./client.js";
import { scoreName } from "./staff.js";
import {
  recordDrafts,
  events,
  recordKinds,
  staff,
  teacherRecords,
  type RecordDraftRow,
  type RecordKindRow,
} from "./schema.js";

/**
 * ปีงบประมาณไทยเริ่ม ๑ ตุลาคม
 * ตุลาคม ๒๕๖๘ จึงอยู่ในปีงบประมาณ ๒๕๖๙
 */
export function fiscalYear(isoDate: string): number {
  const [year, month] = isoDate.split("-").map(Number);
  const buddhist = (year ?? 0) + 543;
  return (month ?? 1) >= 10 ? buddhist + 1 : buddhist;
}

/**
 * รหัสร่าง ๔ ตัว — ตัด 0/O/1/I ออกเพราะครูต้องพิมพ์ตามที่เห็นบนมือถือ
 * สับสนตัวเดียวก็ยืนยันร่างผิดใบ
 */
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function randomCode(): string {
  let code = "";
  for (let i = 0; i < 4; i += 1) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

export async function listRecordKinds(): Promise<RecordKindRow[]> {
  return db
    .select()
    .from(recordKinds)
    .orderBy(recordKinds.recordType, recordKinds.sort);
}

/** หา kind_id จากชื่อชนิด — คืน undefined ถ้าไม่รู้จัก ผู้เรียกเป็นคนบอกรายการที่ถูกให้โมเดล */
/**
 * หาชนิดกิจกรรมจากชื่อที่โมเดลส่งมา — ต้องทนต่อการที่เจ้าของระบบเปลี่ยนชื่อเอง
 *
 * เจ้าของระบบยุบชนิดและตั้งชื่อรวมได้จากหน้า dashboard เช่นยุบ "ผ่านการอบรม"
 * กับ "ทดสอบ" เป็น "ผ่านการอบรม ทดสอบ" พอเทียบแบบตรงตัวเป๊ะอย่างเดียว
 * ชื่อเดิมที่โมเดลรู้จักจะหาไม่เจอทั้งหมด แล้วบันทึกเกียรติบัตรไม่ได้เลยทั้งระบบ
 * (เกิดขึ้นจริงมาแล้ว ครูได้ข้อความว่า "ระบบขัดข้อง" ทั้งที่อ่านใบถูกทุกช่อง)
 *
 * ลำดับการเทียบ: ตรงตัว → เป็นคำหนึ่งในชื่อที่ยุบรวมกัน → ใกล้เคียงพอ
 */
export async function findRecordKind(
  recordType: string,
  name: string,
): Promise<RecordKindRow | undefined> {
  const wanted = name.trim().replace(/\s+/g, " ");
  if (!wanted) return undefined;

  const rows = await db
    .select()
    .from(recordKinds)
    .where(eq(recordKinds.recordType, recordType));

  const norm = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();
  const target = norm(wanted);

  const exact = rows.find((row) => norm(row.name) === target);
  if (exact) return exact;

  // ชื่อที่ยุบรวมกันคั่นด้วยเว้นวรรคหรือ / เช่น "ผ่านการอบรม ทดสอบ"
  const contains = rows.find((row) =>
    norm(row.name)
      .split(/[\s/·,]+/)
      .some((part) => part === target),
  );
  if (contains) return contains;

  // ชื่อที่ยุบรวมกันอาจมีวลีหลายคำ เช่น "ได้รับรางวัล/การยกย่องเชิดชูเกียรติ"
  const inside = rows.find((row) => norm(row.name).includes(target));
  if (inside) return inside;

  /**
   * เทียบความใกล้เคียงกับ "แต่ละท่อน" ของชื่อด้วย ไม่ใช่ทั้งก้อน
   * ชื่อที่ยุบรวมกันยาวกว่าคำที่โมเดลส่งมามาก เทียบทั้งก้อนแล้วคะแนนตกเสมอ
   * ทั้งที่พิมพ์เพี้ยนแค่ตัวเดียว ("ผ่านการอบรบ" ควรเจอ "ผ่านการอบรม ทดสอบ")
   */
  const near = rows
    .map((row) => {
      const whole = norm(row.name);
      const parts = whole.split(/[/·,]+/).flatMap((p) => [p.trim(), ...p.trim().split(/\s+/)]);
      const score = Math.max(
        scoreName(target, whole),
        ...parts.filter(Boolean).map((part) => scoreName(target, part)),
      );
      return { row, score };
    })
    .sort((a, b) => b.score - a.score)[0];
  return near && near.score >= 0.82 ? near.row : undefined;
}

export interface SaveDraftArgs {
  code?: string;
  submittedByStaffId: number;
  taskId: string;
  sourceRef: string;
  staffId: number | null;
  nameOnCertificate: string | null;
  recordType: string;
  kindId: number | null;
  title: string | null;
  organizer: string | null;
  venue: string | null;
  dateText: string | null;
  startDate: string | null;
  endDate: string | null;
  hours: number | null;
  isCertificate: boolean;
  missingFields: string[];
  imageFilename: string | null;
  imageStoragePath: string | null;
  imageSha256: string | null;
}

/** สร้างร่างใหม่ หรือทับร่างเดิมถ้าส่ง code มา */
export async function saveDraft(args: SaveDraftArgs): Promise<RecordDraftRow> {
  const values = {
    submittedByStaffId: args.submittedByStaffId,
    taskId: args.taskId,
    sourceRef: args.sourceRef,
    staffId: args.staffId,
    nameOnCertificate: args.nameOnCertificate,
    recordType: args.recordType,
    kindId: args.kindId,
    title: args.title,
    organizer: args.organizer,
    venue: args.venue,
    dateText: args.dateText,
    startDate: args.startDate,
    endDate: args.endDate,
    hours: args.hours,
    isCertificate: args.isCertificate,
    missingFields: args.missingFields,
    updatedAt: new Date(),
  };

  const imageFields = {
    imageFilename: args.imageFilename,
    imageStoragePath: args.imageStoragePath,
    imageSha256: args.imageSha256,
  };

  if (args.code) {
    /**
     * ตอนแก้ร่างเดิม ห้ามเขียนทับช่องภาพด้วยค่าว่าง
     *
     * เทิร์นที่ครูตอบ "แก้เรื่องเป็น…" หรือ "ยืนยัน" เป็น task ใหม่ที่ไม่มีไฟล์แนบ
     * ถ้าปล่อยให้ทับ ลิงก์ภาพจะหายทันทีแล้วยืนยันไม่ได้อีกเลย
     * — ซึ่งเป็นปัญหาเดียวกับที่ตารางร่างนี้ถูกสร้างมาเพื่อแก้ตั้งแต่ต้น
     */
    const [updated] = await db
      .update(recordDrafts)
      .set(args.imageStoragePath ? { ...values, ...imageFields } : values)
      .where(
        and(
          eq(recordDrafts.code, args.code),
          eq(recordDrafts.sourceRef, args.sourceRef),
          eq(recordDrafts.status, "pending"),
        ),
      )
      .returning();
    if (updated) return updated;
    // ไม่เจอร่างเดิม (หมดอายุ/ยืนยันไปแล้ว/รหัสผิด) — สร้างใหม่ให้แทนการล้มทั้งงาน
  }

  // ชนกันได้ยากมาก แต่ถ้าชนให้ลองใหม่ ดีกว่าโยน error ใส่หน้าครู
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const [row] = await db
        .insert(recordDrafts)
        .values({ ...values, ...imageFields, code: randomCode() })
        .returning();
      if (row) return row;
    } catch (error) {
      if (attempt === 4) throw error;
    }
  }
  throw new Error("สร้างร่างไม่สำเร็จ");
}

export async function findDraftByCode(
  code: string,
  sourceRef: string,
): Promise<RecordDraftRow | undefined> {
  const [row] = await db
    .select()
    .from(recordDrafts)
    .where(
      and(
        eq(recordDrafts.code, code.trim().toUpperCase()),
        // กันการยืนยันร่างข้ามคน — รหัสของคนอื่นใช้ไม่ได้แม้จะเดาถูก
        eq(recordDrafts.sourceRef, sourceRef),
      ),
    )
    .limit(1);
  return row;
}

export interface DuplicateMatch {
  id: string;
  title: string;
  startDate: string;
  organizer: string | null;
  createdAt: Date;
  /** exact = ไฟล์เดียวกันเป๊ะ | similar = คนเดียวกัน วันเดียวกัน เรื่องใกล้เคียง */
  reason: "exact" | "similar";
}

/**
 * ชื่อเรื่องเหมือนกันเกินระดับนี้ถือว่าน่าจะเป็นใบเดียวกัน
 *
 * ตั้งไว้สูงมากโดยตั้งใจ เพราะทาง LINE ครูไม่มีทางยืนยันสวนกลับได้เลย
 * บล็อกผิดหนึ่งครั้ง = เกียรติบัตรใบนั้นหายถาวรโดยที่ครูไม่รู้ว่าต้องทำอะไรต่อ
 * ส่วนใบซ้ำที่หลุดเข้ามาเห็นได้ในหน้า dashboard แล้วลบทีหลังได้
 *
 * เคสจริงที่ทำให้ต้องขยับ: การแข่งขันรายการเดียวกัน วันเดียวกัน ครูคนเดียวกัน
 * แต่คนละระดับ (ขนาดโรงเรียน · สหวิทยาเขต · เขตพื้นที่การศึกษา) เป็นคนละใบ
 * คนละรางวัล ที่ 0.85 ถูกมองเป็นใบเดียวกันแล้วหายไปสองใบจากหกใบ
 */
const TITLE_SIMILARITY = 0.95;

/**
 * รายการที่บันทึกไว้แล้วจากไฟล์รูปเดียวกันเป๊ะ
 *
 * ใช้ตัดสินใจ **ก่อน** ส่งรูปให้โมเดลอ่าน — ครูส่งไฟล์เดิมซ้ำเป็นเรื่องปกติ
 * (ส่งแล้วไม่แน่ใจว่าเข้าไหม เลยส่งอีกที) การอ่านซ้ำได้ผลเหมือนเดิมทุกครั้ง
 * แต่เสียเงินเต็มราคา เทียบแฮชก่อนจึงตอบได้ทันทีโดยไม่เสียอะไรเลย
 *
 * เทียบกับ **รายการที่บันทึกแล้ว** เท่านั้น ไม่เทียบกับร่างที่ค้าง —
 * ถ้าครั้งก่อนอ่านไม่สำเร็จ ครูส่งใหม่ต้องได้อ่านจริง ไม่ใช่โดนตอบว่าซ้ำ
 */
export async function findSavedRecordByImage(
  sha256: string,
): Promise<{ title: string; startDate: string; dateText: string | null } | undefined> {
  const [row] = await db
    .select({
      title: teacherRecords.title,
      startDate: teacherRecords.startDate,
      dateText: teacherRecords.dateText,
    })
    .from(teacherRecords)
    .where(eq(teacherRecords.imageSha256, sha256))
    .limit(1);
  return row;
}

/**
 * หารายการที่น่าจะซ้ำ ก่อนบันทึกจริง
 *
 * ตรวจสองชั้น เพราะครูส่งแทนกันได้ เคสที่จะเกิดจริงคือครูเจ้าตัวส่งเอง
 * แล้วเพื่อนที่หวังดีส่งใบเดียวกันมาซ้ำอีกรอบ
 *
 * ๑. ไฟล์เดียวกันเป๊ะ (sha256 ตรง) = ซ้ำแน่นอน
 * ๒. คนเดียวกัน + วันเริ่มเดียวกัน + ชื่อเรื่องใกล้เคียง = น่าจะซ้ำ
 *
 * ไม่ปฏิเสธให้เอง — คืนรายการเดิมไปให้คนตัดสิน เพราะอบรมชุดเดิมหลายรุ่นมีจริง
 */
export async function findDuplicates(args: {
  staffId: number;
  startDate: string;
  title: string;
  imageSha256: string | null;
}): Promise<DuplicateMatch[]> {
  const found = new Map<string, DuplicateMatch>();

  if (args.imageSha256) {
    const sameFile = await db
      .select({
        id: teacherRecords.id,
        title: teacherRecords.title,
        startDate: teacherRecords.startDate,
        organizer: teacherRecords.organizer,
        createdAt: teacherRecords.createdAt,
      })
      .from(teacherRecords)
      .where(eq(teacherRecords.imageSha256, args.imageSha256))
      .limit(5);

    for (const row of sameFile) {
      found.set(row.id, { ...row, reason: "exact" });
    }
  }

  const sameDay = await db
    .select({
      id: teacherRecords.id,
      title: teacherRecords.title,
      startDate: teacherRecords.startDate,
      organizer: teacherRecords.organizer,
      createdAt: teacherRecords.createdAt,
    })
    .from(teacherRecords)
    .where(
      and(
        eq(teacherRecords.staffId, args.staffId),
        eq(teacherRecords.startDate, args.startDate),
      ),
    )
    .limit(20);

  for (const row of sameDay) {
    if (found.has(row.id)) continue;
    if (scoreName(args.title, row.title) >= TITLE_SIMILARITY) {
      found.set(row.id, { ...row, reason: "similar" });
    }
  }

  return [...found.values()];
}

/** วันที่ไทยอ่านง่าย สำหรับแสดงรายการซ้ำให้ครูดู */
const THAI_MONTHS = [
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
];

export function thaiDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return `${day} ${THAI_MONTHS[(month ?? 1) - 1] ?? ""} ${(year ?? 0) + 543}`;
}

/** บันทึกร่างเป็นผลงานจริง — ผู้เรียกต้องเช็คช่องบังคับกับรายการซ้ำมาก่อนแล้ว */
export async function confirmDraft(args: {
  draft: RecordDraftRow;
  staffId: number;
  kindId: number;
  title: string;
  startDate: string;
}): Promise<string> {
  const [record] = await db
    .insert(teacherRecords)
    .values({
      staffId: args.staffId,
      submittedByStaffId: args.draft.submittedByStaffId,
      nameOnCertificate: args.draft.nameOnCertificate,
      kindId: args.kindId,
      title: args.title,
      organizer: args.draft.organizer,
      venue: args.draft.venue,
      startDate: args.startDate,
      endDate: args.draft.endDate,
      dateText: args.draft.dateText,
      hours: args.draft.hours,
      fiscalYear: fiscalYear(args.startDate),
      isCertificate: args.draft.isCertificate,
      imageFilename: args.draft.imageFilename,
      imageStoragePath: args.draft.imageStoragePath,
      imageSha256: args.draft.imageSha256,
      sourceTaskId: args.draft.taskId,
    })
    .returning({ id: teacherRecords.id });

  if (!record) throw new Error("บันทึกผลงานไม่สำเร็จ");

  await db
    .update(recordDrafts)
    .set({
      status: "confirmed",
      confirmedRecordId: record.id,
      updatedAt: new Date(),
    })
    .where(eq(recordDrafts.id, args.draft.id));

  return record.id;
}

/** บันทึกว่าไฟล์ไปอยู่ที่ไหนบน Drive — เรียกหลังอัปสำเร็จ */
/** ล้างที่อยู่ไฟล์บนดิสก์หลังลบไฟล์ทิ้งแล้ว — คอลัมน์ต้องไม่ชี้ไปไฟล์ที่ไม่มีอยู่ */
export async function clearRecordStoragePath(recordId: string): Promise<void> {
  await db
    .update(teacherRecords)
    .set({ imageStoragePath: null, updatedAt: new Date() })
    .where(eq(teacherRecords.id, recordId));
}

export async function setRecordDriveFile(args: {
  recordId: string;
  driveFileId: string;
  driveViewUrl: string;
  imageFilename: string;
  /** true = ช่องภาพเสริม (ปุ่มที่สอง) ไม่ใช่ภาพหลัก */
  extra?: boolean;
  /** id ของสำเนาภาพเต็มที่เก็บคู่กัน — จดไว้เพื่อให้ลบตามไปได้ */
  fullDriveFileId?: string;
}): Promise<void> {
  const values = args.extra
    ? {
        extraDriveFileId: args.driveFileId,
        extraDriveViewUrl: args.driveViewUrl,
        extraImageFilename: args.imageFilename,
        updatedAt: new Date(),
      }
    : {
        driveFileId: args.driveFileId,
        driveViewUrl: args.driveViewUrl,
        imageFilename: args.imageFilename,
        // ไม่ส่งมา = ไม่แตะของเดิม (เปลี่ยนภาพหลักโดยไม่ได้ตัดกรอบใหม่)
        ...(args.fullDriveFileId ? { fullDriveFileId: args.fullDriveFileId } : {}),
        updatedAt: new Date(),
      };

  await db
    .update(teacherRecords)
    .set(values)
    .where(eq(teacherRecords.id, args.recordId));
}

export interface PendingDriveUpload {
  id: string;
  recordType: string;
  staffId: number;
  firstName: string;
  lastName: string;
  title: string;
  /** ชื่องานที่สังกัด — ใบรางวัลใช้เป็นชื่อโฟลเดอร์ */
  eventName: string | null;
  startDate: string;
  fiscalYear: number;
  imageFilename: string | null;
  imageStoragePath: string | null;
}

/**
 * ผลงานที่ยังไม่มีไฟล์บน Drive
 *
 * เกิดได้จากสองทาง: ตอนยืนยันยังไม่ได้ตั้งค่า Drive หรืออัปแล้วพลาด
 * ทั้งสองกรณีไม่ถือว่าผิดพลาดร้ายแรง เพราะต้นฉบับยังอยู่บนดิสก์ของเซิร์ฟเวอร์เสมอ
 */
export async function listRecordsPendingDriveUpload(
  limit = 100,
): Promise<PendingDriveUpload[]> {
  return db
    .select({
      id: teacherRecords.id,
      recordType: recordKinds.recordType,
      staffId: teacherRecords.staffId,
      firstName: staff.firstName,
      lastName: staff.lastName,
      title: teacherRecords.title,
      eventName: events.name,
      startDate: teacherRecords.startDate,
      fiscalYear: teacherRecords.fiscalYear,
      imageFilename: teacherRecords.imageFilename,
      imageStoragePath: teacherRecords.imageStoragePath,
    })
    .from(teacherRecords)
    .innerJoin(staff, eq(staff.id, teacherRecords.staffId))
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    // งานเป็นของไม่บังคับ ต้อง left join ไม่งั้นใบที่ไม่มีงานหายไปทั้งใบ
    .leftJoin(events, eq(events.id, teacherRecords.eventId))
    .where(isNull(teacherRecords.driveFileId))
    .orderBy(teacherRecords.createdAt)
    .limit(limit);
}

/** ชื่อ-สกุลแยกส่วน สำหรับตั้งชื่อโฟลเดอร์และไฟล์บน Drive */
export async function staffNameParts(
  staffId: number,
): Promise<{ firstName: string; lastName: string } | undefined> {
  const [row] = await db
    .select({ firstName: staff.firstName, lastName: staff.lastName })
    .from(staff)
    .where(eq(staff.id, staffId))
    .limit(1);
  return row;
}

/** ชื่อครูสำหรับแสดงผล */
export async function staffDisplayName(
  staffId: number,
): Promise<string | undefined> {
  const [row] = await db
    .select({
      prefix: staff.prefix,
      firstName: staff.firstName,
      lastName: staff.lastName,
    })
    .from(staff)
    .where(eq(staff.id, staffId))
    .limit(1);
  return row
    ? `${row.prefix ?? ""}${row.firstName} ${row.lastName}`.trim()
    : undefined;
}
