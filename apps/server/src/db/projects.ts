import { asc, eq } from "drizzle-orm";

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
export function renderProjectNotes(
  notes: readonly ProjectNoteRow[],
  agentName: (agentId: string) => string,
): string | undefined {
  if (notes.length === 0) return undefined;

  const lines: string[] = [];
  let used = 0;
  // ใหม่ก่อน เพราะถ้าชนเพดานควรตัดของเก่าทิ้ง ไม่ใช่ตัดของที่เพิ่งตกลงกัน
  for (const note of [...notes].reverse()) {
    const line = `- [${agentName(note.agentId)}] ${note.title ? note.title + ": " : ""}${note.body}`;
    if (used + line.length > ATTACH_CHAR_BUDGET) break;
    lines.unshift(line);
    used += line.length;
  }
  if (lines.length === 0) return undefined;

  return `บันทึกของโปรเจกต์นี้ (ใช้ได้จนกว่าจะปิดกล่อง):\n${lines.join("\n")}`;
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
