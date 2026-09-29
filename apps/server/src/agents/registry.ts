import { applyOverride } from "../db/agent-config.js";
import { moodsan } from "./definitions/moodsan.js";
import { gubgib } from "./definitions/gubgib.js";
import { fodfod } from "./definitions/fodfod.js";
import type { AgentDefinition } from "./types.js";

/**
 * ทีม agent ทั้งหมดของระบบ
 *
 * โฟ้ดโฟ้ดเป็นหน้าบ้าน รับงานทุกอย่างก่อนเสมอ แล้วใช้ tool delegate
 * ส่งต่อให้ผู้เชี่ยวชาญ — เพิ่ม agent ใหม่ที่นี่แล้วโฟ้ดโฟ้ดจะเห็นเองอัตโนมัติ
 * เพราะคำอธิบาย tool delegate สร้างจากรายชื่อในนี้
 */
const AGENTS: AgentDefinition[] = [fodfod, gubgib, moodsan];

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

/**
 * หาเอเจ้นท์จากคำที่ผู้ใช้พิมพ์ — ชื่อไทย · ชื่ออังกฤษ · id (ไม่สนตัวพิมพ์เล็กใหญ่)
 *
 * คืนทุกตัวรวมตัวที่ผูกกับช่องทางเดียวด้วย ผู้เรียกที่ต้องปฏิเสธตัวพวกนั้นจะได้บอกเหตุผลถูก
 * ("น้องมุดสังรับงานทาง LINE เท่านั้น") แทนที่จะเงียบไปเหมือนพิมพ์ชื่อผิด
 */
export function matchAgentName(word: string): AgentDefinition | undefined {
  const key = word.trim().replace(/^@/, "").toLowerCase();
  if (key.length === 0) return undefined;
  return listAgents().find(
    (agent) =>
      agent.id.toLowerCase() === key ||
      agent.name.toLowerCase() === key ||
      (agent.nameEn ?? "").toLowerCase() === key,
  );
}

/**
 * เหมือน matchAgentName แต่ตัดตัวที่ผูกกับช่องทางเดียวออก (น้องมุดสังอยู่กับ LINE)
 *
 * ไม่ตรงใครก็คืน undefined ให้ผู้เรียกใช้คำนั้นตามเดิม ดีกว่าเดาว่าน่าจะหมายถึงใคร
 * แล้วส่งงานให้คนที่ผู้ใช้ไม่ได้เรียก
 */
export function agentByName(word: string): string | undefined {
  const agent = matchAgentName(word);
  return agent && !agent.internalOnly ? agent.id : undefined;
}

export function requireAgent(id: string): AgentDefinition {
  const agent = getAgent(id);
  if (!agent) {
    const available = AGENTS.map((candidate) => candidate.id).join(", ");
    throw new Error(`ไม่รู้จัก agent "${id}" (มีอยู่: ${available})`);
  }
  return agent;
}
