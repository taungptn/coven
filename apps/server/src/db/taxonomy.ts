import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";

import { db } from "./client.js";
import { arabicDigits } from "./text.js";
import {
  eventTags,
  events,
  organizers,
  recordKinds,
  recordOrganizers,
  recordTags,
  staff,
  tags,
  teacherRecords,
} from "./schema.js";

/**
 * บัญชีคำที่ใช้ร่วมกันทั้งระบบ — หน่วยงาน · ชื่องาน · ชนิดกิจกรรม
 *
 * ทั้งสามอย่างมีลักษณะเดียวกันคือ "รายการคำที่โตขึ้นเรื่อย ๆ ตามการใช้งานจริง"
 * จึงต้องเพิ่มได้เองโดยไม่ต้องเขียน migration และแก้ชื่อทีหลังได้โดยไม่กระทบข้อมูลเก่า
 * (แก้ชื่อแล้วทุกผลงานที่อ้างถึงเปลี่ยนตาม เพราะผูกกันด้วย id ไม่ใช่ข้อความ)
 */

/** หาหรือสร้าง — ใช้ตอน agent ส่งชื่อหน่วยงานที่ยังไม่เคยมีเข้ามา */
export async function ensureOrganizers(names: string[]): Promise<number[]> {
  const clean = [
    ...new Set(names.map((n) => arabicDigits(n.trim())).filter((n) => n.length > 0)),
  ];
  if (clean.length === 0) return [];

  await db
    .insert(organizers)
    .values(clean.map((name) => ({ name })))
    .onConflictDoNothing();

  const rows = await db
    .select({ id: organizers.id, name: organizers.name })
    .from(organizers)
    .where(inArray(organizers.name, clean));
  return rows.map((row) => row.id);
}

export async function ensureEvent(name: string | null): Promise<number | null> {
  const clean = name ? arabicDigits(name.trim()) : undefined;
  if (!clean) return null;

  await db.insert(events).values({ name: clean }).onConflictDoNothing();
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.name, clean))
    .limit(1);
  return row?.id ?? null;
}

export async function setRecordEvent(
  recordId: string,
  eventId: number | null,
): Promise<void> {
  await db
    .update(teacherRecords)
    .set({ eventId })
    .where(eq(teacherRecords.id, recordId));
}

export async function setRecordOrganizers(
  recordId: string,
  organizerIds: number[],
): Promise<void> {
  await db.delete(recordOrganizers).where(eq(recordOrganizers.recordId, recordId));
  if (organizerIds.length === 0) return;
  await db
    .insert(recordOrganizers)
    .values(organizerIds.map((organizerId) => ({ recordId, organizerId })))
    .onConflictDoNothing();
}

/** หน่วยงานของผลงานหลายรายการพร้อมกัน — เลี่ยง query ต่อแถว */
export async function organizersForRecords(
  recordIds: string[],
): Promise<Map<string, string[]>> {
  const byRecord = new Map<string, string[]>();
  if (recordIds.length === 0) return byRecord;

  const rows = await db
    .select({ recordId: recordOrganizers.recordId, name: organizers.name })
    .from(recordOrganizers)
    .innerJoin(organizers, eq(organizers.id, recordOrganizers.organizerId))
    .where(inArray(recordOrganizers.recordId, recordIds))
    .orderBy(asc(organizers.name));

  for (const row of rows) {
    const list = byRecord.get(row.recordId) ?? [];
    list.push(row.name);
    byRecord.set(row.recordId, list);
  }
  return byRecord;
}

export interface TaxonomyItem {
  id: number;
  name: string;
  /** จำนวนผลงานที่อ้างถึง — ใช้เตือนก่อนลบ */
  useCount: number;
}

/**
 * นับจำนวนการใช้งานด้วย left join + group by
 *
 * ไม่ใช้ subquery แบบ sql`(select count(*) ... )` เพราะ Drizzle แปลชื่อคอลัมน์
 * ในนั้นเพี้ยนจนเทียบ integer กับ uuid — พังตอนรันเท่านั้น typecheck จับไม่ได้
 */
