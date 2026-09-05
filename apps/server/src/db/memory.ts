import { and, asc, desc, eq, inArray } from "drizzle-orm";

import { db } from "./client.js";
import { agentNotes, type AgentNoteRow } from "./schema.js";

/**
 * ความจำรายตัวของเอเจ้นท์
 *
 * ให้ความจำเฉพาะตัวที่ต้อง **ตัดสินใจ** ไม่ให้ตัวที่ **แปลงข้อมูล** —
 * งานสกัดข้อมูลต้องไม่มีอคติ ถ้าจำได้ว่า "ครูคนนี้มักส่งใบรางวัล"
 * วันที่ครูส่งใบอบรมมาจะเดาผิด (ดูสวิตช์ memory ในไฟล์นิยามของแต่ละตัว)
 *
 * กฎที่ต้องถูกตั้งแต่แถวแรก เพราะย้อนแก้แล้วเจ็บ:
 *   ทุกแถวรู้ว่าเป็นของใคร มาจากงานไหน เมื่อไหร่
 *   อ่านได้เฉพาะของตัวเอง — บังคับที่นี่ ไม่ใช่ในพรอมป์
 *   ของที่จะถูกแนบเข้างานจริงต้องผ่านมือเจ้าของระบบก่อน
 */

export type NoteStatus = "pending" | "approved" | "archived";

/**
 * เพดานของสิ่งที่ "แนบต่อครั้ง" ไม่ใช่ของสิ่งที่ "จำได้"
 *
 * เก็บถูกมาก แนบมีราคา — ปัญหาจริงของการแนบเยอะคือความสนใจของโมเดล
 * ไม่ใช่ค่าใช้จ่าย โน้ตสามสิบข้อที่ดีกว่าห้าข้อที่ตรงประเด็นไม่มีอยู่จริง
 */
const ATTACH_CHAR_BUDGET = 6000;

export interface RememberArgs {
  agentId: string;
  title: string;
  body: string;
  sourceTaskId?: string | null;
  replacesId?: string | null;
  /** เจ้าของระบบเขียนเองจากหน้า dashboard = อนุมัติทันที */
  status?: NoteStatus;
}

export async function addNote(args: RememberArgs): Promise<AgentNoteRow> {
  const status = args.status ?? "pending";
  const [row] = await db
    .insert(agentNotes)
    .values({
      agentId: args.agentId,
      title: args.title,
      body: args.body,
      sourceTaskId: args.sourceTaskId ?? null,
      replacesId: args.replacesId ?? null,
      status,
      approvedAt: status === "approved" ? new Date() : null,
    })
    .returning();

  if (!row) throw new Error("จดความจำไม่สำเร็จ");
  return row;
}

/** โน้ตของเอเจ้นท์ตัวเดียว — ไม่มีทางเรียกข้ามตัวได้เพราะ agentId บังคับเสมอ */
export async function listNotes(
  agentId: string,
  status?: NoteStatus,
): Promise<AgentNoteRow[]> {
  return db
    .select()
    .from(agentNotes)
    .where(
      status
        ? and(eq(agentNotes.agentId, agentId), eq(agentNotes.status, status))
        : eq(agentNotes.agentId, agentId),
    )
    .orderBy(
      desc(agentNotes.pinned),
      desc(agentNotes.createdAt),
    );
}

export async function countPendingNotes(): Promise<
  Array<{ agentId: string; n: number }>
> {
  const rows = await db
    .select({ agentId: agentNotes.agentId, id: agentNotes.id })
    .from(agentNotes)
    .where(eq(agentNotes.status, "pending"));
  const byAgent = new Map<string, number>();
  for (const row of rows) {
    byAgent.set(row.agentId, (byAgent.get(row.agentId) ?? 0) + 1);
  }
  return [...byAgent].map(([agentId, n]) => ({ agentId, n }));
}

