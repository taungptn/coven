import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { listAgents } from "../agents/registry.js";
import { config } from "../config.js";
import { lineActivityChannel } from "./routes.js";
import { db } from "./client.js";
import { modelUsage, taskEvents, tasks, teacherRecords } from "./schema.js";

/**
 * สถานะทีมเอเจ้นท์ — ข้อมูลทั้งหมดมาจากตารางที่บันทึกอยู่แล้ว
 *
 * ไม่มีการเรียกโมเดลในไฟล์นี้แม้แต่ครั้งเดียว การดูว่าทีมทำอะไรอยู่จึงฟรีเสมอ
 * ต่อให้เปิดหน้าจอค้างไว้ทั้งวันก็ไม่มีค่าใช้จ่ายเพิ่ม
 *
 * หมายเหตุเรื่องคำว่า "ออนไลน์" — เอเจ้นท์ไม่ได้ตื่นอยู่ตลอดเวลา มันถูกปลุกเป็นครั้ง ๆ
 * ตอนมีงานเข้า สถานะที่บอกได้จริงจึงมีแค่ "มีงานอยู่ในมือไหม" ไม่ใช่ "ตื่นอยู่ไหม"
 */

/** วันนี้ตามเวลาไทย — ไม่ใช่ตาม UTC ที่ตัดวันตอนบ่ายโมง */
const TODAY = sql`(created_at AT TIME ZONE 'Asia/Bangkok')::date
  = (now() AT TIME ZONE 'Asia/Bangkok')::date`;

export interface RunningTask {
  taskId: string;
  input: string;
  startedAt: Date | null;
  /** สิ่งที่เพิ่งทำล่าสุดในงานนี้ เช่น "เรียก save_certificate_draft" */
  note: string | null;
  /** จำนวน tool ที่เรียกไปแล้วในงานนี้ — ดูออกว่ากำลังจะวนหรือเปล่า */
  toolCalls: number;
}

export interface AgentStatus {
  id: string;
  name: string;
  nameEn: string | null;
  description: string;
  model: string;
  effort: string | null;
  /** true = มีงานอยู่ในมือตอนนี้ */
  working: boolean;
  queued: number;
  running: RunningTask[];
  tasksTotal: number;
  tasksToday: number;
  failedTotal: number;
  costTotal: number;
  costToday: number;
  tokensTotal: number;
  lastActiveAt: Date | null;
}

