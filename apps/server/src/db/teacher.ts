import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "./client.js";
import { RECORD_TYPES, recordTypeShort } from "./record-types.js";
import { fiscalYear, thaiDate } from "./records.js";
import {
  recordEdits,
  recordKinds,
  staff,
  teacherRecords,
  travelOrders,
} from "./schema.js";

/**
 * การเข้าถึงข้อมูลสำหรับหน้าของครู (LIFF)
 *
 * ทุกฟังก์ชันในไฟล์นี้รับ staffId เป็นพารามิเตอร์แรกและใส่ไว้ใน where เสมอ
 * — ไม่มีทางเรียกให้คืนของคนอื่นได้แม้เผลอส่ง id ของรายการที่ไม่ใช่ของตัวเองมา
 *
 * แยกจาก db/admin.ts ด้วยเหตุผลเดียวกับที่ที่นั่นแยกจาก db/records.ts:
 * คำสั่งที่ไม่กรองเจ้าของกับคำสั่งที่กรอง ต้องอยู่คนละไฟล์ ไม่ให้หยิบผิดตัว
 */

const ownerName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

/** ช่องที่ครูแก้เองได้ — เจ้าของและชื่อบนใบไม่อยู่ในนี้โดยตั้งใจ */
export interface EditableFields {
  kindId?: number;
  title?: string;
  organizer?: string | null;
  venue?: string | null;
  startDate?: string;
  endDate?: string | null;
  hours?: number | null;
}

/** ชื่อช่องภาษาไทยสำหรับบันทึกประวัติ — ครูอ่านประวัติของตัวเอง ไม่ใช่ชื่อคอลัมน์ */
const FIELD_LABELS: Record<keyof EditableFields, string> = {
  kindId: "ประเภท",
  title: "เรื่อง",
  organizer: "หน่วยงานที่จัด",
  venue: "สถานที่",
  startDate: "วันที่เริ่ม",
  endDate: "ถึงวันที่",
  hours: "จำนวนชั่วโมง",
};

export interface MyRecord {
  id: string;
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
  imageFilename: string | null;
  extraDriveViewUrl: string | null;
  extraImageFilename: string | null;
  /** มีค่า = รายการนี้มาจากคำสั่งไปราชการ ครูแก้รายละเอียดเองไม่ได้ */
  travelOrderId: number | null;
  /** เลขที่คำสั่งในรูปแบบที่ครูอ่าน เช่น 128/2569 */
  orderRef: string | null;
  /** ชื่อคนที่ส่งเข้ามา เมื่อไม่ใช่เจ้าของเอง — null = ส่งเอง */
  submittedByName: string | null;
  createdAt: Date;
}

function baseSelect() {
  return db
    .select({
      id: teacherRecords.id,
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
      imageFilename: teacherRecords.imageFilename,
      extraDriveViewUrl: teacherRecords.extraDriveViewUrl,
      extraImageFilename: teacherRecords.extraImageFilename,
      travelOrderId: teacherRecords.travelOrderId,
      orderRef: sql<string | null>`case when ${travelOrders.id} is null then null
        else ${travelOrders.orderNo} || '/' || ${travelOrders.orderYear} end`,
      staffId: teacherRecords.staffId,
      submittedByStaffId: teacherRecords.submittedByStaffId,
      createdAt: teacherRecords.createdAt,
    })
    .from(teacherRecords)
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    .leftJoin(travelOrders, eq(travelOrders.id, teacherRecords.travelOrderId));
}

/**
 * เติมชื่อคนส่ง — query แยกด้วยเหตุผลเดียวกับ db/admin.ts
 * (join ตาราง staff ซ้ำสองครั้งใน Drizzle ทำให้ชื่อคอลัมน์ชนกัน)
 */
async function withSubmitterNames<
  T extends { staffId: number; submittedByStaffId: number | null },
>(rows: T[]): Promise<Array<Omit<T, "staffId" | "submittedByStaffId"> & { submittedByName: string | null }>> {
  const ids = [
    ...new Set(
      rows
        .filter((row) => row.submittedByStaffId !== null && row.submittedByStaffId !== row.staffId)
        .map((row) => row.submittedByStaffId as number),
    ),
  ];

  const names = new Map<number, string>();
  if (ids.length > 0) {
    const people = await db
      .select({ id: staff.id, name: ownerName })
      .from(staff)
      .where(inArray(staff.id, ids));
    for (const person of people) names.set(person.id, person.name);
  }

  return rows.map((row) => {
    const { staffId, submittedByStaffId, ...rest } = row;
    return {
      ...rest,
      submittedByName:
        submittedByStaffId !== null && submittedByStaffId !== staffId
          ? names.get(submittedByStaffId) ?? null
          : null,
    };
  });
}

