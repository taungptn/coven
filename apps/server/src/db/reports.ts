import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "./client.js";
import {
  events,
  organizers,
  recordKinds,
  recordOrganizers,
  staff,
  subjectGroups,
  teacherRecords,
} from "./schema.js";

/**
 * ข้อมูลดิบสำหรับรายงาน .docx — อ่านอย่างเดียว ไม่แตะ Drive ไม่วาดเอกสาร
 *
 * แยกจาก db/admin.ts เพราะเงื่อนไขคนละชุดกันจริง ๆ: หน้า dashboard กรองเพื่อ
 * **ดูทีละหน้า** ส่วนรายงานดึง **ทั้งช่วง** มาเรียงเป็นลำดับชั้นแล้วไม่แบ่งหน้าเลย
 * การยัดสองอย่างนี้เข้าฟังก์ชันเดียวทำให้ทั้งคู่อ่านยากโดยไม่ได้อะไรกลับมา
 */

/** ครึ่งปีงบประมาณ — ต.ค.–มี.ค. คือครึ่งแรก · เม.ย.–ก.ย. คือครึ่งหลัง */
export type ReportHalf = "all" | "h1" | "h2";

/**
 * หมวดที่ผู้ใช้เลือกได้มีสองอย่าง ไม่ใช่สามตาม RECORD_TYPES
 *
 * **หมวด "อื่นๆ (ไปราชการ)" ถูกรวมเข้าการพัฒนาตนเองเงียบ ๆ ตามที่เจ้าของระบบสั่ง**
 * คนอ่านรายงานไม่ต้องรู้ว่าข้างในมีสองหมวด และครูก็ไม่ต้องเลือกให้สับสน
 */
export type ReportSection = "development" | "honor";

export const SECTION_TYPES: Record<ReportSection, string[]> = {
  development: ["development", "other"],
  honor: ["honor"],
};

export const SECTION_LABEL: Record<ReportSection, string> = {
  development: "การพัฒนาตนเองและวิชาชีพ",
  honor: "รางวัล และการได้รับการยกย่องเชิดชูเกียรติ",
};

export interface ReportScope {
  kind: "school" | "subjectGroup" | "staff";
  /** id ของกลุ่มสาระหรือของครู — ทั้งโรงเรียนไม่ต้องใส่ */
  id?: number;
}

export interface ReportQuery {
  fiscalYear: number;
  half: ReportHalf;
  scope: ReportScope;
  sections: ReportSection[];
}

export interface ReportRecord {
  id: string;
  section: ReportSection;
  staffId: number;
  ownerName: string;
  subjectGroupId: number | null;
  subjectGroupName: string;
  startDate: string;
  dateText: string | null;
  title: string;
  eventName: string | null;
  organizer: string | null;
  venue: string | null;
  driveFileId: string | null;
  extraDriveFileId: string | null;
}

/**
 * ขอบเขตวันที่ของครึ่งปีงบ
 *
 * ปีงบประมาณ ๒๕๖๙ เริ่ม ๑ ต.ค. ๒๕๖๘ จบ ๓๐ ก.ย. ๒๕๖๙ — ครึ่งแรกจึงคร่อมปี ค.ศ.
 * ซึ่งเป็นจุดที่เขียนผิดง่ายที่สุดในทั้งไฟล์ (ลบ ๕๔๓ แล้วลืมลบอีกหนึ่งปี)
 */
export function halfRange(fiscalYear: number, half: ReportHalf): { from: string; to: string } {
  const endYear = fiscalYear - 543;
  const startYear = endYear - 1;
  if (half === "h1") return { from: `${startYear}-10-01`, to: `${endYear}-03-31` };
  if (half === "h2") return { from: `${endYear}-04-01`, to: `${endYear}-09-30` };
  return { from: `${startYear}-10-01`, to: `${endYear}-09-30` };
}

const ownerFullName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

/**
 * ดึงรายการทั้งช่วงตามขอบเขตที่เลือก แล้วเรียงตามลำดับชั้นที่รายงานต้องใช้
 *
 * เรียงในฐานข้อมูล ไม่ใช่ในโค้ด — เรียงชื่อไทยให้ถูกต้องคือเรื่องของ collation
 * ซึ่ง JavaScript ทำได้ไม่ตรงกับที่คนไทยคาด และการเรียงซ้ำในโค้ดก็ทำให้ลำดับ
 * ที่ตั้งใจไว้หลุดได้ง่ายเวลามีคนมาแก้ทีหลัง
 */
