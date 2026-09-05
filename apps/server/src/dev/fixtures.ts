import { and, eq, like } from "drizzle-orm";

import { db } from "../db/client.js";
import { recordKinds, staff } from "../db/schema.js";

/**
 * ข้อมูลตั้งต้นที่เทสต์ต้องมี — สร้างเองถ้าฐานยังว่าง
 *
 * เทสต์บางชุดต้องมีบุคลากรอย่างน้อยหนึ่งคน (เส้นทางผูกบัญชี LINE · สรุปรายคน)
 * บนเครื่องเจ้าของระบบมีครูจริง ๔๙ คนอยู่แล้วจึงไม่เคยสะดุด แต่บน CI หรือเครื่องใหม่
 * ฐานเริ่มจากว่างเปล่า เทสต์จะล้มทั้งที่โค้ดไม่ได้ผิดอะไร
 *
 * ใช้ของจริงก่อนเสมอถ้ามี — เพื่อให้เทสต์บนเครื่องเจ้าของระบบยังเดินเส้นทางเดียวกับ
 * ของจริง (ชื่อไทย นามสกุลไทย การจับคู่ชื่อ) ไม่ใช่เดินเส้นทางของข้อมูลปลอม
 */
const TEST_PREFIX = "[TEST]";

export interface TestStaff {
  id: number;
  firstName: string;
  lastName: string;
  /** true = เทสต์เป็นคนสร้าง ต้องลบทิ้งตอนจบ */
  created: boolean;
}

export async function ensureTestStaff(): Promise<TestStaff> {
  const [existing] = await db
    .select({
      id: staff.id,
      firstName: staff.firstName,
      lastName: staff.lastName,
    })
    .from(staff)
    .where(eq(staff.isActive, true))
    .limit(1);

  if (existing) return { ...existing, created: false };

  const [row] = await db
    .insert(staff)
    .values({
      prefix: "นาย",
      firstName: `${TEST_PREFIX}ทดสอบ`,
      lastName: "ระบบ",
      jobTitle: "ครู",
      isActive: true,
    })
    .returning({
      id: staff.id,
      firstName: staff.firstName,
      lastName: staff.lastName,
    });

  if (!row) throw new Error("สร้างบุคลากรทดสอบไม่สำเร็จ");
  return { ...row, created: true };
}

/** ลบเฉพาะที่เทสต์สร้างเอง — ของจริงห้ามแตะ */
export async function removeTestStaff(person: TestStaff): Promise<void> {
  if (!person.created) return;
  await db
    .delete(staff)
    .where(and(eq(staff.id, person.id), like(staff.firstName, `${TEST_PREFIX}%`)));
}


export interface TestKind {
  id: number;
  created: boolean;
}

/**
 * ชนิดกิจกรรมอย่างน้อยหนึ่งชนิด — รายการผลงานทุกแถวต้องผูกกับชนิด
 *
 * ของจริงเจ้าของระบบเพิ่ม/ยุบเองจากหน้า dashboard จึงไม่มีชุดตั้งต้นในโค้ด
 * ฐานที่เพิ่งสร้างใหม่เลยไม่มีสักแถว
 */
export async function ensureTestKind(): Promise<TestKind> {
  const [existing] = await db
    .select({ id: recordKinds.id })
    .from(recordKinds)
    .limit(1);
  if (existing) return { id: existing.id, created: false };

  const [row] = await db
    .insert(recordKinds)
    .values({ recordType: "development", name: `${TEST_PREFIX}การอบรม` })
    .returning({ id: recordKinds.id });

  if (!row) throw new Error("สร้างชนิดกิจกรรมทดสอบไม่สำเร็จ");
  return { id: row.id, created: true };
}

export async function removeTestKind(kind: TestKind): Promise<void> {
  if (!kind.created) return;
  await db
    .delete(recordKinds)
    .where(and(eq(recordKinds.id, kind.id), like(recordKinds.name, `${TEST_PREFIX}%`)));
}
