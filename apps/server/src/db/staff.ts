import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { db } from "./client.js";
import {
  academicStandings,
  departments,
  positions,
  staff,
  staffLineAccounts,
  subjectGroups,
  type StaffRow,
} from "./schema.js";

/**
 * คำนำหน้าที่พบบนเกียรติบัตรและที่ครูพิมพ์เข้ามาเอง
 *
 * เรียงจากยาวไปสั้น ห้ามสลับลำดับ — ไม่งั้น "นางสาว" จะโดน "นาง" กินไปครึ่งคำ
 * เหลือ "สาว" ค้างอยู่หน้าชื่อ แล้วจับคู่ไม่เจอทั้งที่ชื่อถูก
 */
const PREFIXES = [
  "ว่าที่ร้อยตรีหญิง",
  "ว่าที่ ร้อยตรีหญิง",
  "ว่าที่ร้อยตรี",
  "ว่าที่ ร้อยตรี",
  "ว่าที่ ร.ต.หญิง",
  "ว่าที่ร.ต.หญิง",
  "ว่าที่ ร.ต.",
  "ว่าที่ร.ต.",
  "นางสาว",
  "น.ส.",
  "นาง",
  "นาย",
  "ผศ.ดร.",
  "รศ.ดร.",
  "ผศ.",
  "รศ.",
  "ดร.",
  "MRS.",
  "MISS",
  "MR.",
  "MS.",
] as const;

/** ต่ำกว่านี้ถือว่าไม่ใช่คนเดียวกัน ไม่เสี่ยงเดา */
const MIN_SCORE = 0.82;

export interface StaffCandidate {
  id: number;
  prefix: string | null;
  firstName: string;
  lastName: string;
  /** 1.0 = ตรงเป๊ะ */
  score: number;
}

/** ชื่อเต็มพร้อมคำนำหน้า สำหรับแสดงให้ครูดู */
export function fullName(row: {
  prefix: string | null;
  firstName: string;
  lastName: string;
}): string {
  return `${row.prefix ?? ""}${row.firstName} ${row.lastName}`.trim();
}

/**
 * ทำให้ข้อความเทียบกันได้
 * ครูพิมพ์บนมือถือ ช่องว่างเกิน/ตกหล่นเป็นเรื่องปกติ และ OCR ชอบแถม zero-width มาด้วย
 */
function normalize(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[ ​‌‍﻿]/g, " ")
    .replace(/[.,]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/** ตัดคำนำหน้าออก คืนเฉพาะส่วนที่เป็นชื่อจริง */
export function stripPrefix(value: string): string {
  let text = value.normalize("NFC").replace(/\s+/g, " ").trim();

  for (const prefix of PREFIXES) {
    const upper = text.toUpperCase();
    if (upper.startsWith(prefix.toUpperCase())) {
      text = text.slice(prefix.length).trim();
      break;
    }
  }
  return text;
}

/** ระยะแก้ไข — วัดว่าต้องเปลี่ยนกี่ตัวอักษรถึงจะเป็นข้อความเดียวกัน */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (curr[j - 1] ?? 0) + 1,
        (prev[j] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length] ?? 0;
}

/**
 * ให้คะแนนความเหมือนของชื่อสองชื่อ
 *
 * เทียบกับสตริงที่ต่อ ชื่อ+สกุล แล้ว ไม่ตัดเป็น token
 * เพราะในทะเบียนมีชื่อที่ตัวชื่อเองมีช่องว่างอยู่ข้างใน (ELLYSA T. DELOS REYES)
 * ถ้าตัดด้วยช่องว่างจะเพี้ยนทันที
 */
export function scoreName(input: string, candidate: string): number {
  const a = normalize(input);
  const b = normalize(candidate);
  if (a.length === 0 || b.length === 0) return 0;
  if (a === b) return 1;

  // ครูมักพิมพ์ติดกันไม่เว้นวรรคระหว่างชื่อกับสกุล
  const aTight = a.replace(/\s/g, "");
  const bTight = b.replace(/\s/g, "");
  if (aTight === bTight) return 0.95;

  const distance = levenshtein(aTight, bTight);
  const longest = Math.max(aTight.length, bTight.length);
  return Math.max(0, 1 - distance / longest);
}

