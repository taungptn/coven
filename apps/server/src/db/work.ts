import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { db } from "./client.js";
import {
  boardNotes,
  modelUsage,
  tasks,
  type BoardNoteRow,
  type TaskRow,
} from "./schema.js";

/**
 * "งานหนึ่งชิ้น" — task แม่กับ task ลูกทุกชั้นที่แตกออกไป
 *
 * ไฟล์นี้ตอบสามคำถามที่ต้องตอบเมื่อมีหลายเอเจ้นท์ช่วยกันทำงานชิ้นเดียว:
 *   งานนี้ถึงขั้นไหนแล้ว · ใช้เงินไปเท่าไหร่ · ระหว่างทางมีอะไรวางไว้บนกระดานบ้าง
 */

// ── กระดานงาน ────────────────────────────────────────────────────────

export type BoardKind = "brief" | "result" | "note";

export interface AddBoardNoteArgs {
  rootTaskId: string;
  taskId?: string | null;
  agentId: string;
  kind: BoardKind;
  title?: string | null;
  body: string;
}

/** โน้ตยาวเกินนี้ถูกตัด — กระดานคือที่วางใจความ ไม่ใช่ที่เก็บเอกสารฉบับเต็ม */
const MAX_NOTE_CHARS = 4000;

export async function addBoardNote(
  args: AddBoardNoteArgs,
): Promise<BoardNoteRow> {
  const body =
    args.body.length > MAX_NOTE_CHARS
      ? `${args.body.slice(0, MAX_NOTE_CHARS)}\n…(ตัดเพราะยาวเกิน)`
      : args.body;

  const [row] = await db
    .insert(boardNotes)
    .values({
      rootTaskId: args.rootTaskId,
      taskId: args.taskId ?? null,
      agentId: args.agentId,
      kind: args.kind,
      title: args.title ?? null,
      body,
    })
    .returning();

  if (!row) throw new Error("เขียนกระดานงานไม่สำเร็จ");
  return row;
}

export async function listBoardNotes(
  rootTaskId: string,
  limit = 40,
): Promise<BoardNoteRow[]> {
  return db
    .select()
    .from(boardNotes)
    .where(eq(boardNotes.rootTaskId, rootTaskId))
    .orderBy(asc(boardNotes.createdAt))
    .limit(limit);
}

const KIND_LABELS: Record<string, string> = {
  brief: "โจทย์ที่ส่งต่อ",
  result: "ผลของขั้นนี้",
  note: "บันทึกระหว่างทาง",
};

/**
 * แปลงกระดานเป็นข้อความสำหรับแนบเข้า context
 *
 * แนบทั้งกระดานไปเลยแทนที่จะให้เอเจ้นท์เรียก tool อ่าน — งานหนึ่งชิ้นมีโน้ตไม่กี่ข้อ
 * การเสียเทิร์นหนึ่งรอบ (สองคำขอ) เพื่อไปหยิบของที่แนบไปพร้อมกันได้ตั้งแต่แรก
 * แพงกว่าตัวโน้ตเองหลายเท่า
 *
 * ผู้เรียกเป็นคนคัดโน้ตที่ซ้ำกับโจทย์ของตัวเองออกก่อน (ดู runtime)
 */
export function renderBoard(
  notes: readonly BoardNoteRow[],
  agentName: (agentId: string) => string,
): string | undefined {
  if (notes.length === 0) return undefined;

  const lines = notes.map((note) => {
    const kind = KIND_LABELS[note.kind] ?? note.kind;
    const head = note.title ? `${kind}: ${note.title}` : kind;
    return `[${agentName(note.agentId)} · ${head}]\n${note.body}`;
  });

  return `กระดานงานของงานชิ้นนี้ (สิ่งที่ทีมทำไปแล้ว):\n\n${lines.join("\n\n")}`;
}

// ── สถานะหลายขั้น ────────────────────────────────────────────────────