export async function getTeamStatus(): Promise<AgentStatus[]> {
  const agents = listAgents();
  const ids = agents.map((a) => a.id);
  if (ids.length === 0) return [];

  // นับงานแยกตามสถานะ — คิวรอ กำลังทำ เสร็จ ล้ม อยู่ในคำสั่งเดียว
  const counts = await db
    .select({
      agentId: tasks.agentId,
      status: tasks.status,
      n: sql<number>`count(*)::int`,
      today: sql<number>`count(*) filter (where ${TODAY})::int`,
      // ต้องรับเป็นสตริง — max() ผ่าน sql`` ดิบ ๆ ไม่ผ่านตัวแปลงชนิดของ Drizzle
      // จึงคืน timestamptz มาเป็นข้อความ ไม่ใช่ Date
      last: sql<string | null>`max(coalesce(${tasks.finishedAt}, ${tasks.createdAt}))`,
    })
    .from(tasks)
    .where(inArray(tasks.agentId, ids))
    .groupBy(tasks.agentId, tasks.status);

  const usage = await db
    .select({
      agentId: modelUsage.agentId,
      cost: sql<string>`coalesce(sum(${modelUsage.costUsd}), 0)`,
      costToday: sql<string>`coalesce(sum(${modelUsage.costUsd}) filter (where ${TODAY}), 0)`,
      tokens: sql<number>`coalesce(sum(${modelUsage.inputTokens} + ${modelUsage.outputTokens}
        + ${modelUsage.cacheReadTokens} + ${modelUsage.cacheWriteTokens}), 0)::int`,
    })
    .from(modelUsage)
    .where(inArray(modelUsage.agentId, ids))
    .groupBy(modelUsage.agentId);

  const active = await db
    .select({
      id: tasks.id,
      agentId: tasks.agentId,
      input: tasks.input,
      startedAt: tasks.startedAt,
    })
    .from(tasks)
    .where(and(inArray(tasks.agentId, ids), eq(tasks.status, "running")))
    .orderBy(desc(tasks.startedAt));

  // งานที่กำลังรันมีไม่กี่ใบเสมอ (คิวรันทีละใบ) ยิงรายใบจึงถูกกว่าการ join ทั้งตาราง
  const notes = new Map<string, { note: string | null; toolCalls: number }>();
  for (const row of active) {
    const events = await db
      .select({ type: taskEvents.type, message: taskEvents.message })
      .from(taskEvents)
      .where(eq(taskEvents.taskId, row.id))
      .orderBy(desc(taskEvents.createdAt))
      .limit(20);
    notes.set(row.id, {
      note: events[0]?.message ?? null,
      toolCalls: events.filter((e) => e.type === "tool_call").length,
    });
  }

  return agents.map((agent) => {
    const mine = counts.filter((row) => row.agentId === agent.id);
    const pick = (status: string) => mine.find((row) => row.status === status);
    const money = usage.find((row) => row.agentId === agent.id);
    const running = active
      .filter((row) => row.agentId === agent.id)
      .map((row) => ({
        taskId: row.id,
        input: row.input,
        startedAt: row.startedAt,
        note: notes.get(row.id)?.note ?? null,
        toolCalls: notes.get(row.id)?.toolCalls ?? 0,
      }));

    const lastTimes = mine
      .map((row) => (row.last ? new Date(row.last).getTime() : Number.NaN))
      .filter((value) => Number.isFinite(value));

    return {
      id: agent.id,
      name: agent.name,
      nameEn: agent.nameEn ?? null,
      description: agent.description,
      model: agent.model,
      effort: agent.effort ?? null,
      working: running.length > 0,
      queued: pick("queued")?.n ?? 0,
      running,
      tasksTotal: mine.reduce((sum, row) => sum + row.n, 0),
      tasksToday: mine.reduce((sum, row) => sum + row.today, 0),
      failedTotal: pick("failed")?.n ?? 0,
      costTotal: Number(money?.cost ?? 0),
      costToday: Number(money?.costToday ?? 0),
      tokensTotal: money?.tokens ?? 0,
      lastActiveAt:
        lastTimes.length > 0 ? new Date(Math.max(...lastTimes)) : null,
    };
  });
}

export interface ActivityRow {
  taskId: string;
  agentId: string;
  type: string;
  message: string | null;
  createdAt: Date;
}

