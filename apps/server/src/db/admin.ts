import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { db } from "./client.js";
import { arabicDigits, arabicDigitsOrNull } from "./text.js";
import { RECORD_TYPES } from "./record-types.js";
import { fiscalYear } from "./records.js";
import {
  events,
  organizers,
  recordKinds,
  staff,
  staffLineAccounts,
  tags,
  teacherRecords,
} from "./schema.js";
import {
  organizersForRecords,
  tagsForEvents,
  tagsForRecords,
} from "./taxonomy.js";

/**
 * การเข้าถึงข้อมูลสำหรับหน้า dashboard
 *
 * แยกจาก db/records.ts เพราะคนละมุมมอง — ที่นั่นมองจากสายตาครูคนเดียว
 * (เห็นเฉพาะของตัวเอง) ส่วนที่นี่มองจากสายตาผู้ดูแลที่เห็นทุกคน
 * แยกไฟล์ไว้เพื่อไม่ให้เผลอเอาคำสั่งที่ไม่กรองเจ้าของไปใช้ในฝั่งครู
 */

export interface AdminRecord {
  id: string;
  staffId: number;
  ownerName: string;
  submittedByName: string | null;
  nameOnCertificate: string | null;
  recordType: string;
  activityKind: string;
  kindId: number;
  title: string;
  organizer: string | null;
  venue: string | null;
  startDate: string;
  endDate: string | null;
  dateText: string | null;
  hours: number | null;
  fiscalYear: number;
  isCertificate: boolean;
  driveViewUrl: string | null;
  createdAt: Date;
  /** หน่วยงานที่แยกเป็นรายชื่อแล้ว — ตัวที่ใช้ทำรายงาน */
  organizers: string[];
  eventName: string | null;
}

/**
 * ช่วงเวลาที่ใช้ดูรายงาน
 *
 * ปีงบประมาณเริ่ม ๑ ต.ค. รอบครึ่งปีจึงแบ่งตามลำดับในปีงบ ไม่ใช่ตามปีปฏิทิน:
 *   ครึ่งปีแรก  = ๑ ต.ค. – ๓๑ มี.ค.  (ครึ่งแรกของปีงบ)
 *   ครึ่งปีหลัง = ๑ เม.ย. – ๓๐ ก.ย.  (ครึ่งหลังของปีงบ)
 * ส่วน "ทั้งปีปฏิทิน" คือ ๑ ม.ค. – ๓๑ ธ.ค. ตามปี พ.ศ. ที่เลือก ใช้ตอนทำรายงาน
 * ที่อ้างปีปฏิทินแทนปีงบ
 *
 * ปีที่รับเข้ามาเป็น **พ.ศ.** เสมอ และสำหรับโหมดปีงบคือ "ปีงบ" ไม่ใช่ปีปฏิทิน
 * — ปีงบ ๒๕๖๙ เริ่ม ๑ ต.ค. ๒๕๖๘ ซึ่งเป็น ค.ศ. 2025
 */
export type PeriodMode = "h1" | "h2" | "fiscal" | "calendar";

export interface DateRange {
  from: string;
  to: string;
  label: string;
}

/**
 * หมวดที่นับชั่วโมงรวม — มาจาก RECORD_TYPES ไม่ใช่พิมพ์ 'development' ไว้ตรงนี้
 * เพิ่มหมวดใหม่ที่นับชั่วโมงเมื่อไหร่ ตัวเลขสรุปจะตามเองโดยไม่ต้องมาไล่แก้ SQL
 */
const HOUR_TYPES = sql.raw(
  `(${RECORD_TYPES.filter((type) => type.countsHours)
    .map((type) => `'${type.id}'`)
    .join(", ")})`,
);

export function periodRange(mode: PeriodMode, buddhistYear: number): DateRange {
  const ad = buddhistYear - 543;
  switch (mode) {
    case "h1":
      return {
        from: `${ad - 1}-10-01`,
        to: `${ad}-03-31`,
        label: `ครึ่งปีแรก ปีงบ ${buddhistYear}`,
      };
    case "h2":
      return {
        from: `${ad}-04-01`,
        to: `${ad}-09-30`,
        label: `ครึ่งปีหลัง ปีงบ ${buddhistYear}`,
      };
    case "calendar":
      return {
        from: `${ad}-01-01`,
        to: `${ad}-12-31`,
        label: `ปีปฏิทิน ${buddhistYear}`,
      };
    default:
      return {
        from: `${ad - 1}-10-01`,
        to: `${ad}-09-30`,
        label: `ทั้งปีงบ ${buddhistYear}`,
      };
  }
}

/** ปีงบและรอบที่ตรงกับวันนี้ — ตัวเลขตั้งต้นของหน้า dashboard */
export function currentPeriod(today = new Date()): {
  fiscalYear: number;
  mode: PeriodMode;
} {
  const iso = today.toISOString().slice(0, 10);
  const month = Number(iso.slice(5, 7));
  return {
    fiscalYear: fiscalYear(iso),
    // ต.ค.–มี.ค. คือครึ่งแรกของปีงบ ที่เหลือเป็นครึ่งหลัง
    mode: month >= 10 || month <= 3 ? "h1" : "h2",
  };
}

const ownerName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

