import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "./client.js";
import { fiscalYear } from "./records.js";
import {
  recordKinds,
  staff,
  teacherRecords,
  travelOrders,
  travelOrderStaff,
} from "./schema.js";

/**
 * คำสั่งไปราชการ และรายงานที่ผูกกับคำสั่ง
 *
 * กติกาข้อเดียวที่ทั้งไฟล์นี้ยึด: **รายละเอียดงานเป็นของคำสั่ง ไม่ใช่ของรายการ**
 * ครูสิบคนในคำสั่งเดียวกันมีรายการคนละแถว (เพื่อให้เข้าโปรไฟล์ของแต่ละคนได้จริง)
 * แต่ชื่อเรื่อง สถานที่ วันที่ มาจากแถวคำสั่งแถวเดียว
 *
 * แถวรายการยังเก็บสำเนาไว้ในคอลัมน์ของตัวเองด้วย เพราะรายงานและการค้นหาทั้งระบบ
 * อ่านจากคอลัมน์เหล่านั้น — แต่**เขียนได้ทางเดียวเท่านั้นคือผ่าน syncOrderToRecords**
 * ห้ามแก้สำเนาโดยตรง ไม่งั้นจะกลายเป็นความจริงสองชุดที่ไม่ตรงกัน
 */

const ownerName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

export interface TravelOrderRow {
  id: number;
  orderNo: string;
  orderYear: number;
  title: string | null;
  venue: string | null;
  organizer: string | null;
  startDate: string | null;
  endDate: string | null;
  note: string | null;
  isDraft: boolean;
}

export interface TravelOrderWithStaff extends TravelOrderRow {
  staff: Array<{ id: number; name: string }>;
  /** จำนวนรายการที่ผูกกับคำสั่งนี้ */
  recordCount: number;
}

export async function findOrder(
  orderNo: string,
  orderYear: number,
): Promise<TravelOrderWithStaff | undefined> {
  const [row] = await db
    .select()
    .from(travelOrders)
    .where(
      and(
        eq(travelOrders.orderNo, orderNo.trim()),
        eq(travelOrders.orderYear, orderYear),
      ),
    );
  if (!row) return undefined;
  return withDetail(row);
}

export async function getOrder(id: number): Promise<TravelOrderWithStaff | undefined> {
  const [row] = await db.select().from(travelOrders).where(eq(travelOrders.id, id));
  return row ? withDetail(row) : undefined;
}

async function withDetail(row: TravelOrderRow): Promise<TravelOrderWithStaff> {
  const people = await db
    .select({ id: staff.id, name: ownerName })
    .from(travelOrderStaff)
    .innerJoin(staff, eq(staff.id, travelOrderStaff.staffId))
    .where(eq(travelOrderStaff.orderId, row.id))
    .orderBy(asc(staff.firstName));

  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherRecords)
    .where(eq(teacherRecords.travelOrderId, row.id));

  return { ...row, staff: people, recordCount: count?.n ?? 0 };
}

export async function listOrders(search?: string): Promise<TravelOrderWithStaff[]> {
  const rows = await db
    .select()
    .from(travelOrders)
    .orderBy(desc(travelOrders.orderYear), desc(travelOrders.id))
    .limit(200);

  const term = search?.trim().toLowerCase();
  const filtered = term
    ? rows.filter((row) =>
        `${row.orderNo}/${row.orderYear} ${row.title ?? ""} ${row.venue ?? ""}`
          .toLowerCase()
          .includes(term),
      )
    : rows;

  return Promise.all(filtered.map((row) => withDetail(row)));
}

export interface OrderFields {
  title?: string | null;
  venue?: string | null;
  organizer?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  note?: string | null;
  isDraft?: boolean;
}

/**
 * หาคำสั่งตามเลขที่ ถ้ายังไม่มีให้สร้างค้างไว้เป็นร่าง
 *
 * เจตนา: ครูกรอกเลขคำสั่งที่ผู้ดูแลยังไม่ได้บันทึกได้ ไม่ต้องหยุดรอ
 * แถวที่เกิดจากทางนี้ติดธง is_draft ไว้ ผู้ดูแลจึงเห็นว่าอันไหนยังไม่ผ่านตา
 */
