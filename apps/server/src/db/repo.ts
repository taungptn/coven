import type {
  TaskDTO,
  TaskEventDTO,
  TaskEventType,
  TaskFileDTO,
  TaskSource,
  TaskStatus,
  UsageSummaryDTO,
} from "@coven/shared";
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";

import { db } from "./client.js";
import {
  modelUsage,
  monitoredDocuments,
  myofficeSourceState,
  taskEvents,
  taskFiles,
  tasks,
  type MonitoredDocumentRow,
  type TaskFileRow,
  type TaskRow,
} from "./schema.js";

export interface CreateTaskArgs {
  source: TaskSource;
  sourceRef?: string | null;
  /** ข้อความต้นทางใน Discord — ใช้ตอบกลับใต้คำถามเดิม */
  sourceMessageId?: string | null;
  parentTaskId?: string | null;
  agentId: string;
  input: string;
  /** ชื่อขั้นในสายพาน เช่น "ร่างหนังสือ" — ไม่ใส่ = งานเดี่ยว */
  stage?: string | null;
}

/**
 * ทุก task ต้องรู้ว่าตัวเองอยู่ในงานชิ้นไหน
 *
 * ตัวแม่ชี้หาตัวเอง ลูกทุกชั้นชี้หาตัวแม่ตัวเดียวกัน — ทำให้ "งานชิ้นนี้ใช้เงินไปเท่าไหร่"
 * และ "ถึงขั้นไหนแล้ว" ตอบได้ในคำสั่งเดียว ไม่ว่าสายจะลึกแค่ไหน
 */
export async function createTask(args: CreateTaskArgs): Promise<TaskRow> {
  const parent = args.parentTaskId
    ? await getTask(args.parentTaskId)
    : undefined;
  const rootTaskId = parent?.rootTaskId ?? parent?.id ?? null;
  // ขั้นถัดจากที่มีอยู่ในกลุ่ม — งานเดี่ยวเริ่มที่ ๑ เสมอ
  const stageNo = rootTaskId ? (await countGroupTasks(rootTaskId)) + 1 : 1;

  const [row] = await db
    .insert(tasks)
    .values({
      source: args.source,
      sourceRef: args.sourceRef ?? null,
      sourceMessageId: args.sourceMessageId ?? null,
      parentTaskId: args.parentTaskId ?? null,
      rootTaskId,
      stage: args.stage ?? null,
      stageNo,
      agentId: args.agentId,
      input: args.input,
      status: "queued",
    })
    .returning();

  if (!row) throw new Error("สร้าง task ไม่สำเร็จ");
  if (row.rootTaskId) return row;

  // ตัวแม่รู้ id ของตัวเองหลังแทรกเท่านั้น จึงต้องเติมเป็นรอบที่สอง
  const [updated] = await db
    .update(tasks)
    .set({ rootTaskId: row.id })
    .where(eq(tasks.id, row.id))
    .returning();
  return updated ?? { ...row, rootTaskId: row.id };
}

async function countGroupTasks(rootTaskId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(eq(tasks.rootTaskId, rootTaskId));
  return row?.n ?? 0;
}

/**
 * บันทึกข้อความที่ระบบโพสต์เองไว้เป็น task ที่เสร็จแล้ว
 *
 * ไม่ได้เรียกโมเดลเลย แต่ทำให้ข้อความนั้นกลายเป็น context ของ thread นั้น
 * เวลาผู้ใช้ถามต่อใน thread เดียวกัน โฟ้ดโฟ้ดจึงรู้ว่ากำลังพูดถึงอะไร
 */
export async function recordSystemMessage(args: {
  sourceRef: string;
  agentId: string;
  input: string;
  result: string;
}): Promise<TaskRow> {
  const now = new Date();
  const [row] = await db
    .insert(tasks)
    .values({
      source: "discord",
      sourceRef: args.sourceRef,
      agentId: args.agentId,
      input: args.input,
      status: "done",
      result: args.result,
      stageNo: 1,
      startedAt: now,
      finishedAt: now,
    })
    .returning();

  if (!row) throw new Error("บันทึกข้อความระบบไม่สำเร็จ");

  const [updated] = await db
    .update(tasks)
    .set({ rootTaskId: row.id })
    .where(eq(tasks.id, row.id))
    .returning();
  return updated ?? row;
}

export async function getTask(id: string): Promise<TaskRow | undefined> {
  const [row] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  return row;
}

export async function markTaskRunning(id: string): Promise<void> {
  await db
    .update(tasks)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(tasks.id, id));
}