/**
 * เรียงชื่อไทยก่อน ชื่อต่างชาติไว้ล่างสุด
 *
 * ฐานข้อมูลเรียงตัวอักษรละตินมาก่อนอักษรไทยเสมอ ครูต่างชาติจึงลอยขึ้นไปอยู่หัวตาราง
 * ทั้งที่คนใช้งานมองหาชื่อไทยเป็นหลัก — จับด้วยว่า "ชื่อมีอักษรไทยไหม" ไม่ใช่รายชื่อคน
 * เพราะครูต่างชาติเข้าออกทุกปี ถ้าไล่ชื่อไว้ในโค้ดต้องมาแก้ทุกครั้ง
 */
const thaiFirst = sql`(${staff.firstName} ~ '[ก-๙]') DESC`;

export interface ListRecordsFilter {
  search?: string;
  staffId?: number;
  /**
   * รายการที่อยู่ใต้งานนี้ — กรองด้วย **รหัส** ไม่ใช่ชื่อ
   *
   * หน้าจัดหมวดหมู่ใช้ดูว่างานสองชื่อที่สงสัยว่าซ้ำกันมีรายการอะไรอยู่บ้าง
   * ก่อนตัดสินใจผสาน การเทียบด้วยชื่อใช้ไม่ได้ตรงนี้ เพราะจุดประสงค์ทั้งหมด
   * คือการดูงานที่ "ชื่อคล้ายกันแต่คนละรหัส" ซึ่งการค้นด้วยชื่อจะคว้ามาปนกัน
   */
  eventId?: number;
  recordType?: string;
  /** ช่วงวันที่ของกิจกรรม (วันที่เริ่ม) — ไม่ใช่วันที่บันทึกเข้าระบบ */
  from?: string;
  to?: string;
  offset?: number;
  fiscalYear?: number;
  limit?: number;
}

/**
 * เงื่อนไขกรอง ใช้ร่วมกันระหว่างรายการกับตัวเลขสรุป
 *
 * ต้องเป็นชุดเดียวกันเป๊ะ ไม่งั้นการ์ดด้านบนจะบอกตัวเลขหนึ่ง แต่ตารางข้างล่าง
 * แสดงอีกจำนวนหนึ่ง ซึ่งเป็นความผิดพลาดที่คนใช้จับได้ยากมาก
 */