export async function reportRecords(query: ReportQuery): Promise<ReportRecord[]> {
  if (query.sections.length === 0) return [];

  const { from, to } = halfRange(query.fiscalYear, query.half);
  const types = query.sections.flatMap((section) => SECTION_TYPES[section]);

  const where = [
    gte(teacherRecords.startDate, from),
    lte(teacherRecords.startDate, to),
    // หมวดของรายการอยู่ที่ชนิดกิจกรรม ไม่ได้อยู่ในตารางผลงาน — ต้อง join เสมอ
    inArray(recordKinds.recordType, types),
  ];
  if (query.scope.kind === "staff" && query.scope.id !== undefined) {
    where.push(eq(teacherRecords.staffId, query.scope.id));
  }
  if (query.scope.kind === "subjectGroup" && query.scope.id !== undefined) {
    where.push(eq(staff.subjectGroupId, query.scope.id));
  }

  const rows = await db
    .select({
      id: teacherRecords.id,
      recordType: recordKinds.recordType,
      staffId: teacherRecords.staffId,
      ownerName: ownerFullName,
      subjectGroupId: staff.subjectGroupId,
      subjectGroupName: sql<string>`coalesce(${subjectGroups.name}, 'ไม่ได้ระบุกลุ่มสาระ')`,
      subjectGroupSort: sql<number>`coalesce(${subjectGroups.sort}, 9999)`,
      startDate: teacherRecords.startDate,
      dateText: teacherRecords.dateText,
      title: teacherRecords.title,
      eventName: events.name,
      organizer: teacherRecords.organizer,
      venue: teacherRecords.venue,
      driveFileId: teacherRecords.driveFileId,
      extraDriveFileId: teacherRecords.extraDriveFileId,
    })
    .from(teacherRecords)
    .innerJoin(staff, eq(staff.id, teacherRecords.staffId))
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    .leftJoin(subjectGroups, eq(subjectGroups.id, staff.subjectGroupId))
    .leftJoin(events, eq(events.id, teacherRecords.eventId))
    .where(and(...where))
    .orderBy(
      // ลำดับชั้นของรายงาน: ประเภท → กลุ่มสาระ → ครู → ล่าสุดอยู่บน
      asc(sql`case when ${recordKinds.recordType} = 'honor' then 1 else 0 end`),
      asc(sql`coalesce(${subjectGroups.sort}, 9999)`),
      asc(sql`coalesce(${subjectGroups.name}, 'ๆ')`),
      asc(ownerFullName),
      desc(teacherRecords.startDate),
      desc(teacherRecords.createdAt),
    );

  /**
   * หน่วยงานที่แยกเป็นบัญชีแล้วดีกว่าข้อความดิบบนใบเสมอ
   *
   * คอลัมน์ organizer เก็บข้อความตามที่พิมพ์บนใบทั้งก้อน ซึ่งบางใบเป็นชื่อยาว
   * ต่อกันหลายหน่วยงาน ส่วนบัญชีที่แยกไว้แล้วสะกดตรงกันทุกใบเพราะผ่านการผสาน
   * มาแล้ว — ใบที่ยังไม่ได้ผูกบัญชีค่อยถอยไปใช้ข้อความดิบ
   */
  const ids = rows.map((row) => row.id);
  const byRecord = new Map<string, string[]>();
  if (ids.length > 0) {
    const links = await db
      .select({ recordId: recordOrganizers.recordId, name: organizers.name })
      .from(recordOrganizers)
      .innerJoin(organizers, eq(organizers.id, recordOrganizers.organizerId))
      .where(inArray(recordOrganizers.recordId, ids))
      .orderBy(asc(organizers.name));
    for (const link of links) {
      byRecord.set(link.recordId, [...(byRecord.get(link.recordId) ?? []), link.name]);
    }
  }

  return rows.map((row) => ({
    id: row.id,
    section: row.recordType === "honor" ? "honor" : "development",
    staffId: row.staffId,
    ownerName: row.ownerName,
    subjectGroupId: row.subjectGroupId,
    subjectGroupName: row.subjectGroupName,
    startDate: row.startDate,
    dateText: row.dateText,
    title: row.title,
    eventName: row.eventName,
    organizer: byRecord.get(row.id)?.join(" · ") ?? row.organizer,
    venue: row.venue,
    driveFileId: row.driveFileId,
    extraDriveFileId: row.extraDriveFileId,
  }));
}

/** รายชื่อกลุ่มสาระสำหรับช่องเลือกในหน้าครู */
export async function listSubjectGroups(): Promise<{ id: number; name: string }[]> {
  return db
    .select({ id: subjectGroups.id, name: subjectGroups.name })
    .from(subjectGroups)
    .orderBy(asc(subjectGroups.sort), asc(subjectGroups.name));
}

/** รายชื่อครูที่ยังทำงานอยู่ สำหรับช่องเลือกในหน้าครู */
export async function listStaffForPicker(): Promise<{ id: number; name: string }[]> {
  const rows = await db
    .select({ id: staff.id, name: ownerFullName })
    .from(staff)
    .where(eq(staff.isActive, true))
    .orderBy(sql`(${staff.firstName} ~ '[ก-๙]') DESC`, asc(staff.firstName), asc(staff.lastName));
  return rows;
}
