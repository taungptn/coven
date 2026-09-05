import { desc, eq } from "drizzle-orm";

import type { AgentDefinition, Effort } from "../agents/types.js";
import { TOOL_NAMES, type ToolName } from "../tools/types.js";
import { db } from "./client.js";
import {
  agentOverrides,
  agentVersions,
  skillOverrides,
  type AgentVersionRow,
} from "./schema.js";

/**
 * ค่าเอเจ้นท์ที่แก้ได้จากหน้าเว็บ
 *
 * หลักการเดียวกับ "ข้อความตอบกลับ": ค่าเริ่มต้นอยู่ในโค้ด · ค่าที่แก้อยู่ในฐานข้อมูล ·
 * หน้าเว็บแก้ทับ · "คืนค่าเดิม" = ลบแถวทิ้ง
 *
 * **แคชไว้ในหน่วยความจำ** เพราะ getAgent() ถูกเรียกจากที่ที่เป็นฟังก์ชันธรรมดา
 * (ตัวสร้าง tool, ป้ายชื่อใน Discord, หน้าสถานะทีม) การเปลี่ยนให้เป็น async
 * ทั้งสายเพื่ออ่านค่าไม่กี่ค่าคือการรื้อที่ไม่ได้อะไรกลับมา
 */

/** ฟิลด์ที่แก้จากหน้าเว็บได้ — นอกเหนือจากนี้ต้องแก้ในโค้ด */
export interface AgentPatch {
  name?: string;
  description?: string;
  systemPrompt?: string;
  allowedTools?: ToolName[];
  model?: string;
  effort?: Effort | null;
  maxTokens?: number;
  historyLimit?: number | null;
  attachFiles?: boolean;
  memory?: boolean;
}

const EDITABLE_KEYS = [
  "name",
  "description",
  "systemPrompt",
  "allowedTools",
  "model",
  "effort",
  "maxTokens",
  "historyLimit",
  "attachFiles",
  "memory",
] as const;

let cache = new Map<string, AgentPatch>();

/** โหลดค่าที่แก้ไว้เข้าหน่วยความจำ — เรียกตอนบูตและทุกครั้งที่บันทึก */
export async function loadAgentOverrides(): Promise<void> {
  try {
    const rows = await db.select().from(agentOverrides);
    cache = new Map(rows.map((row) => [row.agentId, row.fields as AgentPatch]));
  } catch (error) {
    console.error("[agents] อ่านค่าที่แก้ไว้ไม่ได้ ใช้ค่าจากโค้ด:", error);
  }
}

export function getOverride(agentId: string): AgentPatch | undefined {
  return cache.get(agentId);
}

/**
 * รวมค่าจากโค้ดกับค่าที่แก้ไว้
 *
 * null ใน patch แปลว่า "ลบค่านั้นทิ้ง" (เช่นเอา effort ออกเพราะโมเดลใหม่ไม่รองรับ)
 * ซึ่งไม่เหมือนกับการไม่มีคีย์นั้นเลย (= ใช้ค่าจากโค้ด)
 */