function recordConditions(filter: ListRecordsFilter) {
  const submitter = staff;
  const conditions = [];
  if (filter.staffId) conditions.push(eq(teacherRecords.staffId, filter.staffId));
  if (filter.eventId) conditions.push(eq(teacherRecords.eventId, filter.eventId));
  if (filter.recordType) conditions.push(eq(recordKinds.recordType, filter.recordType));
  if (filter.fiscalYear) conditions.push(eq(teacherRecords.fiscalYear, filter.fiscalYear));
  if (filter.from) conditions.push(gte(teacherRecords.startDate, filter.from));
  if (filter.to) conditions.push(lte(teacherRecords.startDate, filter.to));
  if (filter.search) {
    const term = `%${filter.search}%`;
    // ค้นด้วยแท็กได้ด้วย — พิมพ์ "#ภาษา" ในช่องค้นหาแล้วต้องเจอ ไม่ใช่ว่างเปล่า
    // ตัด # ออกก่อนเทียบ เพราะในฐานข้อมูลเก็บชื่อแท็กโดยไม่มี #
    const tagTerm = `%${filter.search.replace(/^#+/, "")}%`;
    conditions.push(
      or(
        ilike(teacherRecords.title, term),
        ilike(teacherRecords.organizer, term),
        ilike(submitter.firstName, term),
        ilike(submitter.lastName, term),
        // ต้องเทียบชื่อเต็มที่มีคำนำหน้าด้วย เพราะคำแนะนำตอนพิมพ์คืนชื่อรูปแบบนั้น
        // ("นายสรัช พูลสมบัติ") เลือกจากรายการแนะนำแล้วต้องเจอ ไม่ใช่ได้ผลว่าง
        ilike(ownerName, term),
        sql`exists (
          select 1 from record_tags rt join tags t on t.id = rt.tag_id
          where rt.record_id = ${teacherRecords.id} and t.name ilike ${tagTerm})`,
        sql`exists (
          select 1 from event_tags et join tags t on t.id = et.tag_id
          where et.event_id = ${teacherRecords.eventId} and t.name ilike ${tagTerm})`,
        // หน่วยงานที่แยกเป็นบัญชีแล้ว — คอลัมน์ organizer เก็บแค่ข้อความดิบตามที่พิมพ์บนใบ
        // บางรายการจึงว่าง ทั้งที่ผูกหน่วยงานไว้ครบ ถ้าไม่ดูตรงนี้จะค้นหน่วยงานไม่เจอ
        sql`exists (
          select 1 from record_organizers ro join organizers o on o.id = ro.organizer_id
          where ro.record_id = ${teacherRecords.id} and o.name ilike ${term})`,
        // ชื่องานใหญ่ — ค้นชื่องานแล้วต้องเจอทุกรายการที่อยู่ในงานนั้น
        sql`exists (
          select 1 from events e
          where e.id = ${teacherRecords.eventId} and e.name ilike ${term})`,
      ),
    );
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listRecords(
  filter: ListRecordsFilter = {},
): Promise<AdminRecord[]> {
  const where = recordConditions(filter);

  const rows = await db
    .select({
      id: teacherRecords.id,
      staffId: teacherRecords.staffId,
      ownerName,
      submittedByStaffId: teacherRecords.submittedByStaffId,
      nameOnCertificate: teacherRecords.nameOnCertificate,
      recordType: recordKinds.recordType,
      activityKind: recordKinds.name,
      kindId: teacherRecords.kindId,
      title: teacherRecords.title,
      organizer: teacherRecords.organizer,
      venue: teacherRecords.venue,
      startDate: teacherRecords.startDate,
      endDate: teacherRecords.endDate,
      dateText: teacherRecords.dateText,
      hours: teacherRecords.hours,
      fiscalYear: teacherRecords.fiscalYear,
      isCertificate: teacherRecords.isCertificate,
      driveViewUrl: teacherRecords.driveViewUrl,
      createdAt: teacherRecords.createdAt,
      eventId: teacherRecords.eventId,
      eventName: events.name,
    })
    .from(teacherRecords)
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    .innerJoin(staff, eq(staff.id, teacherRecords.staffId))
    .leftJoin(events, eq(events.id, teacherRecords.eventId))
    .where(where)
    .orderBy(desc(teacherRecords.createdAt))
    .limit(filter.limit ?? 200)
    .offset(filter.offset ?? 0);

  /**
   * ชื่อคนส่งต้อง query แยก เพราะ join ตาราง staff ซ้ำสองครั้งใน Drizzle ทำให้ชื่อคอลัมน์ชนกัน
   *
   * ใช้ inArray ไม่ใช่ sql`= any(${array})` — Drizzle ส่งอาเรย์เข้า any() เป็นพารามิเตอร์เดียว
   * ทำให้ Postgres ปฏิเสธทั้งคำสั่ง แล้วหน้ารายการว่างทั้งหน้าโดยไม่มีอะไรบอกว่าพังตรงไหน
   */
  const submitterIds = [
    ...new Set(rows.map((r) => r.submittedByStaffId).filter((id): id is number => id !== null)),
  ];
  const names = new Map<number, string>();
  if (submitterIds.length > 0) {
    const people = await db
      .select({ id: staff.id, name: ownerName })
      .from(staff)
      .where(inArray(staff.id, submitterIds));
    for (const p of people) names.set(p.id, p.name);
  }

  const orgs = await organizersForRecords(rows.map((r) => r.id));
  const ownTags = await tagsForRecords(rows.map((r) => r.id));
  const eventTagMap = await tagsForEvents([
    ...new Set(rows.map((r) => r.eventId).filter((id): id is number => id !== null)),
  ]);

  return rows.map(({ submittedByStaffId, ...row }) => ({
    ...row,
    submittedByName:
      submittedByStaffId !== null ? (names.get(submittedByStaffId) ?? null) : null,
    organizers: orgs.get(row.id) ?? [],
    // แท็กของผลงานเอง — แก้ได้จากหน้าเว็บ
    tags: ownTags.get(row.id) ?? [],
    // แท็กที่ตกทอดมาจากงานที่สังกัด — แก้ที่หน้างาน ไม่ใช่ที่รายการนี้
    eventTags: row.eventId !== null ? (eventTagMap.get(row.eventId) ?? []) : [],
  }));
}

export interface UpdateRecordArgs {
  kindId?: number;
  staffId?: number;
  title?: string;
  organizer?: string | null;
  venue?: string | null;
  startDate?: string;
  endDate?: string | null;
  hours?: number | null;
}

export async function updateRecord(
  id: string,
  args: UpdateRecordArgs,
): Promise<boolean> {
  const values: Record<string, unknown> = { updatedAt: new Date() };
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    // ช่องข้อความเก็บเป็นเลขอารบิกเสมอ ไม่ว่าจะพิมพ์มาแบบไหน — ดู db/text.ts
    values[key] = typeof value === "string" ? arabicDigits(value) : value;
  }
  // แก้วันที่แล้วปีงบประมาณต้องขยับตาม ไม่งั้นรายงานจะนับผิดปี
  if (args.startDate) values.fiscalYear = fiscalYear(args.startDate);

  const updated = await db
    .update(teacherRecords)
    .set(values)
    .where(eq(teacherRecords.id, id))
    .returning({ id: teacherRecords.id });
  return updated.length > 0;
}

/**
 * ลบแถวผลงาน แล้วคืน id ของไฟล์บน Drive ที่ผูกอยู่ (ถ้ามี)
 *
 * ตัวฟังก์ชันนี้ไม่ยุ่งกับ Drive เอง — ชั้นฐานข้อมูลไม่ควรรู้จักบริการภายนอก
 * ผู้เรียกที่ records/remove.ts เป็นคนเก็บกวาดไฟล์ต่อ
 */
/**
 * ลบรายการ แล้วคืน **id ของไฟล์ทุกใบ** ที่ผูกอยู่
 *
 * หนึ่งรายการมีไฟล์บน Drive ได้ถึงสามใบ: ภาพหลัก · ภาพเพิ่มเติม · สำเนาภาพเต็มของเก่า
 * (สำเนาภาพเต็มไม่มีการสร้างใหม่แล้วตั้งแต่ถอดระบบตัดกรอบ แต่แถวเก่ายังมี)
 * เดิมคืนมาแต่ภาพหลัก อีกสองใบจึงค้างบน Drive ตลอดไปโดยไม่มีใครรู้
 * — และเจ้าของระบบลบเองไม่ได้ เพราะไฟล์เป็นของ service account
 */
export async function deleteRecord(
  id: string,
): Promise<{ deleted: boolean; driveFileIds: string[] }> {
  const [removed] = await db
    .delete(teacherRecords)
    .where(eq(teacherRecords.id, id))
    .returning({
      id: teacherRecords.id,
      driveFileId: teacherRecords.driveFileId,
      extraDriveFileId: teacherRecords.extraDriveFileId,
      fullDriveFileId: teacherRecords.fullDriveFileId,
    });

  return {
    deleted: Boolean(removed),
    driveFileIds: [
      removed?.driveFileId,
      removed?.extraDriveFileId,
      removed?.fullDriveFileId,
    ].filter((value): value is string => Boolean(value)),
  };
}

export interface CreateRecordArgs {
  staffId: number;
  /** ผูกกับคำสั่งไปราชการเพื่ออ้างอิง — ว่างได้ */
  travelOrderId?: number | null;
  kindId: number;
  title: string;
  organizer: string | null;
  venue: string | null;
  startDate: string;
  endDate: string | null;
  hours: number | null;
  /**
   * ภาพกิจกรรมแทนเกียรติบัตร — ค่าตั้งต้นเป็นเกียรติบัตรเพราะเป็นทางที่เดินบ่อยที่สุด
   * ใช้ติดป้ายในรายการของครูเท่านั้น ทั้งสองอย่างนับเป็นหลักฐานเท่ากัน
   */
  isCertificate?: boolean;
}

/**
 * เพิ่มรายการด้วยมือ
 *
 * เดิมตรึง isCertificate เป็น false เสมอ ซึ่งไม่ตรงความจริง — ผู้ดูแลเพิ่มรายการ
 * พร้อมแนบเกียรติบัตรจริงก็ยังถูกบันทึกว่าไม่ใช่เกียรติบัตร ตอนนี้เป็น true เสมอ
 * เพราะภาพกิจกรรมกับเกียรติบัตรถูกเก็บรวมกันและนับเป็นหลักฐานเท่ากันแล้ว
 */
/**
 * เปลี่ยนชื่อรายการทุกใบที่ชื่อเดิมตรงกัน **ภายในงานเดียวกัน**
 *
 * งานใหญ่งานหนึ่งมีครูหลายสิบคนได้ใบจากรายการเดียวกัน ชื่อที่อ่านมาจึงเพี้ยน
 * กันคนละแบบ ("การแข่งขันพูดภาษาจีน" · "แข่งขันพูดภาษาจีน") แก้ทีละใบคือ
 * งานที่คนเลิกทำกลางคัน แก้ชื่อหนึ่งครั้งแล้วให้ทุกใบที่ชื่อเดิมตรงกันตามไปด้วย
 *
 * **จำกัดอยู่ในงานเดียว ไม่ลามข้ามงาน** — ชื่อรายการอย่าง "การอบรมเชิงปฏิบัติการ"
 * ซ้ำกันได้ทั่วระบบโดยเป็นคนละเรื่องกันจริง ๆ การแก้ข้ามงานจึงเป็นการทำลายข้อมูล
 * ของงานอื่นโดยที่คนกดไม่มีทางเห็น
 *
 * ไม่ลบและไม่ยุบรายการ — ใบของครูแต่ละคนคือหลักฐานคนละใบ ต่อให้ชื่อตรงกันเป๊ะ
 * สิ่งที่ทำคือทำให้ชื่อตรงกันเพื่อให้จัดกลุ่มได้ ไม่ใช่รวมให้เหลือใบเดียว
 */
export async function renameRecordTitles(args: {
  eventId: number;
  from: string;
  to: string;
}): Promise<number> {
  const to = arabicDigits(args.to.trim());
  if (!to) return 0;

  const rows = await db
    .update(teacherRecords)
    .set({ title: to })
    .where(
      and(
        eq(teacherRecords.eventId, args.eventId),
        eq(teacherRecords.title, args.from),
      ),
    )
    .returning({ id: teacherRecords.id });

  return rows.length;
}

/**
 * ใบที่ซ้ำกันจริงในงานหนึ่ง หลังแก้ชื่อให้ตรงกันแล้ว
 *
 * ซ้ำจริง = **ครูคนเดียวกัน · ชื่อเดียวกัน · วันเดียวกัน** ครบสามข้อเท่านั้น
 *
 * เกิดจากตัวตรวจซ้ำตอนบันทึกมองไม่ออก เพราะตอนนั้นชื่อยังต่างกันอยู่ตัวเดียว
 * ("ส.บ.ม.ท." กับ "ส.บ.ม.ท") พอแก้ชื่อให้ตรงกันทีหลัง ความซ้ำเพิ่งโผล่
 *
 * **ครูคนละคนไม่ใช่ใบซ้ำ ต่อให้ชื่อกับวันตรงกันเป๊ะ** — ครู ๑๒ คนไปแข่งรายการ
 * เดียวกันวันเดียวกันได้ใบคนละใบ ยุบเมื่อไหร่คือลบผลงานของครู ๑๑ คนทิ้ง
 *
 * คืนเฉพาะ id ที่ควรถูกลบ เก็บใบที่เข้ามาก่อนไว้ — ตรงกับที่ตัวตรวจซ้ำตอนบันทึก
 * ทำอยู่แล้ว (ใบเดิมอยู่ ใบใหม่ถูกกัน) ไม่ลบเองที่นี่ เพราะการลบต้องเก็บไฟล์
 * บน Drive ตามไปด้วย ซึ่งเป็นหน้าที่ของ records/remove.ts
 */
export async function duplicateRecordsInEvent(eventId: number): Promise<string[]> {
  const rows = await db
    .select({
      id: teacherRecords.id,
      staffId: teacherRecords.staffId,
      title: teacherRecords.title,
      startDate: teacherRecords.startDate,
      createdAt: teacherRecords.createdAt,
    })
    .from(teacherRecords)
    .where(eq(teacherRecords.eventId, eventId))
    .orderBy(asc(teacherRecords.createdAt));

  const seen = new Set<string>();
  const extra: string[] = [];
  for (const row of rows) {
    const key = row.staffId + "\u0000" + row.title + "\u0000" + row.startDate;
    if (seen.has(key)) extra.push(row.id);
    else seen.add(key);
  }
  return extra;
}

export async function createRecord(args: CreateRecordArgs): Promise<string> {
  const [row] = await db
    .insert(teacherRecords)
    .values({
      ...args,
      title: arabicDigits(args.title),
      organizer: arabicDigitsOrNull(args.organizer),
      venue: arabicDigitsOrNull(args.venue),
      fiscalYear: fiscalYear(args.startDate),
      isCertificate: args.isCertificate ?? true,
    })
    .returning({ id: teacherRecords.id });
  if (!row) throw new Error("เพิ่มรายการไม่สำเร็จ");
  return row.id;
}

export interface StaffWithLine {
  id: number;
  name: string;
  prefix: string | null;
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  /** ลำดับผู้รักษาการแทน ผอ. — null = ไม่อยู่ในลำดับ */
  actingOrder: number | null;
  pin: string | null;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  lineUserId: string | null;
  lineDisplayName: string | null;
  lineActive: boolean | null;
  linkedAt: Date | null;
  recordCount: number;
}

/** ทะเบียนครูพร้อมสถานะการจับคู่ LINE และจำนวนผลงาน */
export async function listStaffWithLine(): Promise<StaffWithLine[]> {
  return db
    .select({
      id: staff.id,
      name: ownerName,
      // ส่งแยกช่องมาด้วย เพราะหน้าเว็บต้องเอาไปใส่ในฟอร์มแก้ไขทีละช่อง
      prefix: staff.prefix,
      firstName: staff.firstName,
      lastName: staff.lastName,
      jobTitle: staff.jobTitle,
      actingOrder: staff.actingOrder,
      pin: staff.pin,
      phone: staff.phone,
      email: staff.email,
      isActive: staff.isActive,
      lineUserId: staffLineAccounts.lineUserId,
      lineDisplayName: staffLineAccounts.displayName,
      lineActive: staffLineAccounts.isActive,
      linkedAt: staffLineAccounts.linkedAt,
      recordCount: sql<number>`(
        select count(*)::int from ${teacherRecords} where ${teacherRecords.staffId} = ${staff.id}
      )`,
    })
    .from(staff)
    .leftJoin(staffLineAccounts, eq(staffLineAccounts.staffId, staff.id))
    .orderBy(thaiFirst, staff.firstName);
}

export interface UpdateStaffArgs {
  pin?: string | null;
  prefix?: string | null;
  firstName?: string;
  lastName?: string;
  jobTitle?: string | null;
  actingOrder?: number | null;
  phone?: string | null;
  email?: string | null;
  isActive?: boolean;
}

/**
 * แก้ข้อมูลบุคลากร
 *
 * ⚠ ทะเบียนชุดนี้นำเข้าจากไฟล์ด้วย dev/import-staff.ts — ถ้านำเข้าทับอีกครั้ง
 * ค่าที่แก้จากหน้าเว็บอาจถูกเขียนทับ ควรแก้ที่ไฟล์ต้นทางด้วยเมื่อแก้ที่นี่
 */
export async function updateStaff(
  id: number,
  args: UpdateStaffArgs,
): Promise<boolean> {
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined) values[key] = value;
  }
  if (Object.keys(values).length === 0) return true;

  const updated = await db
    .update(staff)
    .set(values)
    .where(eq(staff.id, id))
    .returning({ id: staff.id });
  return updated.length > 0;
}