/**
 * หาครูจากชื่อที่พิมพ์เข้ามา
 *
 * จับคู่ใน TypeScript บนบุคลากรไม่กี่สิบคน ไม่ต้องลง pg_trgm ไม่ต้องทำ index
 * และแยกส่วนที่ตัดสินใจออกมาเป็นฟังก์ชันบริสุทธิ์ที่ทดสอบแบบไม่ต่อฐานข้อมูลได้
 *
 * คืนรายชื่อที่ผ่านเกณฑ์ เรียงคะแนนมากไปน้อย — ผู้เรียกเป็นคนตัดสินว่าจะถามต่อหรือไม่
 * ฟังก์ชันนี้ไม่เลือกให้เอง และไม่สร้างแถวใหม่ใน staff เด็ดขาด
 */
export async function matchStaffByThaiName(
  input: string,
): Promise<StaffCandidate[]> {
  const query = stripPrefix(input);
  if (query.length < 2) return [];

  const rows = await db
    .select({
      id: staff.id,
      prefix: staff.prefix,
      firstName: staff.firstName,
      lastName: staff.lastName,
    })
    .from(staff)
    .where(eq(staff.isActive, true));

  const scored = rows
    .map((row) => ({
      ...row,
      /**
       * เทียบทั้งกับชื่อเต็มและกับชื่อต้นอย่างเดียว แล้วเอาคะแนนที่ดีกว่า
       *
       * ครูพิมพ์แค่ชื่อต้นได้ ("พุทธินันท์") ซึ่งเป็นวิธีที่ตกลงกันไว้ว่าจะใช้ผูกบัญชี
       * — ทะเบียนไม่มีชื่อต้นซ้ำกันเลย จึงระบุตัวได้แน่นอนพอ ๆ กับชื่อเต็ม
       * และยังรับชื่อเต็มได้เหมือนเดิมสำหรับคนที่พิมพ์มาครบ
       */
      score: Math.max(
        scoreName(query, `${row.firstName} ${row.lastName}`),
        scoreName(query, row.firstName),
      ),
    }))
    .filter((row) => row.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);

  // ตรงเป๊ะแล้วไม่ต้องเสนอตัวเลือกอื่นให้สับสน
  const exact = scored.filter((row) => row.score === 1);
  return exact.length > 0 ? exact : scored;
}

export interface LinkedStaff {
  staffId: number;
  fullName: string;
}

/** ครู LINE คนนี้คือใคร — undefined = ยังไม่ได้ผูกบัญชี */
export async function findLinkedStaff(
  lineUserId: string,
): Promise<LinkedStaff | undefined> {
  const [row] = await db
    .select({
      staffId: staff.id,
      prefix: staff.prefix,
      firstName: staff.firstName,
      lastName: staff.lastName,
    })
    .from(staffLineAccounts)
    .innerJoin(staff, eq(staff.id, staffLineAccounts.staffId))
    .where(
      and(
        eq(staffLineAccounts.lineUserId, lineUserId),
        eq(staffLineAccounts.isActive, true),
      ),
    )
    .limit(1);

  return row ? { staffId: row.staffId, fullName: fullName(row) } : undefined;
}

/** ครูคนนี้มีบัญชี LINE ผูกอยู่แล้วหรือยัง — ใช้กันคนอื่นสวมรอย */
/**
 * หา LINE user id จากรหัสครู — ทางกลับของ findLinkedStaff
 *
 * ใช้ตอนที่งานเริ่มจากหน้าเว็บแต่ต้องส่งผลกลับเข้าแชท (เช่นลิงก์รายงานที่สร้างเสร็จ)
 * เซสชันของหน้าครูเก็บแค่ staffId ไว้ ไม่เก็บ LINE user id เพราะไม่เคยต้องใช้
 * คืน undefined เมื่อครูยังไม่ได้ผูกบัญชี ซึ่งเป็นเรื่องปกติ ไม่ใช่ความผิดพลาด
 */