/**
 * โน้ตที่จะถูกแนบเข้างานครั้งนี้ — ปักหมุดก่อน แล้วค่อยเรียงจากใหม่ไปเก่า
 *
 * ไม่ตัดโน้ตทิ้งเมื่อชนเพดาน แค่ไม่แนบรอบนี้ — ของที่ไม่ได้แนบยังอยู่ในตาราง
 * และยังโผล่ในหน้าจัดการ ให้เจ้าของระบบยุบของซ้ำหรือปักหมุดใหม่ได้
 */
export async function attachableNotes(
  agentId: string,
  charBudget = ATTACH_CHAR_BUDGET,
): Promise<AgentNoteRow[]> {
  const rows = await db
    .select()
    .from(agentNotes)
    .where(
      and(eq(agentNotes.agentId, agentId), eq(agentNotes.status, "approved")),
    )
    .orderBy(desc(agentNotes.pinned), desc(agentNotes.createdAt));

  const picked: AgentNoteRow[] = [];
  let used = 0;
  for (const row of rows) {
    const size = row.title.length + row.body.length + 8;
    if (used + size > charBudget) continue;
    picked.push(row);
    used += size;
  }
  // เรียงเก่า → ใหม่ตอนแนบ อ่านแล้วเป็นลำดับเวลาที่เข้าใจง่ายกว่า
  return picked.reverse();
}

/** แปลงเป็นข้อความสำหรับต่อท้าย system prompt */
export function renderNotes(notes: readonly AgentNoteRow[]): string {
  if (notes.length === 0) return "";
  const lines = notes.map(
    (note) => `- [${note.id.slice(0, 8)}] ${note.title}: ${note.body}`,
  );
  return (
    "\n\n---\n\nสิ่งที่คุณจำได้จากงานก่อน ๆ (ผ่านการตรวจจากเจ้าของระบบแล้ว):\n" +
    `${lines.join("\n")}\n\n` +
    "ถ้าข้อไหนขัดกับสิ่งที่ผู้ใช้สั่งในครั้งนี้ ให้ทำตามคำสั่งครั้งนี้ " +
    "และถ้าข้อไหนล้าสมัยแล้ว ให้จดข้อใหม่ทับด้วย remember โดยอ้างรหัสในวงเล็บเหลี่ยม"
  );
}

// ── หน้าจัดการ (dashboard) ────────────────────────────────────────────

export async function approveNote(id: string): Promise<AgentNoteRow | undefined> {
  const [row] = await db
    .update(agentNotes)
    .set({ status: "approved", approvedAt: new Date(), updatedAt: new Date() })
    .where(eq(agentNotes.id, id))
    .returning();

  /**
   * โน้ตที่ถูกเขียนทับ ให้เก็บเข้ากรุตอนอนุมัติตัวใหม่ ไม่ใช่ตอนที่เอเจ้นท์เสนอ
   * มิฉะนั้นเอเจ้นท์จะลบความรู้เดิมทิ้งได้เองโดยไม่ผ่านใคร ซึ่งเป็นการเขียน
   * ความจำถาวรทางอ้อม
   */
  if (row?.replacesId) {
    await db
      .update(agentNotes)
      .set({ status: "archived", updatedAt: new Date() })
      .where(eq(agentNotes.id, row.replacesId));
  }
  return row;
}

export async function updateNote(
  id: string,
  fields: { title?: string; body?: string; pinned?: boolean; status?: NoteStatus },
): Promise<AgentNoteRow | undefined> {
  const [row] = await db
    .update(agentNotes)
    .set({ ...fields, updatedAt: new Date() })
    .where(eq(agentNotes.id, id))
    .returning();
  return row;
}

export async function deleteNote(id: string): Promise<boolean> {
  const [row] = await db
    .delete(agentNotes)
    .where(eq(agentNotes.id, id))
    .returning({ id: agentNotes.id });
  return Boolean(row);
}

/** โน้ตหลายข้อพร้อมกัน — ใช้ตอนแสดงว่างานหนึ่ง ๆ ถูกแนบความจำอะไรไปบ้าง */
export async function getNotes(ids: string[]): Promise<AgentNoteRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(agentNotes)
    .where(inArray(agentNotes.id, ids))
    .orderBy(asc(agentNotes.createdAt));
}