/** เพิ่มบุคลากรใหม่ด้วยมือ — คนที่เข้ามาระหว่างปีโดยไม่ได้อยู่ในไฟล์นำเข้า */
export async function createStaff(args: {
  prefix?: string | null;
  firstName: string;
  lastName: string;
  jobTitle?: string | null;
  actingOrder?: number | null;
  pin?: string | null;
  phone?: string | null;
  email?: string | null;
}): Promise<number> {
  const [row] = await db
    .insert(staff)
    .values({ ...args, isActive: true })
    .returning({ id: staff.id });
  if (!row) throw new Error("เพิ่มบุคลากรไม่สำเร็จ");
  return row.id;
}

/** รหัส ๖ หลักที่ยังไม่มีใครใช้ — สุ่มให้ผู้ดูแลไม่ต้องคิดเอง */
export async function freePin(): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const pin = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
    const [taken] = await db.select({ id: staff.id }).from(staff).where(eq(staff.pin, pin));
    if (!taken) return pin;
  }
  throw new Error("สุ่มรหัสไม่สำเร็จ ลองใหม่อีกครั้ง");
}

export async function listKinds(): Promise<
  Array<{ id: number; recordType: string; name: string }>
> {
  return db
    .select({
      id: recordKinds.id,
      recordType: recordKinds.recordType,
      name: recordKinds.name,
    })
    .from(recordKinds)
    .orderBy(recordKinds.recordType, recordKinds.sort);
}