export async function ensureOrder(args: {
  orderNo: string;
  orderYear: number;
  fields?: OrderFields;
  createdByStaffId?: number;
}): Promise<TravelOrderWithStaff> {
  const existing = await findOrder(args.orderNo, args.orderYear);
  if (existing) return existing;

  const [created] = await db
    .insert(travelOrders)
    .values({
      orderNo: args.orderNo.trim(),
      orderYear: args.orderYear,
      title: args.fields?.title ?? null,
      venue: args.fields?.venue ?? null,
      organizer: args.fields?.organizer ?? null,
      startDate: args.fields?.startDate ?? null,
      endDate: args.fields?.endDate ?? null,
      note: args.fields?.note ?? null,
      isDraft: args.fields?.isDraft ?? true,
      createdByStaffId: args.createdByStaffId ?? null,
    })
    .returning();

  if (!created) throw new Error("สร้างคำสั่งไปราชการไม่สำเร็จ");
  return withDetail(created);
}

/**
 * แก้รายละเอียดคำสั่ง แล้วดันค่าใหม่ลงทุกรายการที่ผูกอยู่ในคำสั่งเดียวกัน
 *
 * นี่คือจุดที่ทำให้ "แก้ทีเดียวเปลี่ยนทุกคน" เป็นจริง — และเป็นจุดเดียวที่แก้สำเนาได้
 */
export async function updateOrder(id: number, fields: OrderFields): Promise<boolean> {
  const values: Record<string, unknown> = { updatedAt: new Date() };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) values[key] = value;
  }

  const updated = await db
    .update(travelOrders)
    .set(values)
    .where(eq(travelOrders.id, id))
    .returning({ id: travelOrders.id });
  if (updated.length === 0) return false;

  await syncOrderToRecords(id);
  return true;
}

/**
 * ดันรายละเอียดของคำสั่งลงแถวรายการที่ผูกอยู่ — **เฉพาะหมวด "อื่นๆ" เท่านั้น**
 *
 * รายการหมวดพัฒนาตนเอง/รางวัล ผูกเลขคำสั่งไว้ได้เหมือนกัน แต่เป็นการอ้างอิงเฉย ๆ
 * ถ้าทับด้วย ชื่อเรื่องบนเกียรติบัตร ("อบรมเชิงปฏิบัติการ…") จะถูกแทนที่ด้วย
 * ชื่อเรื่องในคำสั่ง ("ไปราชการเพื่อ…") ซึ่งไม่ใช่ผลงานที่ครูได้รับ
 */
export async function syncOrderToRecords(orderId: number): Promise<void> {
  const [order] = await db
    .select()
    .from(travelOrders)
    .where(eq(travelOrders.id, orderId));
  if (!order || !order.startDate) return;

  const driven = await db
    .select({ id: teacherRecords.id })
    .from(teacherRecords)
    .innerJoin(recordKinds, eq(recordKinds.id, teacherRecords.kindId))
    .where(
      and(
        eq(teacherRecords.travelOrderId, orderId),
        eq(recordKinds.recordType, "other"),
      ),
    );
  if (driven.length === 0) return;

  await db
    .update(teacherRecords)
    .set({
      title: order.title ?? `ไปราชการตามคำสั่งที่ ${order.orderNo}/${order.orderYear}`,
      venue: order.venue,
      organizer: order.organizer,
      startDate: order.startDate,
      endDate: order.endDate,
      fiscalYear: fiscalYear(order.startDate),
      updatedAt: new Date(),
    })
    .where(inArray(teacherRecords.id, driven.map((row) => row.id)));
}

/** ตั้งรายชื่อผู้ไปในคำสั่ง (ทับของเดิมทั้งชุด) */
export async function setOrderStaff(orderId: number, staffIds: number[]): Promise<void> {
  await db.delete(travelOrderStaff).where(eq(travelOrderStaff.orderId, orderId));
  const unique = [...new Set(staffIds)];
  if (unique.length === 0) return;
  await db
    .insert(travelOrderStaff)
    .values(unique.map((staffId) => ({ orderId, staffId })))
    .onConflictDoNothing();
}

export interface GroupRecordArgs {
  orderId: number;
  kindId: number;
  /** ทุกคนที่ต้องมีรายการ — รวมคนที่กรอกเองด้วยถ้าเขาไปด้วย */
  staffIds: number[];
  submittedByStaffId: number;
  /** ครูรายงานเองด้วยภาพกิจกรรม — ผู้ดูแลบันทึกจากคำสั่งไม่ต้องส่งมา */
  isCertificate?: boolean;
}

/**
 * สร้างรายการให้ทุกคนในคำสั่ง คนละแถว
 *
 * แยกแถวเพราะรายงานของโรงเรียนนับ "ต่อคน" — ถ้าเก็บแถวเดียวแล้วแปะรายชื่อไว้ข้างใน
 * ครูคนอื่นจะไม่มีผลงานนี้ในโปรไฟล์ตัวเอง และตัวเลขสรุปรายคนจะขาดไปทันที
 *
 * คนที่มีรายการในคำสั่งนี้อยู่แล้วจะถูกข้าม เรียกซ้ำได้ไม่สร้างซ้ำ
 */