export async function listOrganizers(): Promise<TaxonomyItem[]> {
  const rows = await db
    .select({
      id: organizers.id,
      name: organizers.name,
      useCount: sql<number>`count(${recordOrganizers.recordId})::int`,
    })
    .from(organizers)
    .leftJoin(recordOrganizers, eq(recordOrganizers.organizerId, organizers.id))
    .groupBy(organizers.id, organizers.name)
    .orderBy(asc(organizers.name));
  return rows;
}

export interface EventItem extends TaxonomyItem {
  /** แท็กของงานนี้ เก็บโดยไม่มี # นำหน้า */
  tags: string[];
}

export async function listEvents(): Promise<EventItem[]> {
  const rows = await db
    .select({
      id: events.id,
      name: events.name,
      useCount: sql<number>`count(distinct ${teacherRecords.id})::int`,
      // array_agg คืน [null] เมื่อไม่มีแท็ก จึงต้องกรอง null ทิ้งฝั่ง SQL
      tags: sql<
        string[] | null
      >`array_remove(array_agg(distinct ${tags.name}), null)`,
    })
    .from(events)
    .leftJoin(teacherRecords, eq(teacherRecords.eventId, events.id))
    .leftJoin(eventTags, eq(eventTags.eventId, events.id))
    .leftJoin(tags, eq(tags.id, eventTags.tagId))
    .groupBy(events.id, events.name)
    .orderBy(asc(events.name));
  return rows.map((row) => ({ ...row, tags: row.tags ?? [] }));
}

/**
 * ทำความสะอาดแท็กที่พิมพ์เข้ามา
 *
 * รับได้ทั้ง "#ภาษา #เทคโนโลยี" ในช่องเดียว และรายการที่แยกมาแล้ว
 * # เป็นเรื่องการแสดงผล ไม่เก็บลงฐาน — ไม่งั้น "ภาษา" กับ "#ภาษา" จะเป็นคนละแท็ก
 */