/**
 * ตัวเลขสรุปของช่วงที่เลือก — ต้องใช้เงื่อนไขชุดเดียวกับตาราง
 * ผู้ใช้เห็นการ์ดกับตารางพร้อมกัน ตัวเลขไม่ตรงกันเมื่อไหร่คือความผิดพลาดที่แก้ยาก
 */
export interface RangeSummary {
  records: number;
  hours: number;
  /** จำนวนครูที่มีรายงานในช่วงนี้ */
  staffReported: number;
  totalStaff: number;
}

export async function summarizeRecords(
  filter: ListRecordsFilter = {},
): Promise<RangeSummary> {
  const where = recordConditions(filter);

  const [totals] = await db
    .select({
      records: sql<number>`count(*)::int`,
      hours: sql<number>`coalesce(sum(${teacherRecords.hours}) filter (
        where ${recordKinds.recordType} in ${HOUR_TYPES}), 0)::int`,
      staffReported: sql<number>`count(distinct ${teacherRecords.staffId})::int`,
    })
    .from(teacherRecords)
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    .innerJoin(staff, eq(staff.id, teacherRecords.staffId))
    .where(where);

  const [people] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(staff);

  return {
    records: totals?.records ?? 0,
    hours: totals?.hours ?? 0,
    staffReported: totals?.staffReported ?? 0,
    totalStaff: people?.total ?? 0,
  };
}