export async function lineUserIdOfStaff(staffId: number): Promise<string | undefined> {
  const [row] = await db
    .select({ lineUserId: staffLineAccounts.lineUserId })
    .from(staffLineAccounts)
    .where(and(eq(staffLineAccounts.staffId, staffId), eq(staffLineAccounts.isActive, true)))
    .limit(1);
  return row?.lineUserId;
}

export async function isStaffAlreadyLinked(staffId: number): Promise<boolean> {
  const [row] = await db
    .select({ lineUserId: staffLineAccounts.lineUserId })
    .from(staffLineAccounts)
    .where(
      and(
        eq(staffLineAccounts.staffId, staffId),
        eq(staffLineAccounts.isActive, true),
      ),
    )
    .limit(1);
  return Boolean(row);
}



/** ผูกบัญชีจริง — เรียกหลังครูยืนยันแล้วเท่านั้น */
export async function linkStaffAccount(args: {
  lineUserId: string;
  staffId: number;
  claimedName: string;
  displayName?: string;
}): Promise<void> {
  await db
    .insert(staffLineAccounts)
    .values({
      lineUserId: args.lineUserId,
      staffId: args.staffId,
      claimedName: args.claimedName,
      displayName: args.displayName ?? null,
      isActive: true,
    })
    .onConflictDoUpdate({
      target: staffLineAccounts.lineUserId,
      set: {
        staffId: args.staffId,
        claimedName: args.claimedName,
        displayName: args.displayName ?? null,
        isActive: true,
        linkedAt: new Date(),
      },
    });
}

/** ปิดการใช้งานบัญชี — ใช้ตอนครูเลิกติดตาม หรือผู้ดูแลสั่งปลด */
export async function deactivateLineAccount(lineUserId: string): Promise<void> {
  await db
    .update(staffLineAccounts)
    .set({ isActive: false })
    .where(eq(staffLineAccounts.lineUserId, lineUserId));
}

/**
 * ปลดบัญชีของครูคนหนึ่ง — ลบแถวทิ้งเพื่อให้ครูผูกใหม่จากเครื่องใหม่ได้
 * (ปิด is_active อย่างเดียวไม่พอ เพราะ UNIQUE(staff_id) ยังกันการผูกใหม่อยู่)
 */
export async function unlinkStaffAccount(staffId: number): Promise<number> {
  const removed = await db
    .delete(staffLineAccounts)
    .where(eq(staffLineAccounts.staffId, staffId))
    .returning({ lineUserId: staffLineAccounts.lineUserId });
  return removed.length;
}

export interface LinkedAccountSummary {
  staffId: number;
  fullName: string;
  displayName: string | null;
  linkedAt: Date;
  isActive: boolean;
}

export async function listLinkedAccounts(): Promise<LinkedAccountSummary[]> {
  const rows = await db
    .select({
      staffId: staff.id,
      prefix: staff.prefix,
      firstName: staff.firstName,
      lastName: staff.lastName,
      displayName: staffLineAccounts.displayName,
      linkedAt: staffLineAccounts.linkedAt,
      isActive: staffLineAccounts.isActive,
    })
    .from(staffLineAccounts)
    .innerJoin(staff, eq(staff.id, staffLineAccounts.staffId))
    .orderBy(staffLineAccounts.linkedAt);

  return rows.map((row) => ({
    staffId: row.staffId,
    fullName: fullName(row),
    displayName: row.displayName,
    linkedAt: row.linkedAt,
    isActive: row.isActive,
  }));
}

export type { StaffRow };