/** ผลงานที่ "ชื่อเราเป็นเจ้าของ" ในปีงบที่เลือก ไม่ว่าใครจะเป็นคนส่งเข้ามา */
export async function listMyRecords(
  staffId: number,
  year: number,
): Promise<MyRecord[]> {
  const rows = await baseSelect()
    .where(
      and(eq(teacherRecords.staffId, staffId), eq(teacherRecords.fiscalYear, year)),
    )
    .orderBy(desc(teacherRecords.startDate), desc(teacherRecords.createdAt));
  return withSubmitterNames(rows);
}

export async function getMyRecord(
  staffId: number,
  id: string,
): Promise<MyRecord | undefined> {
  const rows = await baseSelect().where(
    and(eq(teacherRecords.id, id), eq(teacherRecords.staffId, staffId)),
  );
  const [record] = await withSubmitterNames(rows);
  return record;
}

/**
 * อ่านรายการโดย **ไม่กรองเจ้าของ** — ใช้ได้เฉพาะผู้ดูแลที่ระบุไว้ใน TEACHER_ADMIN_STAFF_IDS
 * ตั้งชื่อให้อ่านแล้วสะดุด เพราะทุกฟังก์ชันอื่นในไฟล์นี้กรองเจ้าของเสมอ
 */
export async function getRecordAnyOwner(id: string): Promise<MyRecord | undefined> {
  const rows = await baseSelect().where(eq(teacherRecords.id, id));
  const [record] = await withSubmitterNames(rows);
  return record;
}

/**
 * รายชื่อครูที่ยังทำงานอยู่ — ตัวเลือก "ดูของใคร" ของผู้ดูแล
 * เรียงชื่อไทยก่อน ต่างชาติล่างสุด ด้วยเหตุผลเดียวกับหน้าทะเบียนบุคลากร
 */
export async function listActiveStaff(): Promise<
  Array<{ id: number; name: string }>
> {
  return db
    .select({ id: staff.id, name: ownerName })
    .from(staff)
    .where(eq(staff.isActive, true))
    .orderBy(sql`(${staff.firstName} ~ '[ก-๙]') DESC`, staff.firstName, staff.lastName);
}

/** ปีงบที่ครูคนนี้มีผลงานอยู่ — ใหม่ก่อน ใช้ทำตัวเลือกปีบนหน้าเว็บ */
export async function myFiscalYears(staffId: number): Promise<number[]> {
  const rows = await db
    .selectDistinct({ year: teacherRecords.fiscalYear })
    .from(teacherRecords)
    .where(eq(teacherRecords.staffId, staffId))
    .orderBy(desc(teacherRecords.fiscalYear));
  return rows.map((row) => row.year);
}

export interface MySummary {
  records: number;
  /** ชั่วโมงนับเฉพาะหมวดที่ countsHours (ตอนนี้คือสายพัฒนาตนเอง) */
  hours: number;
  /** จำนวนรายการแยกตามหมวด — คีย์คือ id ของหมวดใน RECORD_TYPES */
  byType: Record<string, number>;
}

export async function summarizeMine(
  staffId: number,
  year: number,
): Promise<MySummary> {
  const rows = await db
    .select({
      recordType: recordKinds.recordType,
      count: sql<number>`count(*)::int`,
      hours: sql<number>`coalesce(sum(${teacherRecords.hours}), 0)::int`,
    })
    .from(teacherRecords)
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    .where(
      and(eq(teacherRecords.staffId, staffId), eq(teacherRecords.fiscalYear, year)),
    )
    .groupBy(recordKinds.recordType);

  // ตั้งต้นทุกหมวดเป็นศูนย์ เพื่อให้หน้าเว็บวาด chip ครบทุกหมวดแม้ปีนั้นยังไม่มีรายการ
  const byType: Record<string, number> = Object.fromEntries(
    RECORD_TYPES.map((type) => [type.id, 0]),
  );

  let records = 0;
  let hours = 0;
  for (const row of rows) {
    byType[row.recordType] = row.count;
    records += row.count;
    const info = RECORD_TYPES.find((type) => type.id === row.recordType);
    if (info?.countsHours) hours += row.hours;
  }

  return { records, hours, byType };
}

export interface EditLogRow {
  action: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: Date;
  byName: string;
}