export interface StageRow {
  taskId: string;
  stageNo: number;
  stage: string | null;
  agentId: string;
  status: string;
  input: string;
  result: string | null;
  error: string | null;
  costUsd: number;
  createdAt: Date;
  finishedAt: Date | null;
}

/**
 * ทุกขั้นของงานชิ้นหนึ่ง เรียงตามลำดับ พร้อมค่าใช้จ่ายรายขั้น
 *
 * เป็นของที่ต้องมีก่อนจะมีสายพานจริง (สคริปต์ → ภาพ → วิดีโอ) เพราะคำถามว่า
 * "ล้มที่ขั้นไหน ทำใหม่เฉพาะขั้นนั้นได้ไหม" ตอบไม่ได้เลยถ้าไม่รู้ว่ามีกี่ขั้น
 */
export async function getWorkGroup(rootTaskId: string): Promise<StageRow[]> {
  const rows = await db
    .select({
      taskId: tasks.id,
      stageNo: tasks.stageNo,
      stage: tasks.stage,
      agentId: tasks.agentId,
      status: tasks.status,
      input: tasks.input,
      result: tasks.result,
      error: tasks.error,
      createdAt: tasks.createdAt,
      finishedAt: tasks.finishedAt,
      costUsd: sql<string>`coalesce((
        select sum(u.cost_usd) from model_usage u where u.task_id = ${tasks.id}
      ), 0)`,
    })
    .from(tasks)
    .where(eq(tasks.rootTaskId, rootTaskId))
    .orderBy(asc(tasks.stageNo), asc(tasks.createdAt));

  return rows.map((row) => ({
    ...row,
    stageNo: row.stageNo ?? 1,
    costUsd: Number(row.costUsd ?? 0),
  }));
}

// ── เพดานค่าใช้จ่ายต่องานหนึ่งชิ้น ──────────────────────────────────────

/**
 * เงินที่งานชิ้นนี้ใช้ไปแล้วทั้งกลุ่ม
 *
 * นับรวมทุกขั้น ไม่ใช่แค่ขั้นปัจจุบัน — เพดานที่นับเฉพาะขั้นเดียวกันเงินไม่อยู่
 * เพราะสายพานที่แตกลูกสิบใบจ่ายสิบเท่าโดยที่ทุกใบยังอยู่ใต้เพดานของตัวเอง
 */
export async function getGroupCost(rootTaskId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${modelUsage.costUsd}), 0)` })
    .from(modelUsage)
    .innerJoin(tasks, eq(tasks.id, modelUsage.taskId))
    .where(eq(tasks.rootTaskId, rootTaskId));
  return Number(row?.total ?? 0);
}

/** เพดานที่ตั้งไว้เฉพาะงานชิ้นนี้ (อยู่ที่ตัวแม่) — null = ใช้เพดานกลาง */
export async function getGroupBudget(
  rootTaskId: string,
): Promise<number | null> {
  const [row] = await db
    .select({ budget: tasks.budgetUsd })
    .from(tasks)
    .where(eq(tasks.id, rootTaskId));
  return row?.budget === null || row?.budget === undefined
    ? null
    : Number(row.budget);
}

/** ตั้งเพดานเฉพาะงานชิ้นนี้ — ใส่ null เพื่อกลับไปใช้เพดานกลาง */
export async function setGroupBudget(
  rootTaskId: string,
  budgetUsd: number | null,
): Promise<void> {
  await db
    .update(tasks)
    .set({ budgetUsd: budgetUsd === null ? null : budgetUsd.toFixed(6) })
    .where(eq(tasks.id, rootTaskId));
}

/** งานที่ยังทำอยู่ในกลุ่มเดียวกัน — ใช้ตอนต้องหยุดทั้งกลุ่มเพราะเงินหมด */
export async function pendingGroupTasks(
  rootTaskId: string,
): Promise<TaskRow[]> {
  return db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.rootTaskId, rootTaskId),
        inArray(tasks.status, ["queued", "running"]),
      ),
    );
}