export async function markTaskDone(id: string, result: string): Promise<void> {
  await db
    .update(tasks)
    .set({ status: "done", result, error: null, finishedAt: new Date() })
    .where(eq(tasks.id, id));
}

export async function markTaskFailed(id: string, error: string): Promise<void> {
  await db
    .update(tasks)
    .set({ status: "failed", error, finishedAt: new Date() })
    .where(eq(tasks.id, id));
}

export interface PendingTask {
  id: string;
  agentId: string;
  status: string;
  input: string;
  stage: string | null;
  createdAt: Date;
}

/**
 * งานที่ยังไม่จบ — เข้าคิวอยู่หรือกำลังทำ
 *
 * ใช้ตอบคำถาม "ตอนนี้ค้างอะไรอยู่" จาก Discord โดยไม่ต้องเปิดหน้าเว็บ
 * ไม่รวมงานที่จบแล้ว เพราะงานที่จบแล้วไม่มีอะไรให้ทำต่อ — ของที่ "รอเราตอบ"
 * นับเป็นจบในสายตาระบบ (เอเจ้นท์ถามกลับแล้วปิดเทิร์นไป) จึงไม่โผล่ในรายการนี้
 */
export async function listPendingTasks(
  sourceRef?: string,
): Promise<PendingTask[]> {
  return db
    .select({
      id: tasks.id,
      agentId: tasks.agentId,
      status: tasks.status,
      input: tasks.input,
      stage: tasks.stage,
      createdAt: tasks.createdAt,
    })
    .from(tasks)
    .where(
      and(
        inArray(tasks.status, ["queued", "running"]),
        ...(sourceRef ? [eq(tasks.sourceRef, sourceRef)] : []),
      ),
    )
    .orderBy(asc(tasks.createdAt));
}

/**
 * ยกเลิกงาน — ตั้งสถานะไว้ให้ทั้ง worker และลูปในรันไทม์เห็น
 *
 * ไม่ลบ job ออกจากคิวของ pg-boss เพราะการไปยุ่งกับคิวโดยตรงพลาดแล้วเจ็บกว่า
 * (ลบผิดใบ หรือลบไม่ทันตอนมันเพิ่งถูกหยิบ) — ใช้วิธีให้ฝั่งที่ทำงานเช็คสถานะเอง
 * แทน: worker ข้ามใบที่ถูกยกเลิกก่อนเริ่ม และรันไทม์หยุดระหว่างรอบถ้าถูกยกเลิกกลางทาง
 *
 * คืน false เมื่อยกเลิกไม่ได้เพราะงานจบไปแล้ว — ผู้เรียกต้องบอกผู้ใช้ตามจริง
 */
export async function cancelTask(id: string): Promise<boolean> {
  const done = await db
    .update(tasks)
    .set({ status: "cancelled", error: "ยกเลิกโดยเจ้าของระบบ", finishedAt: new Date() })
    .where(and(eq(tasks.id, id), inArray(tasks.status, ["queued", "running"])))
    .returning({ id: tasks.id });
  return done.length > 0;
}

/** ถูกสั่งยกเลิกไประหว่างทางไหม — รันไทม์เรียกทุกรอบ */
export async function isCancelled(id: string): Promise<boolean> {
  const [row] = await db
    .select({ status: tasks.status })
    .from(tasks)
    .where(eq(tasks.id, id))
    .limit(1);
  return row?.status === "cancelled";
}

/**
 * งานที่ค้างสถานะ running ตอนระบบบูต แปลว่า worker ถูกฆ่าไปพร้อมงานนั้น
 *
 * เดิมปิดเป็น failed ทิ้งไปเลย ผลคือ **เกียรติบัตรที่ครูเพิ่งส่งหายไปทุกครั้งที่ deploy**
 * ครูได้ข้อความว่าระบบขัดข้องทั้งที่ไม่มีอะไรผิด — งานยังไม่เคยถูกทำจนจบด้วยซ้ำ
 * จึงส่งกลับเข้าคิวให้ทำใหม่แทน
 *
 * ส่งกลับได้ครั้งเดียวต่องาน กันงานที่ทำให้เซิร์ฟเวอร์ล้มวนกลับมาล้มซ้ำไม่รู้จบ
 * ครั้งที่สองปิดเป็น failed ตามเดิม คืนค่าเป็นจำนวน {ส่งกลับคิว, ปิดทิ้ง}
 */