export function parseTagNames(input: string[] | string): string[] {
  const raw = Array.isArray(input) ? input : [input];
  const cleaned = raw
    .flatMap((piece) => piece.split(/[\s,]+/))
    .map((piece) => arabicDigits(piece.replace(/^#+/, "").trim()))
    .filter((piece) => piece.length > 0 && piece.length <= 60);
  // ตัดซ้ำแบบไม่สนตัวพิมพ์ ให้ตรงกับ unique index บน lower(name)
  const seen = new Map<string, string>();
  for (const name of cleaned) {
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

/** หาหรือสร้างแท็ก — เทียบแบบไม่สนตัวพิมพ์ ให้ตรงกับ unique index */
export async function ensureTags(names: string[]): Promise<number[]> {
  const wanted = parseTagNames(names);
  if (wanted.length === 0) return [];

  const lowered = wanted.map((name) => name.toLowerCase());
  // ต้องใช้ inArray ไม่ใช่ sql`= any(${lowered})` — Drizzle คลี่อาร์เรย์เป็น ($1, $2)
  // ซึ่งเป็น row constructor ไม่ใช่ array ของ Postgres แล้วพังตอนรันเท่านั้น
  const existing = await db
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(inArray(sql`lower(${tags.name})`, lowered));

  const byLower = new Map(existing.map((row) => [row.name.toLowerCase(), row.id]));
  const missing = wanted.filter((name) => !byLower.has(name.toLowerCase()));

  if (missing.length > 0) {
    const inserted = await db
      .insert(tags)
      .values(missing.map((name) => ({ name })))
      .onConflictDoNothing()
      .returning({ id: tags.id, name: tags.name });
    for (const row of inserted) byLower.set(row.name.toLowerCase(), row.id);
  }

  return wanted
    .map((name) => byLower.get(name.toLowerCase()))
    .filter((id): id is number => id !== undefined);
}

/** ตั้งชุดแท็กของงานให้เป็นรายการนี้พอดี — ที่ไม่อยู่ในรายการถูกถอดออก */
export async function setEventTags(
  eventId: number,
  names: string[],
): Promise<string[]> {
  const tagIds = await ensureTags(names);
  await db.delete(eventTags).where(eq(eventTags.eventId, eventId));
  if (tagIds.length > 0) {
    await db
      .insert(eventTags)
      .values(tagIds.map((tagId) => ({ eventId, tagId })))
      .onConflictDoNothing();
  }
  return parseTagNames(names);
}

/** ตั้งชุดแท็กของผลงานให้เป็นรายการนี้พอดี — แนวเดียวกับ setEventTags */
export async function setRecordTags(
  recordId: string,
  names: string[],
): Promise<string[]> {
  const tagIds = await ensureTags(names);
  await db.delete(recordTags).where(eq(recordTags.recordId, recordId));
  if (tagIds.length > 0) {
    await db
      .insert(recordTags)
      .values(tagIds.map((tagId) => ({ recordId, tagId })))
      .onConflictDoNothing();
  }
  return parseTagNames(names);
}

/** แท็กที่ติดกับผลงานโดยตรง (ไม่รวมที่ตกทอดจากงาน) */
export async function tagsForRecords(
  recordIds: string[],
): Promise<Map<string, string[]>> {
  const byRecord = new Map<string, string[]>();
  if (recordIds.length === 0) return byRecord;

  const rows = await db
    .select({ recordId: recordTags.recordId, name: tags.name })
    .from(recordTags)
    .innerJoin(tags, eq(tags.id, recordTags.tagId))
    .where(inArray(recordTags.recordId, recordIds))
    .orderBy(asc(tags.name));

  for (const row of rows) {
    byRecord.set(row.recordId, [...(byRecord.get(row.recordId) ?? []), row.name]);
  }
  return byRecord;
}

/** แท็กของงาน — ใช้แสดงว่าผลงานในงานนั้นได้แท็กอะไรตกทอดมาบ้าง */
export async function tagsForEvents(
  eventIds: number[],
): Promise<Map<number, string[]>> {
  const byEvent = new Map<number, string[]>();
  if (eventIds.length === 0) return byEvent;

  const rows = await db
    .select({ eventId: eventTags.eventId, name: tags.name })
    .from(eventTags)
    .innerJoin(tags, eq(tags.id, eventTags.tagId))
    .where(inArray(eventTags.eventId, eventIds))
    .orderBy(asc(tags.name));

  for (const row of rows) {
    byEvent.set(row.eventId, [...(byEvent.get(row.eventId) ?? []), row.name]);
  }
  return byEvent;
}

export interface TagItem extends TaxonomyItem {
  /** จำนวนงานที่ติดแท็กนี้ */
  eventCount: number;
  /** จำนวนผลงานที่ติดแท็กนี้โดยตรง */
  recordCount: number;
}

/**
 * แท็กทั้งหมดที่เคยใช้ พร้อมจำนวนที่ติดอยู่ — ใช้เป็นตัวเลือกในหน้าเว็บ
 *
 * นับสองทางแยกกันด้วย subquery ไม่ join สองตารางพร้อมกัน — join คู่แล้ว
 * แถวจะคูณกัน (แท็กที่ติด 2 งานและ 3 ผลงานจะนับได้ 6) ตัวเลขเพี้ยนแบบเงียบ ๆ
 */
export async function listTags(): Promise<TagItem[]> {
  const rows = await db
    .select({
      id: tags.id,
      name: tags.name,
      eventCount: sql<number>`(select count(*) from event_tags where event_tags.tag_id = ${tags.id})::int`,
      recordCount: sql<number>`(select count(*) from record_tags where record_tags.tag_id = ${tags.id})::int`,
    })
    .from(tags)
    .orderBy(asc(tags.name));
  return rows.map((row) => ({
    ...row,
    useCount: row.eventCount + row.recordCount,
  }));
}

export interface KindItem extends TaxonomyItem {
  recordType: string;
  sort: number;
}

export async function listKindsWithUse(): Promise<KindItem[]> {
  return db
    .select({
      id: recordKinds.id,
      name: recordKinds.name,
      recordType: recordKinds.recordType,
      sort: recordKinds.sort,
      useCount: sql<number>`count(${teacherRecords.id})::int`,
    })
    .from(recordKinds)
    .leftJoin(teacherRecords, eq(teacherRecords.kindId, recordKinds.id))
    .groupBy(recordKinds.id, recordKinds.name, recordKinds.recordType, recordKinds.sort)
    .orderBy(asc(recordKinds.recordType), asc(recordKinds.sort));
}

export async function createKind(
  recordType: string,
  name: string,
): Promise<number> {
  const [row] = await db
    .insert(recordKinds)
    .values({ recordType, name: arabicDigits(name.trim()), sort: 99 })
    .returning({ id: recordKinds.id });
  if (!row) throw new Error("เพิ่มชนิดกิจกรรมไม่สำเร็จ");
  return row.id;
}

/**
 * แก้ชื่อชนิดกิจกรรม — ผลงานเก่าที่อ้างถึงเปลี่ยนชื่อตามทันที
 * เพราะผูกกันด้วย kind_id ไม่ใช่ข้อความ
 */
export async function renameKind(
  id: number,
  name: string,
): Promise<RenameResult> {
  // ชนิดกิจกรรมไม่ผสาน — ชื่อซ้ำในประเภทเดียวกันติด unique constraint แล้วโยนออกไป
  // ให้ผู้เรียกตอบว่า "มีชื่อนี้อยู่แล้ว" เพราะการยุบชนิดกระทบผลงานทุกใบที่ใช้อยู่
  const updated = await db
    .update(recordKinds)
    .set({ name: arabicDigits(name.trim()) })
    .where(eq(recordKinds.id, id))
    .returning({ id: recordKinds.id });
  return { ok: updated.length > 0, merged: false, moved: 0 };
}

export type DeleteResult = { ok: true } | { ok: false; reason: string };

/**
 * ลบชนิดกิจกรรม — ห้ามลบถ้ายังมีผลงานอ้างถึงอยู่
 * ปล่อยให้ลบแล้วผลงานจะกลายเป็นกำพร้าหรือหายไปเงียบ ๆ ซึ่งแย่กว่าการห้าม
 */
export async function deleteKind(id: number): Promise<DeleteResult> {
  const [inUse] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherRecords)
    .where(eq(teacherRecords.kindId, id));

  if ((inUse?.n ?? 0) > 0) {
    return {
      ok: false,
      reason: `ลบไม่ได้ เพราะมีผลงาน ${inUse?.n} รายการใช้ชนิดนี้อยู่ — ย้ายผลงานไปชนิดอื่นก่อน`,
    };
  }
  await db.delete(recordKinds).where(eq(recordKinds.id, id));
  return { ok: true };
}

export async function renameOrganizer(
  id: number,
  name: string,
): Promise<RenameResult> {
  const clean = arabicDigits(name.trim());
  if (!clean) return { ok: false, merged: false, moved: 0 };

  const [twin] = await db
    .select({ id: organizers.id })
    .from(organizers)
    .where(and(eq(organizers.name, clean), ne(organizers.id, id)));

  if (!twin) {
    const updated = await db
      .update(organizers)
      .set({ name: clean })
      .where(eq(organizers.id, id))
      .returning({ id: organizers.id });
    return { ok: updated.length > 0, merged: false, moved: 0 };
  }

  // ผลงานที่ผูกกับทั้งสองหน่วยงานอยู่แล้วจะชน primary key จึงใส่แบบข้ามตัวซ้ำ
  // แล้วค่อยลบของเก่าทิ้ง ไม่ใช่ UPDATE ตรง ๆ
  const links = await db
    .select({ recordId: recordOrganizers.recordId })
    .from(recordOrganizers)
    .where(eq(recordOrganizers.organizerId, id));
  if (links.length > 0) {
    await db
      .insert(recordOrganizers)
      .values(links.map((row) => ({ recordId: row.recordId, organizerId: twin.id })))
      .onConflictDoNothing();
  }

  await db.delete(organizers).where(eq(organizers.id, id));
  return { ok: true, merged: true, moved: links.length };
}

export async function deleteOrganizer(id: number): Promise<DeleteResult> {
  const [inUse] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(recordOrganizers)
    .where(eq(recordOrganizers.organizerId, id));

  if ((inUse?.n ?? 0) > 0) {
    return { ok: false, reason: `ลบไม่ได้ เพราะมีผลงาน ${inUse?.n} รายการอ้างถึงอยู่` };
  }
  await db.delete(organizers).where(eq(organizers.id, id));
  return { ok: true };
}

/**
 * เปลี่ยนชื่อ — ถ้าชื่อใหม่ตรงกับที่มีอยู่แล้ว ให้ผสานเข้าด้วยกัน
 *
 * เจ้าของระบบตั้งใจแก้ชื่อที่พิมพ์ต่างกันเล็กน้อยให้ตรงกัน เพื่อยุบเป็นตัวเดียว
 * ถ้าตอบว่า "มีชื่อนี้อยู่แล้ว" เฉย ๆ เขาจะทำสิ่งที่ตั้งใจไม่ได้เลย
 * จึงย้ายทุกอย่างที่ผูกกับตัวเก่าไปตัวใหม่ แล้วลบตัวเก่าทิ้ง
 */
export interface RenameResult {
  ok: boolean;
  /**
   * id ของตัวที่ยังอยู่หลังเปลี่ยนชื่อ — ตัวเดิมเมื่อไม่ผสาน · ตัวปลายทางเมื่อผสาน
   *
   * ผู้เรียกต้องใช้จัดโฟลเดอร์บน Drive ต่อ ซึ่งผูกกับชื่องาน การคืนแค่ ok
   * ทำให้ไม่รู้ว่าต้องไปจัดของงานไหน โดยเฉพาะตอนผสานที่ id เดิมหายไปแล้ว
   */
  survivorId?: number;
  /** true = ชื่อไปตรงกับรายการที่มีอยู่ แล้วถูกยุบรวมกัน */
  merged: boolean;
  /** จำนวนที่ย้ายไปอยู่กับตัวที่ผสานแล้ว */
  moved: number;
}

export async function renameEvent(
  id: number,
  name: string,
): Promise<RenameResult> {
  const clean = arabicDigits(name.trim());
  if (!clean) return { ok: false, merged: false, moved: 0 };

  const [twin] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.name, clean), ne(events.id, id)));

  if (!twin) {
    const updated = await db
      .update(events)
      .set({ name: clean })
      .where(eq(events.id, id))
      .returning({ id: events.id });
    return { ok: updated.length > 0, merged: false, moved: 0, survivorId: id };
  }

  const moved = await db
    .update(teacherRecords)
    .set({ eventId: twin.id })
    .where(eq(teacherRecords.eventId, id))
    .returning({ id: teacherRecords.id });

  // ยกแท็กของงานเก่าไปงานใหม่ด้วย ไม่งั้นแท็กที่ติดไว้จะหายไปพร้อมงานที่ถูกยุบ
  const carried = await db
    .select({ tagId: eventTags.tagId })
    .from(eventTags)
    .where(eq(eventTags.eventId, id));
  if (carried.length > 0) {
    await db
      .insert(eventTags)
      .values(carried.map((row) => ({ eventId: twin.id, tagId: row.tagId })))
      .onConflictDoNothing();
  }

  await db.delete(events).where(eq(events.id, id));
  return { ok: true, merged: true, moved: moved.length, survivorId: twin.id };
}

export async function deleteEvent(id: number): Promise<DeleteResult> {
  // งานถูกลบแล้วผลงานยังอยู่ แค่หลุดจากงาน (ON DELETE SET NULL)
  // จึงลบได้เลย ต่างจากชนิดกิจกรรมที่ผลงานขาดไม่ได้
  await db.delete(events).where(eq(events.id, id));
  return { ok: true };
}

export async function renameTag(
  id: number,
  name: string,
): Promise<RenameResult> {
  const [clean] = parseTagNames(name);
  if (!clean) return { ok: false, merged: false, moved: 0 };

  const [twin] = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(sql`lower(${tags.name}) = ${clean.toLowerCase()}`, ne(tags.id, id)));

  if (!twin) {
    const updated = await db
      .update(tags)
      .set({ name: clean })
      .where(eq(tags.id, id))
      .returning({ id: tags.id });
    return { ok: updated.length > 0, merged: false, moved: 0 };
  }

  // ย้ายทั้งฝั่งงานและฝั่งผลงาน แล้วลบแท็กเก่า — ข้ามตัวที่ติดอยู่แล้วทั้งคู่
  const onEvents = await db
    .select({ eventId: eventTags.eventId })
    .from(eventTags)
    .where(eq(eventTags.tagId, id));
  if (onEvents.length > 0) {
    await db.insert(eventTags)
      .values(onEvents.map((r) => ({ eventId: r.eventId, tagId: twin.id })))
      .onConflictDoNothing();
  }
  const onRecords = await db
    .select({ recordId: recordTags.recordId })
    .from(recordTags)
    .where(eq(recordTags.tagId, id));
  if (onRecords.length > 0) {
    await db.insert(recordTags)
      .values(onRecords.map((r) => ({ recordId: r.recordId, tagId: twin.id })))
      .onConflictDoNothing();
  }

  await db.delete(tags).where(eq(tags.id, id));
  return { ok: true, merged: true, moved: onEvents.length + onRecords.length };
}