export interface StaffSummary {
  staffId: number;
  name: string;
  records: number;
  hours: number;
}

/**
 * ตัวเลขรายคน — รวมคนที่ยังไม่มีรายงานเลยในช่วงนั้นด้วย
 *
 * "ใครยังไม่มีผลงานสายพัฒนาตนเองเลยปีนี้" ตอบไม่ได้ถ้านับจากตารางรายงานอย่างเดียว
 * เพราะคนที่ไม่มีรายงานไม่มีแถวให้นับ ต้องเริ่มจากทะเบียนบุคลากรแล้ว join ออกมา
 * ครูที่ไม่มีรายงานจึงได้ศูนย์ ไม่ใช่หายไปจากคำตอบ
 */
export async function summarizeByStaff(
  filter: ListRecordsFilter = {},
): Promise<StaffSummary[]> {
  /**
   * เงื่อนไขเขียนใหม่ตรงนี้แทนที่จะใช้ recordConditions ร่วมกัน
   *
   * เพราะที่นี่ต้องกรองอยู่ใน **เงื่อนไขของ LEFT JOIN** ไม่ใช่ใน WHERE
   * (กรองใน WHERE ครูที่ไม่มีรายงานจะหลุดออกจากผลลัพธ์ ซึ่งเป็นคนที่เราตามหาพอดี)
   * และหมวดต้องเทียบผ่าน exists เพราะตาราง record_kinds ยัง join ไม่ถึงในจังหวะนั้น
   */
  const joined = [eq(teacherRecords.staffId, staff.id)];
  if (filter.fiscalYear) {
    joined.push(eq(teacherRecords.fiscalYear, filter.fiscalYear));
  }
  if (filter.from) joined.push(gte(teacherRecords.startDate, filter.from));
  if (filter.to) joined.push(lte(teacherRecords.startDate, filter.to));
  if (filter.recordType) {
    joined.push(
      sql`exists (select 1 from record_kinds k
        where k.id = ${teacherRecords.kindId} and k.record_type = ${filter.recordType})`,
    );
  }

  const rows = await db
    .select({
      staffId: staff.id,
      name: ownerName,
      records: sql<number>`count(${teacherRecords.id})::int`,
      hours: sql<number>`coalesce(sum(${teacherRecords.hours}) filter (
        where exists (select 1 from record_kinds k
          where k.id = ${teacherRecords.kindId} and k.record_type in ${HOUR_TYPES})), 0)::int`,
    })
    .from(staff)
    .leftJoin(teacherRecords, and(...joined))
    .groupBy(staff.id, ownerName)
    .orderBy(asc(ownerName));

  return rows;
}

/**
 * ปีงบที่มีรายงานอยู่จริง เรียงใหม่ไปเก่า พร้อมปีงบปัจจุบันเสมอ
 * ไม่ฮาร์ดโค้ดรายการปี เพราะข้อมูลเก่ากว่าที่คิดมีจริง (เจอใบ พ.ศ. ๒๕๖๕ มาแล้ว)
 */
export async function availableFiscalYears(): Promise<number[]> {
  const rows = await db
    .selectDistinct({ year: teacherRecords.fiscalYear })
    .from(teacherRecords);
  const years = new Set(rows.map((row) => row.year));
  years.add(currentPeriod().fiscalYear);
  return [...years].sort((a, b) => b - a);
}

/** ฟีลด์ที่มีคำแนะนำตอนพิมพ์ — แต่ละตัวดูเฉพาะข้อมูลของตัวเอง ไม่ข้ามฟีลด์ */
export const SUGGEST_FIELDS = [
  /** ช่องค้นหารวม — คืนได้ทั้งชื่อครู ชื่อเรื่อง หน่วยงาน และแท็ก */
  "any",
  "staff",
  "title",
  "organizer",
  "venue",
  "event",
  "tag",
] as const;

export type SuggestField = (typeof SUGGEST_FIELDS)[number];

/**
 * คำแนะนำตอนพิมพ์ — ค้นแบบ "อยู่ตรงไหนของคำก็ได้" ไม่ใช่เฉพาะขึ้นต้น
 * เพราะชื่อเรื่องของจริงมักขึ้นต้นด้วยคำซ้ำ ๆ ("การอบรมเชิงปฏิบัติการ…")
 * คนพิมพ์จึงจำคำกลาง ๆ ได้มากกว่าคำแรก
 */
