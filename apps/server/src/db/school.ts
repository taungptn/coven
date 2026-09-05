import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "./client.js";
import { departments, positions, staff, subjectGroups } from "./schema.js";

/**
 * บริบทโรงเรียนที่ประกอบสดจากทะเบียนบุคลากร — ใครเป็น ผอ. ใครรักษาการ ใครเป็นหัวหน้า
 *
 * เดิมข้อมูลชุดนี้พิมพ์ไว้ในไฟล์ `skills/thai-official-document/context/school_context.md`
 * ซึ่งแก้ได้จากโค้ดเท่านั้น ผลคือมีความจริงสองชุด: ชื่อผู้บริหารในไฟล์ กับชื่อเดียวกัน
 * ในตาราง staff ที่เจ้าของระบบแก้จากหน้าเว็บได้ วันที่เปลี่ยนตัว ผอ. จริง ๆ ไฟล์จะค้าง
 * เป็นของเก่าเงียบ ๆ แล้วเอเจ้นท์ร่างหนังสือลงชื่อคนที่ย้ายไปแล้วทุกฉบับ
 *
 * จึงย้ายมาอ่านจากทะเบียนตอนประกอบพรอมป์ทุกครั้ง — แก้ที่หน้าจัดการบุคลากรที่เดียว
 * ส่วนที่ยังอยู่ใน SKILL.md คือของที่ไม่มีในฐาน (ชื่อเต็มโรงเรียน ที่อยู่ รูปแบบเลขที่หนังสือ
 * ธรรมเนียมการออกหนังสือ) ซึ่งแก้จากหน้าเว็บได้อยู่แล้วเพราะเป็นเนื้อ SKILL.md
 */

/** ชื่อตำแหน่งที่ตาราง positions ถูก seed ไว้ตั้งแต่ 0004_staff.sql */
const DIRECTOR = "ผู้อำนวยการ";
const DEPUTY = "รองผู้อำนวยการ";

/** เลขไทย — หนังสือราชการใช้เลขไทยในเนื้อความ ลำดับที่แสดงจึงควรเป็นเลขไทยด้วย */
function thaiNumber(value: number): string {
  return String(value).replace(/\d/g, (digit) => "๐๑๒๓๔๕๖๗๘๙"[Number(digit)] ?? digit);
}

const fullName = sql<string>`coalesce(${staff.prefix}, '') || ${staff.firstName} || ' ' || ${staff.lastName}`;

interface Executive {
  name: string;
  position: string;
}

async function executives(): Promise<Executive[]> {
  return db
    .select({ name: fullName, position: positions.name })
    .from(staff)
    .innerJoin(positions, eq(positions.id, staff.positionId))
    .where(and(eq(staff.isActive, true), inArray(positions.name, [DIRECTOR, DEPUTY])))
    .orderBy(asc(positions.id), asc(staff.id));
}

interface ActingPerson {
  order: number;
  name: string;
  position: string | null;
}

async function actingOrder(): Promise<ActingPerson[]> {
  return db
    .select({
      order: sql<number>`${staff.actingOrder}::int`,
      name: fullName,
      position: positions.name,
    })
    .from(staff)
    .leftJoin(positions, eq(positions.id, staff.positionId))
    .where(and(eq(staff.isActive, true), isNotNull(staff.actingOrder)))
    .orderBy(asc(staff.actingOrder));
}

interface Unit {
  name: string;
  head: string | null;
}

/**
 * ฝ่าย/กลุ่มงาน กับ กลุ่มสาระ ใช้โครงเดียวกันเป๊ะ (ชื่อ · หัวหน้า · ลำดับ)
 * จึงอ่านด้วยฟังก์ชันเดียว ต่างกันแค่ตาราง
 */
async function units(table: typeof departments | typeof subjectGroups): Promise<Unit[]> {
  return db
    .select({ name: table.name, head: fullName })
    .from(table)
    .leftJoin(staff, eq(staff.id, table.headStaffId))
    .orderBy(asc(table.sort), asc(table.id));
}

/**
 * ก้อนข้อความที่แนบเข้าพรอมป์ — ประกาศใช้ด้วย `attach: - db:school` ใน SKILL.md
 *
 * เขียนหัวข้อกำกับว่ามาจากทะเบียน เพื่อให้เอเจ้นท์รู้ว่าอันนี้เป็นข้อเท็จจริงปัจจุบัน
 * ไม่ใช่ตัวอย่างที่พิมพ์ค้างไว้ในไฟล์ — จะได้ไม่ลังเลว่าควรเชื่ออันไหน
 */
export async function schoolContextText(): Promise<string> {
  const [execs, acting, deps, groups] = await Promise.all([
    executives(),
    actingOrder(),
    units(departments),
    units(subjectGroups),
  ]);

  const lines: string[] = [
    "# ผู้บริหารและโครงสร้างโรงเรียน",
    "",
    "ระบบดึงจากทะเบียนบุคลากรสด ๆ ทุกครั้งที่ร่าง — ถือเป็นข้อมูลปัจจุบันเสมอ",
  ];

  if (execs.length > 0) {
    lines.push("", "## ผู้บริหาร", "");
    for (const person of execs) lines.push(`- ${person.position}: ${person.name}`);
  }

  if (acting.length > 0) {
    lines.push(
      "",
      "## ลำดับผู้รักษาการแทนผู้อำนวยการ",
      "",
      "ใช้เมื่อผู้อำนวยการไม่อยู่ — ไล่จากลำดับ ๑ ลงไป",
      "",
    );
    for (const person of acting) {
      const position = person.position ? ` (${person.position})` : "";
      lines.push(`${thaiNumber(person.order)}. ${person.name}${position}`);
    }
  }

  if (deps.length > 0) {
    lines.push("", "## ฝ่าย/กลุ่มงาน และหัวหน้า", "");
    for (const unit of deps) lines.push(`- ${unit.name} — ${unit.head ?? "ยังไม่ระบุหัวหน้า"}`);
  }

  if (groups.length > 0) {
    lines.push("", "## กลุ่มสาระการเรียนรู้ และหัวหน้า", "");
    for (const unit of groups) lines.push(`- ${unit.name} — ${unit.head ?? "ยังไม่ระบุหัวหน้า"}`);
  }

  return lines.join("\n");
}
