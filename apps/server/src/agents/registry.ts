import { applyOverride } from "../db/agent-config.js";
import { moodsan } from "./definitions/moodsan.js";
import { docWriter } from "./definitions/doc-writer.js";
import { fodfod } from "./definitions/fodfod.js";
import type { AgentDefinition } from "./types.js";

/**
 * ทีม agent ทั้งหมดของระบบ
 *
 * โฟ้ดโฟ้ดเป็นหน้าบ้าน รับงานทุกอย่างก่อนเสมอ แล้วใช้ tool delegate
 * ส่งต่อให้ผู้เชี่ยวชาญ — เพิ่ม agent ใหม่ที่นี่แล้วโฟ้ดโฟ้ดจะเห็นเองอัตโนมัติ
 * เพราะคำอธิบาย tool delegate สร้างจากรายชื่อในนี้
 */
const AGENTS: AgentDefinition[] = [fodfod, docWriter, moodsan];

/** agent ที่รับงานจากผู้ใช้เป็นด่านแรกเสมอ */
export const DEFAULT_AGENT_ID = fodfod.id;

/**
 * ทุกทางเข้าอ่านผ่านสองฟังก์ชันนี้ ค่าที่แก้จากหน้า dashboard จึงมีผลทุกที่พร้อมกัน
 * (ค่าที่แก้อยู่ในแคชในหน่วยความจำ ดู db/agent-config.ts — ไม่ใช่การอ่านฐานข้อมูลทุกครั้ง)
 */
export function listAgents(): AgentDefinition[] {
  return AGENTS.map((agent) => applyOverride(agent));
}

export function getAgent(id: string): AgentDefinition | undefined {
  const base = AGENTS.find((agent) => agent.id === id);
  return base ? applyOverride(base) : undefined;
}

/** ค่าจากไฟล์นิยามล้วน ๆ — ใช้ตอนเทียบว่าอะไรถูกแก้ไปบ้าง และตอนคืนค่าเดิม */
export function getBaseAgent(id: string): AgentDefinition | undefined {
  return AGENTS.find((agent) => agent.id === id);
}

export function requireAgent(id: string): AgentDefinition {
  const agent = getAgent(id);
  if (!agent) {
    const available = AGENTS.map((candidate) => candidate.id).join(", ");
    throw new Error(`ไม่รู้จัก agent "${id}" (มีอยู่: ${available})`);
  }
  return agent;
}