export async function suggest(
  field: SuggestField,
  query: string,
  limit = 12,
): Promise<string[]> {
  const q = query.trim();
  // แนะนำตั้งแต่ตัวอักษรแรก — ชื่อไทยหลายชื่อแยกกันได้ตั้งแต่พยัญชนะตัวแรกอยู่แล้ว
  if (q.length < 1) return [];
  const term = `%${q.replace(/^#+/, "")}%`;

  switch (field) {
    /**
     * ช่องค้นหาของหน้ารายงานค้นหลายฟีลด์พร้อมกัน คำแนะนำจึงต้องมาจากทุกฟีลด์นั้น
     * ไม่งั้นพิมพ์ชื่อครูแล้วขึ้นแต่ชื่อเรื่อง ซึ่งไม่ตรงกับสิ่งที่ช่องนั้นทำ
     */
    case "any": {
      const groups = await Promise.all([
        suggest("staff", q, 4),
        suggest("title", q, 4),
        suggest("organizer", q, 3),
        suggest("tag", q, 3),
      ]);
      const seen = new Set<string>();
      const merged: string[] = [];
      for (const list of groups) {
        for (const value of list) {
          if (seen.has(value)) continue;
          seen.add(value);
          merged.push(value);
        }
      }
      return merged.slice(0, limit);
    }
    case "staff": {
      /**
       * เทียบกับชื่อเต็มที่ต่อกันแล้วด้วย ไม่ใช่แค่ชื่อหรือนามสกุลทีละคอลัมน์
       *
       * เพราะช่อง "พร้อมด้วย" เอาชื่อที่ผู้ใช้เพิ่งเลือกไป ("นายพุทธินันท์ ศิริยงค์")
       * มาค้นซ้ำเพื่อยืนยันว่ามีคนนี้จริง ถ้าเทียบทีละคอลัมน์จะไม่มีวันเจอ
       * เพราะไม่มีคอลัมน์ไหนเก็บคำนำหน้า+ชื่อ+นามสกุลติดกัน — ผลคือเพิ่มชื่อที่สองไม่ได้เลย
       */
      const rows = await db
        .select({ value: ownerName })
        .from(staff)
        .where(
          or(
            ilike(staff.firstName, term),
            ilike(staff.lastName, term),
            sql`${ownerName} ilike ${term}`,
            sql`(${staff.firstName} || ' ' || ${staff.lastName}) ilike ${term}`,
          ),
        )
        .orderBy(asc(staff.firstName))
        .limit(limit);
      return rows.map((row) => row.value);
    }
    case "title": {
      const rows = await db
        .selectDistinct({ value: teacherRecords.title })
        .from(teacherRecords)
        .where(ilike(teacherRecords.title, term))
        .orderBy(asc(teacherRecords.title))
        .limit(limit);
      return rows.map((row) => row.value);
    }
    case "venue": {
      const rows = await db
        .selectDistinct({ value: teacherRecords.venue })
        .from(teacherRecords)
        .where(ilike(teacherRecords.venue, term))
        .orderBy(asc(teacherRecords.venue))
        .limit(limit);
      return rows.map((row) => row.value).filter((v): v is string => Boolean(v));
    }
    case "organizer": {
      const rows = await db
        .select({ value: organizers.name })
        .from(organizers)
        .where(ilike(organizers.name, term))
        .orderBy(asc(organizers.name))
        .limit(limit);
      return rows.map((row) => row.value);
    }
    case "event": {
      const rows = await db
        .select({ value: events.name })
        .from(events)
        .where(ilike(events.name, term))
        .orderBy(asc(events.name))
        .limit(limit);
      return rows.map((row) => row.value);
    }
    default: {
      const rows = await db
        .select({ value: tags.name })
        .from(tags)
        .where(ilike(tags.name, term))
        .orderBy(asc(tags.name))
        .limit(limit);
      return rows.map((row) => row.value);
    }
  }
}

/**
 * ชื่อรายการ/หลักสูตรที่ยังไม่ได้ถูกจัดเข้าเป็น "งาน"
 *
 * เก็บเป็นข้อความในช่อง title ของแต่ละแถว ไม่ได้เป็นตารางแยก จึงรวมชื่อที่ตรงกัน
 * เป็นบรรทัดเดียวตอนแสดงผล และการแก้ชื่อคือ UPDATE ทุกแถวที่ชื่อตรงกันพร้อมกัน
 */
export interface TitleGroup {
  title: string;
  useCount: number;
  /** งานที่รายการชื่อนี้สังกัดอยู่ — null คือยังไม่ได้อยู่ใต้งานใด */
  eventId: number | null;
  eventName: string | null;
}

/**
 * ชื่อรายการ/หลักสูตร จัดกลุ่มตามงานที่สังกัด
 *
 * ชื่อเดียวกันที่อยู่คนละงานถือเป็นคนละแถวที่นี่ เพราะหน้าเว็บแสดงชื่อรายการ
 * เป็นลูกของงาน — ยุบข้ามงานแล้วจะไม่รู้ว่าแถวนี้ควรอยู่ใต้งานไหน
 */
export async function listTitles(
  search?: string,
  limit = 500,
): Promise<TitleGroup[]> {
  return db
    .select({
      title: teacherRecords.title,
      useCount: sql<number>`count(*)::int`,
      eventId: teacherRecords.eventId,
      eventName: events.name,
    })
    .from(teacherRecords)
    .leftJoin(events, eq(events.id, teacherRecords.eventId))
    .where(search ? ilike(teacherRecords.title, `%${search}%`) : undefined)
    .groupBy(teacherRecords.title, teacherRecords.eventId, events.name)
    .orderBy(desc(sql`count(*)`), asc(teacherRecords.title))
    .limit(limit);
}