export async function listRecordEdits(recordId: string): Promise<EditLogRow[]> {
  return db
    .select({
      action: recordEdits.action,
      field: recordEdits.field,
      oldValue: recordEdits.oldValue,
      newValue: recordEdits.newValue,
      createdAt: recordEdits.createdAt,
      byName: ownerName,
    })
    .from(recordEdits)
    .innerJoin(staff, eq(staff.id, recordEdits.staffId))
    .where(eq(recordEdits.recordId, recordId))
    .orderBy(desc(recordEdits.createdAt))
    .limit(50);
}

export async function logEdit(args: {
  recordId: string;
  staffId: number;
  action: "update" | "image" | "delete";
  field?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
}): Promise<void> {
  await db.insert(recordEdits).values({
    recordId: args.recordId,
    staffId: args.staffId,
    action: args.action,
    field: args.field ?? null,
    oldValue: args.oldValue ?? null,
    newValue: args.newValue ?? null,
  });
}

/** ค่าที่จะเก็บลงประวัติ — เก็บเป็นข้อความที่ครูอ่านรู้เรื่อง ไม่ใช่ id */
async function readable(
  field: keyof EditableFields,
  value: unknown,
): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  // วันที่ในประวัติต้องเป็น พ.ศ. เหมือนทุกที่ที่ครูเห็น ไม่ใช่ ค.ศ. ที่ฐานข้อมูลเก็บ
  if (field === "startDate" || field === "endDate") return thaiDate(String(value));
  if (field === "kindId") {
    const [kind] = await db
      .select({ name: recordKinds.name, type: recordKinds.recordType })
      .from(recordKinds)
      .where(eq(recordKinds.id, Number(value)));
    if (!kind) return String(value);
    return `${recordTypeShort(kind.type)} · ${kind.name}`;
  }
  return String(value);
}

export interface UpdateResult {
  ok: boolean;
  /** จำนวนช่องที่เปลี่ยนจริง — เท่ากับ 0 แปลว่ากดบันทึกโดยไม่ได้แก้อะไร */
  changed: number;
}

/**
 * แก้ผลงานของตัวเอง พร้อมบันทึกประวัติทีละช่อง
 *
 * เทียบค่าเดิมก่อนเขียนเสมอ — ถ้าเขียนทั้งก้อนแล้วค่อยบันทึกว่า "แก้แล้ว"
 * ประวัติจะเต็มไปด้วยรายการที่ค่าไม่ได้เปลี่ยน จนหาของจริงไม่เจอ
 */
export async function updateMyRecord(args: {
  /** เจ้าของที่ต้องตรงกัน — undefined = ผู้ดูแล ไม่กรองเจ้าของ */
  ownerId: number | undefined;
  /** คนที่กดแก้จริง ๆ — ตัวที่ลงในประวัติ ไม่ใช่เจ้าของรายการ */
  actorId: number;
  id: string;
  fields: EditableFields;
}): Promise<UpdateResult> {
  const current =
    args.ownerId === undefined
      ? await getRecordAnyOwner(args.id)
      : await getMyRecord(args.ownerId, args.id);
  if (!current) return { ok: false, changed: 0 };

  const before: Record<string, unknown> = {
    kindId: current.kindId,
    title: current.title,
    organizer: current.organizer,
    venue: current.venue,
    startDate: current.startDate,
    endDate: current.endDate,
    hours: current.hours,
  };

  const changes: Array<{ field: keyof EditableFields; from: unknown; to: unknown }> = [];
  const values: Record<string, unknown> = {};

  for (const [key, next] of Object.entries(args.fields) as Array<
    [keyof EditableFields, unknown]
  >) {
    if (next === undefined) continue;
    const previous = before[key] ?? null;
    const normalized = next === "" ? null : next;
    if (String(previous ?? "") === String(normalized ?? "")) continue;
    values[key] = normalized;
    changes.push({ field: key, from: previous, to: normalized });
  }

  if (changes.length === 0) return { ok: true, changed: 0 };

  values.updatedAt = new Date();
  // แก้วันที่เริ่มแล้วปีงบต้องขยับตาม ไม่งั้นรายการหลุดไปอยู่คนละปีกับที่ครูเห็น
  if (typeof values.startDate === "string") {
    values.fiscalYear = fiscalYear(values.startDate);
  }

  await db
    .update(teacherRecords)
    .set(values)
    .where(
      args.ownerId === undefined
        ? eq(teacherRecords.id, args.id)
        : and(
            eq(teacherRecords.id, args.id),
            eq(teacherRecords.staffId, args.ownerId),
          ),
    );

  for (const change of changes) {
    await logEdit({
      recordId: args.id,
      staffId: args.actorId,
      action: "update",
      field: FIELD_LABELS[change.field],
      oldValue: await readable(change.field, change.from),
      newValue: await readable(change.field, change.to),
    });
  }

  return { ok: true, changed: changes.length };
}