export async function recoverStaleRunningTasks(
  requeue: (taskId: string) => Promise<void>,
): Promise<{ requeued: number; failed: number }> {
  const stale = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.status, "running"));
  if (stale.length === 0) return { requeued: 0, failed: 0 };

  let requeued = 0;
  let failed = 0;

  for (const { id } of stale) {
    const tried = await db
      .select({ id: taskEvents.id })
      .from(taskEvents)
      .where(and(eq(taskEvents.taskId, id), eq(taskEvents.type, "requeued")));

    if (tried.length > 0) {
      const reason =
        "เซิร์ฟเวอร์ปิดระหว่างทำงานสองครั้งติดกัน งานนี้จึงถูกยกเลิก";
      await markTaskFailed(id, reason);
      await addTaskEvent(id, "failed", reason);
      failed += 1;
      continue;
    }

    await db
      .update(tasks)
      .set({ status: "queued", startedAt: null })
      .where(eq(tasks.id, id));
    await addTaskEvent(id, "requeued", "เซิร์ฟเวอร์รีสตาร์ตระหว่างทำงาน ส่งกลับเข้าคิวให้ทำใหม่");
    await requeue(id);
    requeued += 1;
  }

  return { requeued, failed };
}

/**
 * ส่งงานที่ล้มเหลวหรือค้างกลับเข้าคิวใหม่
 *
 * ล้างสถานะเดิมให้หมดก่อน ไม่งั้น worker จะเห็น error เก่าติดอยู่แล้วสับสน
 * ผู้เรียกเป็นคนสั่ง enqueue เอง เพื่อไม่ให้ชั้นฐานข้อมูลต้องรู้จักคิว
 */
export async function requeueTask(taskId: string): Promise<boolean> {
  const [row] = await db
    .update(tasks)
    .set({
      status: "queued",
      error: null,
      startedAt: null,
      finishedAt: null,
    })
    .where(eq(tasks.id, taskId))
    .returning({ id: tasks.id });
  if (!row) return false;
  await addTaskEvent(taskId, "requeued", "ผู้ดูแลสั่งให้ทำใหม่จากหน้า dashboard");
  return true;
}

/**
 * ลบงานทิ้งทั้งใบ
 *
 * task_files / task_events / record_drafts ผูกแบบ cascade จึงหายตามไปเอง
 * ส่วน teacher_records ตั้ง source_task_id เป็น null — ผลงานที่บันทึกไปแล้ว
 * ต้องไม่หายไปเพราะลบงานที่เป็นต้นทาง
 */
export async function deleteTask(taskId: string): Promise<boolean> {
  const [row] = await db
    .delete(tasks)
    .where(eq(tasks.id, taskId))
    .returning({ id: tasks.id });
  return Boolean(row);
}

export async function addTaskEvent(
  taskId: string,
  type: TaskEventType,
  message?: string,
  data?: unknown,
): Promise<void> {
  await db.insert(taskEvents).values({
    taskId,
    type,
    message: message ?? null,
    data: data === undefined ? null : data,
  });
}