/**
 * เปลี่ยนชื่อรายการทุกแถวที่ชื่อตรงกันเป๊ะ
 *
 * ชื่อรายการเก็บเป็นข้อความ ไม่ได้เป็นตารางแยก การเปลี่ยนไปชนชื่อที่มีอยู่แล้ว
 * จึงเท่ากับผสานกันเองโดยอัตโนมัติ — ต้องบอกผู้ใช้ด้วยว่ายุบรวมไปกี่รายการ
 * ไม่งั้นเขาจะไม่รู้ว่าเพิ่งรวมสองชื่อเข้าด้วยกัน
 */
export async function renameTitle(
  from: string,
  to: string,
  eventId?: number | null,
): Promise<{ changed: number; merged: boolean; mergedInto: number }> {
  const clean = arabicDigits(to.trim());
  if (!clean) return { changed: 0, merged: false, mergedInto: 0 };

  const scope =
    eventId === undefined
      ? eq(teacherRecords.title, from)
      : and(
          eq(teacherRecords.title, from),
          eventId === null
            ? isNull(teacherRecords.eventId)
            : eq(teacherRecords.eventId, eventId),
        );

  // นับของเดิมที่ใช้ชื่อปลายทางอยู่แล้ว ก่อนเปลี่ยน — หลังเปลี่ยนแยกไม่ออกแล้ว
  const existing = await db
    .select({ id: teacherRecords.id })
    .from(teacherRecords)
    .where(eq(teacherRecords.title, clean));

  const changed = await db
    .update(teacherRecords)
    .set({ title: clean })
    .where(scope)
    .returning({ id: teacherRecords.id });

  return {
    changed: changed.length,
    merged: clean !== from && existing.length > 0,
    mergedInto: existing.length,
  };
}

/** ข้อมูลที่ต้องใช้ตั้งชื่อโฟลเดอร์และไฟล์บน Drive ของรายการหนึ่ง */
export async function recordForUpload(id: string): Promise<
  | {
      id: string;
      staffId: number;
      firstName: string;
      lastName: string;
      title: string;
      startDate: string;
      fiscalYear: number;
      recordType: string;
      /** ชื่องานที่รายการนี้สังกัด — หมวดรางวัลใช้เป็นชื่อโฟลเดอร์ */
      eventName: string | null;
      driveFileId: string | null;
      extraDriveFileId: string | null;
      fullDriveFileId: string | null;
    }
  | undefined
> {
  const [row] = await db
    .select({
      id: teacherRecords.id,
      staffId: teacherRecords.staffId,
      firstName: staff.firstName,
      lastName: staff.lastName,
      title: teacherRecords.title,
      startDate: teacherRecords.startDate,
      fiscalYear: teacherRecords.fiscalYear,
      recordType: recordKinds.recordType,
      eventName: events.name,
      driveFileId: teacherRecords.driveFileId,
      extraDriveFileId: teacherRecords.extraDriveFileId,
      fullDriveFileId: teacherRecords.fullDriveFileId,
    })
    .from(teacherRecords)
    .innerJoin(staff, eq(staff.id, teacherRecords.staffId))
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    // งานเป็นของไม่บังคับ ต้อง left join ไม่งั้นใบที่ไม่มีงานจะหายไปทั้งใบ
    .leftJoin(events, eq(events.id, teacherRecords.eventId))
    .where(eq(teacherRecords.id, id));
  return row;
}

/** จดว่าไฟล์ต้นฉบับอยู่ที่ไหนบนเซิร์ฟเวอร์ — คนละเรื่องกับสำเนาบน Drive */
export async function setRecordImage(args: {
  recordId: string;
  imageFilename: string;
  imageStoragePath: string;
  imageSha256: string;
  /** true = ช่องภาพเสริม (ปุ่มที่สอง) ไม่ใช่ภาพหลัก */
  extra?: boolean;
}): Promise<void> {
  if (args.extra) {
    await db
      .update(teacherRecords)
      .set({
        extraImageFilename: args.imageFilename,
        extraImageStoragePath: args.imageStoragePath,
        extraImageSha256: args.imageSha256,
        updatedAt: new Date(),
      })
      .where(eq(teacherRecords.id, args.recordId));
    return;
  }

  await db
    .update(teacherRecords)
    .set({
      imageFilename: args.imageFilename,
      imageStoragePath: args.imageStoragePath,
      imageSha256: args.imageSha256,
      updatedAt: new Date(),
    })
    .where(eq(teacherRecords.id, args.recordId));
}

export interface AdminSummary {
  records: number;
  linkedStaff: number;
  totalStaff: number;
  developmentHours: number;
  currentFiscalYear: number;
}

export async function summary(): Promise<AdminSummary> {
  const now = new Date();
  const currentFiscalYear = fiscalYear(now.toISOString().slice(0, 10));

  const [counts] = await db
    .select({
      records: sql<number>`count(*)::int`,
      hours: sql<number>`coalesce(sum(${teacherRecords.hours}) filter (
        where ${teacherRecords.fiscalYear} = ${currentFiscalYear}
      ), 0)::int`,
    })
    .from(teacherRecords);

  const [staffCounts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      linked: sql<number>`count(${staffLineAccounts.lineUserId})::int`,
    })
    .from(staff)
    .leftJoin(staffLineAccounts, eq(staffLineAccounts.staffId, staff.id));

  return {
    records: counts?.records ?? 0,
    developmentHours: counts?.hours ?? 0,
    totalStaff: staffCounts?.total ?? 0,
    linkedStaff: staffCounts?.linked ?? 0,
    currentFiscalYear,
  };
}