export async function createGroupRecords(args: GroupRecordArgs): Promise<number> {
  const order = await getOrder(args.orderId);
  if (!order) throw new Error("ไม่พบคำสั่งไปราชการ");
  if (!order.startDate) throw new Error("คำสั่งนี้ยังไม่มีวันที่ ระบุวันที่ก่อนจึงจะบันทึกได้");

  const already = await db
    .select({ staffId: teacherRecords.staffId })
    .from(teacherRecords)
    .where(eq(teacherRecords.travelOrderId, args.orderId));
  const have = new Set(already.map((row) => row.staffId));

  const missing = [...new Set(args.staffIds)].filter((id) => !have.has(id));
  if (missing.length === 0) return 0;

  await db.insert(teacherRecords).values(
    missing.map((staffId) => ({
      staffId,
      submittedByStaffId: args.submittedByStaffId,
      kindId: args.kindId,
      title: order.title ?? `ไปราชการตามคำสั่งที่ ${order.orderNo}/${order.orderYear}`,
      venue: order.venue,
      organizer: order.organizer,
      startDate: order.startDate as string,
      endDate: order.endDate,
      fiscalYear: fiscalYear(order.startDate as string),
      travelOrderId: args.orderId,
      isCertificate: args.isCertificate ?? true,
    })),
  );

  return missing.length;
}

/**
 * ถอดคนออกจากคำสั่ง — ลบรายการของคนนั้นด้วย
 *
 * คืน id ของรายการที่ถูกลบ ให้ผู้เรียกไปเก็บกวาดไฟล์บน Drive ต่อ
 * (ชั้นฐานข้อมูลไม่ยุ่งกับบริการภายนอก ตามแบบเดียวกับ records/remove.ts)
 */
export async function removeOrderStaff(
  orderId: number,
  staffId: number,
): Promise<Array<{ id: string; driveFileId: string | null; extraDriveFileId: string | null }>> {
  await db
    .delete(travelOrderStaff)
    .where(
      and(
        eq(travelOrderStaff.orderId, orderId),
        eq(travelOrderStaff.staffId, staffId),
      ),
    );

  return db
    .delete(teacherRecords)
    .where(
      and(
        eq(teacherRecords.travelOrderId, orderId),
        eq(teacherRecords.staffId, staffId),
      ),
    )
    .returning({
      id: teacherRecords.id,
      driveFileId: teacherRecords.driveFileId,
      extraDriveFileId: teacherRecords.extraDriveFileId,
    });
}

/** ชื่อครูจากรหัส — ใช้ตอนแสดงแคปซูลรายชื่อในฟอร์ม */
export async function staffNames(
  ids: number[],
): Promise<Array<{ id: number; name: string }>> {
  if (ids.length === 0) return [];
  return db
    .select({ id: staff.id, name: ownerName })
    .from(staff)
    .where(inArray(staff.id, ids))
    .orderBy(asc(staff.firstName));
}

/** id ของรายการทั้งหมดที่ผูกกับคำสั่งนี้ */
export async function recordsOfOrder(orderId: number): Promise<string[]> {
  const rows = await db
    .select({ id: teacherRecords.id })
    .from(teacherRecords)
    .where(eq(teacherRecords.travelOrderId, orderId));
  return rows.map((row) => row.id);
}

/**
 * รายการของครูคนหนึ่งในคำสั่งนี้
 *
 * ครูรายงานไปราชการแล้วต้องแนบภาพต่อทันที ซึ่งต้องรู้ว่า "ใบของตัวเอง" คือใบไหน
 * ในบรรดาใบที่เพิ่งสร้างให้ทุกคนพร้อมกัน — จะแนบภาพไปติดใบของเพื่อนไม่ได้
 */
export async function recordOfOrderForStaff(
  orderId: number,
  staffId: number,
): Promise<string | undefined> {
  const [row] = await db
    .select({ id: teacherRecords.id })
    .from(teacherRecords)
    .where(
      and(
        eq(teacherRecords.travelOrderId, orderId),
        eq(teacherRecords.staffId, staffId),
      ),
    )
    .limit(1);
  return row?.id;
}

export async function deleteOrder(id: number): Promise<boolean> {
  const [row] = await db
    .delete(travelOrders)
    .where(eq(travelOrders.id, id))
    .returning({ id: travelOrders.id });
  return Boolean(row);
}