export interface AddTaskFileArgs {
  taskId: string;
  filename: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export async function addTaskFile(args: AddTaskFileArgs): Promise<TaskFileRow> {
  const [row] = await db.insert(taskFiles).values(args).returning();
  if (!row) throw new Error("บันทึกไฟล์แนบไม่สำเร็จ");
  return row;
}

/**
 * ผูกไฟล์แนบของ task ต้นทางเข้ากับ task ปลายทางด้วย
 * ไฟล์บนดิสก์ยังเป็นก้อนเดิม (ต้นฉบับอยู่ที่เดียว) แค่เพิ่มแถวอ้างอิง
 * ใช้ตอนส่งงานต่อ เพื่อให้ผู้เชี่ยวชาญเห็นไฟล์ที่ผู้ใช้แนบมาแต่แรก
 */
export async function copyTaskFiles(
  fromTaskId: string,
  toTaskId: string,
): Promise<number> {
  const source = await listTaskFiles(fromTaskId);
  if (source.length === 0) return 0;

  await db.insert(taskFiles).values(
    source.map((file) => ({
      taskId: toTaskId,
      filename: file.filename,
      storagePath: file.storagePath,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    })),
  );

  return source.length;
}

export async function listTaskFiles(taskId: string): Promise<TaskFileRow[]> {
  return db
    .select()
    .from(taskFiles)
    .where(eq(taskFiles.taskId, taskId))
    .orderBy(asc(taskFiles.createdAt));
}

export interface RecordUsageArgs {
  taskId: string | null;
  agentId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export async function recordUsage(args: RecordUsageArgs): Promise<void> {
  await db.insert(modelUsage).values({
    taskId: args.taskId,
    agentId: args.agentId,
    model: args.model,
    inputTokens: args.inputTokens,
    outputTokens: args.outputTokens,
    cacheReadTokens: args.cacheReadTokens,
    cacheWriteTokens: args.cacheWriteTokens,
    costUsd: args.costUsd.toFixed(6),
  });
}

/**
 * บทสนทนาก่อนหน้าใน thread เดียวกัน (Discord) — เอาเฉพาะที่ทำสำเร็จแล้ว
 * ใช้ต่อ context ให้ agent จำเรื่องที่คุยค้างไว้ได้
 *
 * คืนของ **ทุกตัว** ในที่นั้นพร้อม agentId — ใน thread เดียวกันมีหลายตัวทำงานได้
 * (โฟ้ดโฟ้ดรับเรื่อง กุ้บกิ้บร่างเอกสาร) ผู้เรียกต้องแยกเองว่าตาไหนเป็นของใคร
 * เพราะของตัวอื่นห้าม replay เป็นคำพูดของตัวเอง (ดู splitHistory ใน agents/runtime.ts)
 *
 * เคยกรองด้วย agentId ตั้งแต่ชั้นนี้ ซึ่งกันการปนได้แต่ทำให้ทุกตัวไม่เห็นกันเลย —
 * พารามิเตอร์ agentId ยังอยู่สำหรับผู้เรียกที่ต้องการของตัวเดียวจริง ๆ
 */
/** ค่าเริ่มต้นของ "จำย้อนหลังกี่ตาสนทนา" — แก้รายตัวได้ที่ historyLimit ในหน้าจัดการ */
export const DEFAULT_HISTORY_TURNS = 10;

export async function getConversationHistory(
  sourceRef: string,
  excludeTaskId: string,
  limit = DEFAULT_HISTORY_TURNS,
  agentId?: string,
): Promise<Array<{ agentId: string; input: string; result: string }>> {
  const rows = await db
    .select({ agentId: tasks.agentId, input: tasks.input, result: tasks.result })
    .from(tasks)
    .where(
      and(
        eq(tasks.sourceRef, sourceRef),
        eq(tasks.status, "done"),
        ne(tasks.id, excludeTaskId),
        ...(agentId ? [eq(tasks.agentId, agentId)] : []),
      ),
    )
    .orderBy(desc(tasks.createdAt))
    .limit(limit);

  return rows
    .filter((row) => row.result !== null)
    .map((row) => ({
      agentId: row.agentId,
      input: row.input,
      result: row.result as string,
    }))
    .reverse();
}

function toFileDTO(row: TaskFileRow): TaskFileDTO {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
  };
}

export function toTaskDTO(
  row: TaskRow,
  files?: TaskFileRow[],
  events?: TaskEventDTO[],
): TaskDTO {
  return {
    id: row.id,
    source: row.source as TaskSource,
    sourceRef: row.sourceRef,
    parentTaskId: row.parentTaskId,
    agentId: row.agentId,
    input: row.input,
    status: row.status as TaskStatus,
    result: row.result,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    ...(files ? { files: files.map(toFileDTO) } : {}),
    ...(events ? { events } : {}),
  };
}

export async function getTaskDetail(id: string): Promise<TaskDTO | undefined> {
  const row = await getTask(id);
  if (!row) return undefined;

  const [files, eventRows] = await Promise.all([
    listTaskFiles(id),
    db
      .select()
      .from(taskEvents)
      .where(eq(taskEvents.taskId, id))
      .orderBy(asc(taskEvents.createdAt)),
  ]);

  const events: TaskEventDTO[] = eventRows.map((event) => ({
    id: event.id,
    type: event.type as TaskEventType,
    message: event.message,
    data: event.data,
    createdAt: event.createdAt.toISOString(),
  }));

  return toTaskDTO(row, files, events);
}

export async function listTasks(limit = 50): Promise<TaskDTO[]> {
  const rows = await db
    .select()
    .from(tasks)
    .orderBy(desc(tasks.createdAt))
    .limit(limit);
  return rows.map((row) => toTaskDTO(row));
}

export async function getUsageSummary(days = 30): Promise<UsageSummaryDTO[]> {
  // คำนวณจุดตัดใน JS แล้วส่งเป็น timestamp — เลี่ยงปัญหา type ของ parameter ใน interval
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const rows = await db
    .select({
      day: sql<string>`to_char(${modelUsage.createdAt}, 'YYYY-MM-DD')`,
      agentId: modelUsage.agentId,
      model: modelUsage.model,
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`sum(${modelUsage.inputTokens})::int`,
      outputTokens: sql<number>`sum(${modelUsage.outputTokens})::int`,
      cacheReadTokens: sql<number>`sum(${modelUsage.cacheReadTokens})::int`,
      cacheWriteTokens: sql<number>`sum(${modelUsage.cacheWriteTokens})::int`,
      costUsd: sql<string>`sum(${modelUsage.costUsd})`,
    })
    .from(modelUsage)
    .where(sql`${modelUsage.createdAt} > ${cutoff}`)
    .groupBy(
      sql`to_char(${modelUsage.createdAt}, 'YYYY-MM-DD')`,
      modelUsage.agentId,
      modelUsage.model,
    )
    .orderBy(sql`to_char(${modelUsage.createdAt}, 'YYYY-MM-DD') desc`);

  return rows.map((row) => ({
    day: row.day,
    agentId: row.agentId,
    model: row.model,
    calls: row.calls,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    costUsd: Number(row.costUsd ?? 0),
  }));
}


// ---------- เฝ้าดูหนังสือจาก MyOffice ----------

export interface UpsertDocumentArgs {
  source: string;
  externalId: string;
  title: string;
  sender: string | null;
  regNumber: string | null;
  receiptNo: string | null;
  sentAtText: string | null;
  detailUrl: string;
}


/**
 * บันทึกหนังสือที่พบ แล้วคืนเฉพาะ "ฉบับที่ไม่เคยเห็นมาก่อน"
 *
 * อาศัย unique(source, external_id) + onConflictDoNothing
 * ฐานข้อมูลเป็นตัวตัดสินว่าอะไรใหม่ ไม่ใช่โค้ด จึงไม่มีปัญหาแม้รันซ้อนกัน
 */
/**
 * เคยตรวจแฟ้มนี้ไปแล้วหรือยัง
 *
 * ต้องแยกจากการนับจำนวนเอกสาร เพราะแฟ้มที่ยังไม่มีเอกสารเลยก็ถือว่าตรวจแล้ว
 * ถ้าใช้จำนวนเอกสารเป็นตัวตัดสิน เอกสารฉบับแรกที่เข้ามาจะถูกมองว่าเป็น
 * "การบันทึกครั้งแรก" แล้วเงียบไป ซึ่งคือฉบับที่ควรแจ้งที่สุด
 */
export async function markSourceSeeded(source: string): Promise<void> {
  await db
    .insert(myofficeSourceState)
    .values({ source })
    .onConflictDoNothing();
}

export async function hasSeededSource(source: string): Promise<boolean> {
  const [row] = await db
    .select({ source: myofficeSourceState.source })
    .from(myofficeSourceState)
    .where(eq(myofficeSourceState.source, source))
    .limit(1);
  return Boolean(row);
}

export async function recordDocuments(
  docs: UpsertDocumentArgs[],
  { silent }: { silent: boolean },
): Promise<MonitoredDocumentRow[]> {
  if (docs.length === 0) return [];

  const now = new Date();
  return db
    .insert(monitoredDocuments)
    .values(
      docs.map((doc) => ({
        ...doc,
        // รันครั้งแรก: ทำเครื่องหมายว่าแจ้งแล้ว จะได้ไม่แจ้งย้อนหลังทั้งกระดาน
        notifiedAt: silent ? now : null,
      })),
    )
    .onConflictDoNothing()
    .returning();
}

/** หนังสือที่ยังแจ้งไม่สำเร็จ — รวมของรอบก่อนที่ Discord ล่ม จึงแจ้งซ้ำได้ */
export async function listPendingDocuments(): Promise<MonitoredDocumentRow[]> {
  return db
    .select()
    .from(monitoredDocuments)
    .where(isNull(monitoredDocuments.notifiedAt))
    .orderBy(asc(monitoredDocuments.firstSeenAt));
}

/**
 * หนังสือที่เข้ามาในช่วงหลัง — ใช้เขียน Second Brain ให้ ChatGPT/Codex รู้ว่าเพิ่งมีอะไรเข้ามา
 * นับจากวันที่ระบบเห็นครั้งแรก (first_seen_at) ไม่ใช่วันที่ในหนังสือ ซึ่งเป็นข้อความอ่านอย่างเดียว
 */
export async function listRecentDocuments(days: number): Promise<MonitoredDocumentRow[]> {
  return db
    .select()
    .from(monitoredDocuments)
    .where(gte(monitoredDocuments.firstSeenAt, new Date(Date.now() - days * 86_400_000)))
    .orderBy(desc(monitoredDocuments.firstSeenAt));
}

export async function markDocumentsNotified(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(monitoredDocuments)
    .set({ notifiedAt: new Date() })
    .where(inArray(monitoredDocuments.id, ids));
}