export async function deleteTag(id: number): Promise<DeleteResult> {
  // ลบแท็กแล้วงานยังอยู่ครบ แค่หลุดแท็ก (ON DELETE CASCADE ที่ event_tags)
  // จึงลบได้แม้ยังมีงานติดอยู่ ต่างจากชนิดกิจกรรมที่ผลงานขาดไม่ได้
  await db.delete(tags).where(eq(tags.id, id));
  return { ok: true };
}

export interface OrphanRecord {
  id: string;
  title: string;
  ownerName: string;
  startDate: string;
  endDate: string | null;
  dateText: string | null;
  tags: string[];
}

/**
 * รายการที่ไม่ได้อยู่ใต้งานใด — แสดงต่อท้ายรายชื่องานในหน้าจัดหมวดหมู่
 *
 * ใบส่วนใหญ่ไม่มีงานครอบ (งานใหญ่มีเฉพาะงานแข่งขัน) การอบรมหลักสูตรเดียวจบ
 * จึงไม่มีงานให้สังกัด — แต่ชื่อของมันก็สะกดผิดได้เหมือนกัน และเดิมไม่มีที่ไหน
 * ให้แก้เลยนอกจากเปิดทีละใบในหน้ารายงาน
 *
 * จำกัดจำนวนเสมอ เพราะพอครบ ๔๙ คนใบพวกนี้จะเป็นหลายร้อย หน้าจะยาวจนใช้ไม่ได้
 */
