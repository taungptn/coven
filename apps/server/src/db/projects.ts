import { asc, desc, eq, sql } from "drizzle-orm";

import { db } from "./client.js";
import {
  projectNotes,
  projects,
  type ProjectNoteRow,
  type ProjectRow,
} from "./schema.js";

/**
 * โปรเจกต์ = กล่องที่ปิดได้ — หนึ่งเธรดใน Discord คือหนึ่งกล่อง
 *
 * ความจำสามชั้นของระบบนี้ ไล่จากอายุสั้นไปยาว:
 *   กระดานงาน   — งานชิ้นเดียว ปิดพร้อมงาน (db/work.ts)
 *   โปรเจกต์     — หลายงานในเธรดเดียว ปิดเมื่อคนสั่งปิด (ไฟล์นี้)
 *   ความรู้ถาวร  — ติดตัวเอเจ้นท์ตลอดไป ต้องผ่านการอนุมัติ (db/memory.ts)
 *
 * ยิ่งอายุยาว ยิ่งเขียนยาก — โน้ตในกล่องเขียนได้อิสระเพราะเดี๋ยวกล่องก็ปิด
 * ส่วนของที่จะติดตัวไปตลอดต้องผ่านมือคน
 */

/** โน้ตของกล่องที่แนบเข้า context ได้ต่อครั้ง — เพดานของ "สิ่งที่แนบ" ไม่ใช่ของ "สิ่งที่จำ" */
const ATTACH_CHAR_BUDGET = 5000;

export async function getProject(
  sourceRef: string,
): Promise<ProjectRow | undefined> {
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.sourceRef, sourceRef));
  return row;
}

/** สร้างกล่องให้เธรดนี้ถ้ายังไม่มี — ไม่ต้องกดสร้างอะไรเพิ่มจากฝั่งผู้ใช้ */
export async function ensureProject(
  sourceRef: string,
  title?: string | null,
): Promise<ProjectRow> {
  const existing = await getProject(sourceRef);
  if (existing) return existing;

  const [row] = await db
    .insert(projects)
    .values({ sourceRef, title: title ?? null })
    .onConflictDoNothing()
    .returning();
  return row ?? (await getProject(sourceRef))!;
}

export async function addProjectNote(args: {
  sourceRef: string;
  agentId: string;
  taskId?: string | null;
  title?: string | null;
  body: string;
}): Promise<ProjectNoteRow> {
  await ensureProject(args.sourceRef);
  const [row] = await db
    .insert(projectNotes)
    .values({
      sourceRef: args.sourceRef,
      agentId: args.agentId,
      taskId: args.taskId ?? null,
      title: args.title ?? null,
      body: args.body.slice(0, 4000),
    })
    .returning();
  if (!row) throw new Error("จดโน้ตของโปรเจกต์ไม่สำเร็จ");
  return row;
}

export async function listProjectNotes(
  sourceRef: string,
  limit = 60,
): Promise<ProjectNoteRow[]> {
  return db
    .select()
    .from(projectNotes)
    .where(eq(projectNotes.sourceRef, sourceRef))
    .orderBy(asc(projectNotes.createdAt))
    .limit(limit);
}

/**
 * โน้ตของกล่องนี้ในรูปข้อความ — แนบเฉพาะตอนกล่องยังเปิด
 *
 * ปิดกล่องแล้วโน้ตหยุดถูกแนบทันที แต่ยังอยู่ในตาราง เปิดกล่องใหม่แล้วกลับมาใช้ได้
 * (ลบทิ้งเมื่อไม่ใช้แล้วเป็นคนละเรื่องกับหยุดแนบ — เก็บถูกมาก แนบมีราคา)
 */
/**
 * บริบทของกล่อง — ชื่อเรื่อง + บันทึกที่สะสมไว้
 *
 * **ชื่อเรื่องต้องส่งไปด้วยเสมอ แม้ยังไม่มีบันทึกสักข้อ**
 *
 * เธรดที่เพิ่งแตกด้วย `/แยก ไปราชการ ศุภิสิทธิ์` ยังไม่มีบันทึก ข้อความแรกที่พิมพ์ต่อ
 * มักสั้นมากเพราะคนพิมพ์คิดว่าบอกเรื่องไปแล้วตอนตั้งชื่อเธรด ("113 ศุภิสิทธ์")
 * ถ้าไม่ส่งชื่อเรื่องไป เอเจ้นท์เห็นแค่ตัวเลขลอย ๆ แล้วต้องถามกลับ ซึ่งเสียทั้งเวลา
 * และทำให้รู้สึกว่ามันไม่จำอะไรเลย ทั้งที่คนบอกไว้แล้วจริง ๆ — แค่บอกไว้ที่ชื่อเธรด
 */