/** เหตุการณ์ล่าสุดของทั้งทีม เรียงใหม่ไปเก่า — ใช้เป็นฟีดหน้าห้องทีม */
export async function getRecentActivity(limit = 40): Promise<ActivityRow[]> {
  return db
    .select({
      taskId: taskEvents.taskId,
      agentId: tasks.agentId,
      type: taskEvents.type,
      message: taskEvents.message,
      createdAt: taskEvents.createdAt,
    })
    .from(taskEvents)
    .innerJoin(tasks, eq(tasks.id, taskEvents.taskId))
    .orderBy(desc(taskEvents.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export interface ChatterRow {
  taskId: string;
  fromAgent: string;
  toAgent: string;
  brief: string;
  reply: string | null;
  status: string;
  at: Date;
}

/**
 * บทสนทนาระหว่างเอเจ้นท์ — แสดงอย่างเดียว ไม่ใช่ห้องที่เอเจ้นท์เข้ามาคุย
 *
 * ตอนนี้ที่มาเดียวคือ tool delegate: ตัวแม่เรียบเรียงโจทย์ส่งให้ผู้เชี่ยวชาญ
 * (task ลูกที่มี parent_task_id) แล้วผลของลูกคือคำตอบ
 *
 * ยังเป็นทางเดียว — ผลไม่ได้วิ่งกลับเข้าตัวแม่ ทางกลับอยู่ในเฟส G ที่ยังไม่ได้ทำ
 */
export async function getAgentChatter(limit = 30): Promise<ChatterRow[]> {
  const parent = alias(tasks, "parent");
  return db
    .select({
      taskId: tasks.id,
      fromAgent: parent.agentId,
      toAgent: tasks.agentId,
      brief: tasks.input,
      reply: tasks.result,
      status: tasks.status,
      at: tasks.createdAt,
    })
    .from(tasks)
    .innerJoin(parent, eq(parent.id, tasks.parentTaskId))
    .orderBy(desc(tasks.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export interface TroubleTask {
  id: string;
  agentId: string;
  source: string;
  input: string;
  status: string;
  error: string | null;
  createdAt: Date;
  /** งานนี้เคยถูกส่งกลับเข้าคิวมาแล้วหรือยัง */
  retried: boolean;
}

/** งานที่ค้างเกินควรจะถือว่าติด ไม่ใช่แค่ช้า — งานปกติจบใน ~10 วินาที */
const STUCK_MINUTES = 10;

/**
 * งานที่ต้องให้คนมาดู — ล้มเหลว หรือค้างในคิวนานผิดปกติ
 *
 * ก่อนหน้านี้เรื่องพวกนี้ไปโผล่แค่ห้อง #alerts แล้วจมหายไปกับข้อความอื่น
 * ผลคือเกียรติบัตรของครูหายไปเงียบ ๆ โดยครูเข้าใจว่าส่งเรียบร้อยแล้ว
 */
export async function getTroubleTasks(limit = 20): Promise<TroubleTask[]> {
  const rows = await db
    .select({
      id: tasks.id,
      agentId: tasks.agentId,
      source: tasks.source,
      input: tasks.input,
      status: tasks.status,
      error: tasks.error,
      createdAt: tasks.createdAt,
      retried: sql<boolean>`exists (
        select 1 from task_events e
        where e.task_id = ${tasks.id} and e.type = 'requeued')`,
    })
    .from(tasks)
    .where(
      sql`${tasks.status} = 'failed'
        or (${tasks.status} in ('queued', 'running')
            and ${tasks.createdAt} < now() - interval '${sql.raw(String(STUCK_MINUTES))} minutes')`,
    )
    .orderBy(desc(tasks.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
  return rows;
}

export interface DaySpend {
  day: string;
  costUsd: number;
  calls: number;
}

/** ค่าใช้จ่ายรายวันตามเวลาไทย — วันที่ไม่มีการเรียกโมเดลก็ต้องมีแท่งศูนย์ */
export async function getSpendByDay(days = 14): Promise<DaySpend[]> {
  const span = Math.min(Math.max(days, 1), 90);
  const rows = await db
    .select({
      day: sql<string>`to_char((${modelUsage.createdAt} AT TIME ZONE 'Asia/Bangkok')::date, 'YYYY-MM-DD')`,
      costUsd: sql<string>`sum(${modelUsage.costUsd})`,
      calls: sql<number>`count(*)::int`,
    })
    .from(modelUsage)
    .where(
      // ต้องฝังตัวเลขตรง ๆ ไม่ใช่ผูกเป็นพารามิเตอร์ — Postgres แก้ชนิดของ
      // date - $1 ไม่ออก แล้วโยน "operator does not exist: date > integer"
      // ค่า span ผ่าน clamp เป็นจำนวนเต็ม 1..90 มาแล้ว จึงฝังได้อย่างปลอดภัย
      sql`(${modelUsage.createdAt} AT TIME ZONE 'Asia/Bangkok')::date
        > (now() AT TIME ZONE 'Asia/Bangkok')::date - ${sql.raw(String(span))}`,
    )
    .groupBy(sql`1`);

  const found = new Map(rows.map((r) => [r.day, r]));
  const out: DaySpend[] = [];
  const today = new Date();
  for (let back = span - 1; back >= 0; back--) {
    const d = new Date(today.getTime() - back * 86400000);
    // เวลาไทยเร็วกว่า UTC 7 ชม. ขยับก่อนตัดเป็นวันที่ ไม่งั้นช่วงเช้ามืดจะเพี้ยนไปหนึ่งวัน
    const key = new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);
    const hit = found.get(key);
    out.push({
      day: key,
      costUsd: Number(hit?.costUsd ?? 0),
      calls: hit?.calls ?? 0,
    });
  }
  return out;
}

export interface LinkStatus {
  key: string;
  label: string;
  on: boolean;
  /** true = ขาดแล้วระบบทำงานหลักไม่ได้ ต้องเห็นเสมอแม้ตอนดับ */
  core: boolean;
  /** อธิบายว่าถ้าดับอยู่ ระบบเสียอะไรไป */
  note: string;
  lastUsedAt: Date | null;
}

/**
 * สถานะการเชื่อมต่อกับระบบข้างนอก
 *
 * ทุกทางเปิด/ปิดตามค่าใน .env และถ้าค่าหาย ระบบจะเงียบไปเฉย ๆ ไม่มี error
 * ให้เห็น — ตั้งใจให้เป็นแบบนั้นเพื่อไม่ให้แอปตายตอน deploy ก่อนเติมคีย์
 * แต่แปลว่าต้องมีที่ให้มองเห็นว่าอันไหนดับอยู่ ไม่งั้นไม่มีใครรู้เลย
 */
export async function getIntegrationHealth(): Promise<LinkStatus[]> {
  const lastOf = async (source: string): Promise<Date | null> => {
    const [row] = await db
      .select({ at: sql<string | null>`max(${tasks.createdAt})` })
      .from(tasks)
      .where(eq(tasks.source, source));
    return row?.at ? new Date(row.at) : null;
  };

  const [lastLine, lastDiscord] = await Promise.all([
    lastOf("line"),
    lastOf("discord"),
  ]);

  const [drive] = await db
    .select({ at: sql<string | null>`max(${teacherRecords.updatedAt})` })
    .from(teacherRecords)
    .where(sql`${teacherRecords.driveFileId} is not null`);

  /**
   * แสดงเฉพาะทางหลัก กับทางเสริมที่เปิดใช้อยู่จริง
   *
   * ทางเสริมที่ตั้งใจไม่เปิด (เช่นยังไม่ทำห้องรายงาน LINE) ไม่ใช่ปัญหาที่ต้องเตือน
   * ปล่อยให้โชว์เป็นจุดเทาค้างไว้จะกลายเป็นเสียงรบกวนที่คนเลิกมอง
   * แล้ววันที่ทางหลักดับจริงจะไม่มีใครสังเกตเห็น
   */
  const all: LinkStatus[] = [
    {
      key: "line",
      core: true,
      label: "LINE OA",
      on: config.line.enabled,
      note: "ครูส่งเกียรติบัตรเข้ามาไม่ได้",
      lastUsedAt: lastLine,
    },
    {
      key: "drive",
      core: true,
      label: "Google Drive",
      on: config.googleDrive.enabled,
      note: "ภาพจะค้างอยู่บนเซิร์ฟเวอร์ ไม่ขึ้นไดรฟ์",
      lastUsedAt: drive?.at ? new Date(drive.at) : null,
    },
    {
      key: "discord",
      core: true,
      label: "Discord",
      on: config.discord.enabled,
      note: "สั่งงานผ่าน Discord ไม่ได้ และไม่มีการแจ้งเตือน",
      lastUsedAt: lastDiscord,
    },
    {
      key: "lineRoom",
      core: false,
      label: "ห้องรายงาน LINE",
      on: Boolean(await lineActivityChannel()),
      note: "น้องมุดสังรายงานความเคลื่อนไหวของ LINE ไม่ได้",
      lastUsedAt: null,
    },
    {
      key: "myoffice",
      core: false,
      label: "MyOffice",
      on: config.myoffice.enabled,
      note: "ไม่มีการเฝ้าดูหนังสือราชการ",
      lastUsedAt: null,
    },
  ];
  return all.filter((l) => l.core || l.on);
}