export async function listOrphanRecords(args: {
  search?: string;
  limit?: number;
}): Promise<OrphanRecord[]> {
  const ownerFullName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

  const conditions = [isNull(teacherRecords.eventId)];
  if (args.search?.trim()) {
    const term = `%${args.search.trim()}%`;
    conditions.push(
      or(ilike(teacherRecords.title, term), ilike(ownerFullName, term))!,
    );
  }

  const rows = await db
    .select({
      id: teacherRecords.id,
      title: teacherRecords.title,
      ownerName: ownerFullName,
      startDate: teacherRecords.startDate,
      endDate: teacherRecords.endDate,
      dateText: teacherRecords.dateText,
    })
    .from(teacherRecords)
    .innerJoin(staff, eq(staff.id, teacherRecords.staffId))
    .where(and(...conditions))
    .orderBy(desc(teacherRecords.startDate))
    .limit(args.limit ?? 100);

  const tags = await tagsForRecords(rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, tags: tags.get(row.id) ?? [] }));
}

/** รหัสรายการทุกใบที่อยู่ใต้งานหนึ่ง — ใช้ตอนจัดโฟลเดอร์ตามชื่องานที่เปลี่ยนไป */
export async function recordsOfEvent(eventId: number): Promise<string[]> {
  const rows = await db
    .select({ id: teacherRecords.id })
    .from(teacherRecords)
    .where(eq(teacherRecords.eventId, eventId));
  return rows.map((row) => row.id);
}