export function renderProjectNotes(
  project: Pick<ProjectRow, "title">,
  notes: readonly ProjectNoteRow[],
  agentName: (agentId: string) => string,
): string | undefined {
  const header = project.title
    ? `เรื่องของเธรดนี้ (ผู้ใช้ตั้งไว้ตอนแตกเธรด): ${project.title}`
    : undefined;
  if (notes.length === 0) return header;

  const lines: string[] = [];
  let used = 0;
  // ใหม่ก่อน เพราะถ้าชนเพดานควรตัดของเก่าทิ้ง ไม่ใช่ตัดของที่เพิ่งตกลงกัน
  for (const note of [...notes].reverse()) {
    const line = `- [${agentName(note.agentId)}] ${note.title ? note.title + ": " : ""}${note.body}`;
    if (used + line.length > ATTACH_CHAR_BUDGET) break;
    lines.unshift(line);
    used += line.length;
  }
  if (lines.length === 0) return header;

  const body = `บันทึกของโปรเจกต์นี้ (ใช้ได้จนกว่าจะปิดกล่อง):\n${lines.join("\n")}`;
  return header ? `${header}\n\n${body}` : body;
}

export async function closeProject(
  sourceRef: string,
): Promise<ProjectRow | undefined> {
  const [row] = await db
    .update(projects)
    .set({ status: "closed", closedAt: new Date() })
    .where(eq(projects.sourceRef, sourceRef))
    .returning();
  return row;
}

export async function reopenProject(
  sourceRef: string,
): Promise<ProjectRow | undefined> {
  const [row] = await db
    .update(projects)
    .set({ status: "open", closedAt: null })
    .where(eq(projects.sourceRef, sourceRef))
    .returning();
  return row;
}

/** สวิตช์สองตัวของกล่อง — "อย่าเอาความรู้เดิมมาใช้" และ "จำไว้เลย" */
export async function setProjectSwitch(
  sourceRef: string,
  fields: { ignoreKnowledge?: boolean; autoApprove?: boolean },
): Promise<ProjectRow> {
  await ensureProject(sourceRef);
  const [row] = await db
    .update(projects)
    .set(fields)
    .where(eq(projects.sourceRef, sourceRef))
    .returning();
  return row ?? (await getProject(sourceRef))!;
}


export interface ProjectSummary {
  sourceRef: string;
  title: string | null;
  status: string;
  ignoreKnowledge: boolean;
  autoApprove: boolean;
  noteCount: number;
  createdAt: Date;
  closedAt: Date | null;
}

/**
 * กล่องทั้งหมดพร้อมจำนวนบันทึก — ตอบคำถาม "ตอนนี้เปิดค้างอะไรไว้บ้าง"
 *
 * เดิมดูได้ทีละกล่องด้วย `/กล่อง` ในเธรดนั้นเท่านั้น ซึ่งแปลว่าต้องจำเองว่าเคยเปิด
 * อะไรไว้ที่ไหน — กล่องที่ลืมไว้ยังแนบบันทึกเข้างานทุกใบในเธรดนั้นต่อไปเรื่อย ๆ
 * และเธรดที่ถูกลบทิ้งจะปิดไม่ได้อีกเลยเพราะไม่มีที่ให้พิมพ์คำสั่ง
 */
export async function listProjects(): Promise<ProjectSummary[]> {
  /*
   * นับด้วย leftJoin + groupBy ไม่ใช่ subquery
   *
   * เหตุผลเดียวกับที่ db/taxonomy.ts เขียนไว้: Drizzle แปลชื่อคอลัมน์ใน subquery
   * ที่อ้างถึงตารางนอกเพี้ยน กลายเป็นเงื่อนไขที่จริงเสมอ แล้วนับทั้งตาราง —
   * ซึ่งดูถูกตอนมีกล่องเดียว และผิดทันทีที่มีกล่องที่สอง (เจอตอนเขียนเทสต์)
   */
  return db
    .select({
      sourceRef: projects.sourceRef,
      title: projects.title,
      status: projects.status,
      ignoreKnowledge: projects.ignoreKnowledge,
      autoApprove: projects.autoApprove,
      noteCount: sql<number>`count(${projectNotes.id})::int`,
      createdAt: projects.createdAt,
      closedAt: projects.closedAt,
    })
    .from(projects)
    .leftJoin(projectNotes, eq(projectNotes.sourceRef, projects.sourceRef))
    .groupBy(projects.sourceRef)
    .orderBy(asc(projects.status), desc(projects.createdAt));
}

/** ลบกล่องทิ้งทั้งใบ — บันทึกในกล่องหายตามด้วย (cascade ที่ project_notes) */
export async function deleteProject(sourceRef: string): Promise<boolean> {
  const removed = await db
    .delete(projects)
    .where(eq(projects.sourceRef, sourceRef))
    .returning({ sourceRef: projects.sourceRef });
  return removed.length > 0;
}