/**
 * ประวัติย่อของบุคลากร — ของที่ต้องใช้ตอนร่างหนังสือหรือตอบคำถามเรื่องคน
 *
 * แยกจาก listStaffWithLine (db/admin.ts) เพราะคนละคำถาม: ที่นั่นถามว่า
 * "ทะเบียนมีใครบ้าง ผูก LINE แล้วหรือยัง" ส่วนที่นี่ถามว่า "คนนี้เป็นใคร"
 * — ตำแหน่ง วิทยฐานะ กลุ่มสาระ และเป็นหัวหน้าอะไรอยู่ ซึ่งเป็นสิ่งที่ต้องเขียน
 * ให้ถูกในหนังสือราชการ
 */
export interface StaffProfile {
  id: number;
  /** ชื่อเต็มพร้อมคำนำหน้า ตามที่ต้องพิมพ์ลงในหนังสือ */
  name: string;
  position: string | null;
  /** วิทยฐานะ เช่น ชำนาญการพิเศษ */
  standing: string | null;
  subjectGroup: string | null;
  jobTitle: string | null;
  /** ลำดับผู้รักษาการแทน ผอ. — null = ไม่อยู่ในลำดับ */
  actingOrder: number | null;
  isActive: boolean;
  /** ฝ่าย/กลุ่มงาน และกลุ่มสาระที่คนนี้เป็นหัวหน้า */
  heads: string[];
}

const profileName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

export async function staffProfiles(ids?: number[]): Promise<StaffProfile[]> {
  if (ids && ids.length === 0) return [];

  const rows = await db
    .select({
      id: staff.id,
      name: profileName,
      position: positions.name,
      standing: academicStandings.name,
      subjectGroup: subjectGroups.name,
      jobTitle: staff.jobTitle,
      actingOrder: staff.actingOrder,
      isActive: staff.isActive,
    })
    .from(staff)
    .leftJoin(positions, eq(positions.id, staff.positionId))
    .leftJoin(academicStandings, eq(academicStandings.id, staff.standingId))
    .leftJoin(subjectGroups, eq(subjectGroups.id, staff.subjectGroupId))
    .where(ids ? inArray(staff.id, ids) : eq(staff.isActive, true))
    .orderBy(asc(positions.id), asc(staff.id));

  // หัวหน้าอ่านจากฝั่งหน่วยงาน เพราะความสัมพันธ์เก็บไว้ที่นั่น (head_staff_id)
  const [deps, groups] = await Promise.all([
    db
      .select({ name: departments.name, staffId: departments.headStaffId })
      .from(departments),
    db
      .select({ name: subjectGroups.name, staffId: subjectGroups.headStaffId })
      .from(subjectGroups),
  ]);
  const headOf = new Map<number, string[]>();
  for (const unit of [...deps, ...groups]) {
    if (unit.staffId === null) continue;
    const list = headOf.get(unit.staffId) ?? [];
    list.push(unit.name);
    headOf.set(unit.staffId, list);
  }

  return rows.map((row) => ({ ...row, heads: headOf.get(row.id) ?? [] }));
}

/**
 * บรรทัดเดียวบอกว่าคนนี้เป็นใคร — ชื่อ ตำแหน่ง วิทยฐานะ กลุ่มสาระ หน้าที่ หัวหน้าอะไร
 *
 * ใช้ทั้งตอนเอเจ้นท์ค้นทะเบียน (find_staff) และตอนเขียน Second Brain ให้ ChatGPT/Codex อ่าน
 * ชื่อกับตำแหน่งในหนังสือราชการต้องตรงกันทุกที่ จึงมีที่ประกอบที่เดียว
 */
export function describeStaff(row: StaffProfile): string {
  const parts = [
    row.position,
    row.standing,
    row.subjectGroup ? `กลุ่มสาระ${row.subjectGroup}` : undefined,
    row.jobTitle,
    row.heads.length > 0 ? `หัวหน้า${row.heads.join(" · หัวหน้า")}` : undefined,
    row.actingOrder ? `รักษาการลำดับ ${row.actingOrder}` : undefined,
    row.isActive ? undefined : "พ้นหน้าที่แล้ว",
  ].filter((part): part is string => Boolean(part));

  return parts.length > 0 ? `${row.name} — ${parts.join(" · ")}` : row.name;
}