export function applyOverride(base: AgentDefinition): AgentDefinition {
  const patch = cache.get(base.id);
  if (!patch) return base;

  const merged = { ...base } as Record<string, unknown>;
  for (const key of EDITABLE_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    // null = "ลบค่านั้นทิ้ง" (เช่นเอา effort ออกเพราะโมเดลใหม่ไม่รองรับ)
    // ซึ่งไม่เหมือนกับการไม่มีคีย์เลย (= ใช้ค่าจากโค้ด)
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged as unknown as AgentDefinition;
}

/** เก็บเฉพาะฟิลด์ที่ต่างจากค่าในโค้ด — ของที่เหมือนเดิมไม่ต้องจำว่าเคยถูกแก้ */
export function diffFromBase(
  base: AgentDefinition,
  patch: AgentPatch,
): AgentPatch {
  const out: Record<string, unknown> = {};
  for (const key of EDITABLE_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    const original = (base as unknown as Record<string, unknown>)[key];
    if (JSON.stringify(value) === JSON.stringify(original)) continue;
    out[key] = value;
  }
  return out as AgentPatch;
}

export async function saveAgentOverride(
  agentId: string,
  fields: AgentPatch,
  note: string,
): Promise<void> {
  const isEmpty = Object.keys(fields).length === 0;

  if (isEmpty) {
    await db.delete(agentOverrides).where(eq(agentOverrides.agentId, agentId));
  } else {
    await db
      .insert(agentOverrides)
      .values({ agentId, fields })
      .onConflictDoUpdate({
        target: agentOverrides.agentId,
        set: { fields, updatedAt: new Date() },
      });
  }

  // เก็บเวอร์ชันทุกครั้ง รวมทั้งครั้งที่คืนค่าเดิม — ประวัติที่ขาดตอนใช้ย้อนไม่ได้
  await db.insert(agentVersions).values({ agentId, fields, note });
  await loadAgentOverrides();
}

export async function listAgentVersions(
  agentId: string,
  limit = 20,
): Promise<AgentVersionRow[]> {
  return db
    .select()
    .from(agentVersions)
    .where(eq(agentVersions.agentId, agentId))
    .orderBy(desc(agentVersions.createdAt))
    .limit(limit);
}

/** ย้อนกลับไปเวอร์ชันหนึ่ง = เอาค่าของเวอร์ชันนั้นมาเป็นค่าปัจจุบัน (และจดเป็นเวอร์ชันใหม่) */
export async function revertAgentVersion(
  agentId: string,
  versionId: string,
): Promise<boolean> {
  const [version] = await db
    .select()
    .from(agentVersions)
    .where(eq(agentVersions.id, versionId));
  if (!version || version.agentId !== agentId) return false;

  await saveAgentOverride(
    agentId,
    version.fields as AgentPatch,
    `ย้อนกลับไปเวอร์ชันเมื่อ ${version.createdAt.toISOString()}`,
  );
  return true;
}

// ── สกิล ──────────────────────────────────────────────────────────────

let skillCache = new Map<string, string>();

export async function loadSkillOverrides(): Promise<void> {
  try {
    const rows = await db.select().from(skillOverrides);
    skillCache = new Map(rows.map((row) => [row.name, row.body]));
  } catch (error) {
    console.error("[agents] อ่านสกิลที่แก้ไว้ไม่ได้ ใช้ไฟล์ในโค้ด:", error);
  }
}

export function getSkillOverride(name: string): string | undefined {
  return skillCache.get(name);
}

export async function setSkillOverride(
  name: string,
  body: string,
): Promise<void> {
  await db
    .insert(skillOverrides)
    .values({ name, body })
    .onConflictDoUpdate({
      target: skillOverrides.name,
      set: { body, updatedAt: new Date() },
    });
  await loadSkillOverrides();
}

/** คืนค่าจากไฟล์ = ลบแถวที่แก้ไว้ทิ้ง */
export async function resetSkillOverride(name: string): Promise<void> {
  await db.delete(skillOverrides).where(eq(skillOverrides.name, name));
  await loadSkillOverrides();
}

// ── เตือนเมื่อค่าที่แก้ขัดกันเอง ────────────────────────────────────────

export interface ConfigWarning {
  level: "warn" | "info";
  text: string;
}

/**
 * ตรวจว่าค่าที่ตั้งไว้ขัดกันเองไหม
 *
 * ต้องมีตั้งแต่วันแรก เพราะความขัดแย้งพวกนี้ไม่มี error ให้เห็น —
 * ถอดสิทธิ์ tool ที่สกิลยังสั่งให้เรียก แล้วโมเดลจะพยายามเรียกของที่ไม่มี
 * เสียเทิร์นไปเปล่า ๆ ทุกใบ จนกว่าจะมีคนสังเกตเห็นเอง
 */
export function checkAgentConfig(
  agent: AgentDefinition,
  skillBody: string,
): ConfigWarning[] {
  const out: ConfigWarning[] = [];
  const allowed = new Set<string>(agent.allowedTools);
  const text = [agent.systemPrompt, skillBody].join("\n");

  for (const tool of TOOL_NAMES) {
    if (allowed.has(tool)) continue;
    // ต้องเป็นการอ้างชื่อ tool จริง ๆ ไม่ใช่คำที่บังเอิญมีอยู่ในประโยค
    if (new RegExp(`\`${tool}\`|tool ${tool}|${tool}\\(`).test(text)) {
      out.push({
        level: "warn",
        text: `สกิลสั่งให้เรียก \`${tool}\` แต่ยังไม่ได้ติ๊กสิทธิ์ให้ — โมเดลจะพยายามเรียกของที่ไม่มี`,
      });
    }
  }

  if (agent.memory && !allowed.has("remember")) {
    out.push({
      level: "info",
      text: "เปิดความจำไว้แต่ไม่มี tool `remember` — อ่านความจำได้ แต่จดเพิ่มเองไม่ได้",
    });
  }
  if (!agent.memory && allowed.has("remember")) {
    out.push({
      level: "warn",
      text: "มี tool `remember` แต่ปิดความจำไว้ — จดได้แต่ไม่มีวันถูกแนบกลับมาให้อ่าน",
    });
  }
  if (agent.attachFiles === false && allowed.has("read_task_file")) {
    out.push({
      level: "info",
      text: "ปิดการแนบไฟล์ไว้ แต่ยังอ่านไฟล์ผ่าน `read_task_file` ได้ (ตั้งใจแบบนี้ก็ไม่ผิด)",
    });
  }
  return out;
}
