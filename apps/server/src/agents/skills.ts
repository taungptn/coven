import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { getSkillOverride } from "../db/agent-config.js";
import { listAgents } from "./registry.js";

const skillsDir = join(dirname(fileURLToPath(import.meta.url)), "../skills");

const cache = new Map<string, string>();

/**
 * โหลดไฟล์ความเชี่ยวชาญจาก src/skills/{name}.md
 * แยกเป็นไฟล์เพื่อให้แก้เนื้อหาได้โดยไม่ต้องแตะโค้ด
 *
 * ถ้าเจ้าของระบบแก้เนื้อสกิลจากหน้า dashboard ให้ใช้ฉบับนั้นแทน —
 * ไฟล์ในโค้ดยังเป็นค่าตั้งต้นเสมอ กด "คืนค่าจากไฟล์" แล้วกลับมาใช้อันนี้ทันที
 */
export async function loadSkill(name: string): Promise<string> {
  const override = getSkillOverride(name);
  if (override !== undefined) return override;

  const cached = cache.get(name);
  if (cached !== undefined) return cached;

  const path = join(skillsDir, `${name}.md`);
  try {
    const content = await readFile(path, "utf8");
    cache.set(name, content);
    return content;
  } catch {
    throw new Error(`ไม่พบไฟล์ skill: ${path}`);
  }
}

/** รวม system prompt กับไฟล์สกิลของเอเจ้นท์ตัวนั้นเป็นก้อนเดียว */
export async function composeSystemPrompt(
  basePrompt: string,
  skill: string,
): Promise<string> {
  return [basePrompt, await loadSkill(skill)].join("\n\n---\n\n");
}


/** เนื้อสกิลจากไฟล์ในโค้ดล้วน ๆ — ใช้ตอนแสดงว่า "ค่าเดิม" คืออะไร */
export async function readSkillFile(name: string): Promise<string> {
  return readFile(join(skillsDir, `${name}.md`), "utf8");
}

/**
 * ไฟล์สกิลที่ระบบยอมให้แก้จากหน้าเว็บ = ไฟล์ที่มีเอเจ้นท์สักตัวใช้อยู่จริงเท่านั้น
 *
 * ไม่ได้อ่านรายชื่อไฟล์ในโฟลเดอร์ เพราะไฟล์ที่ไม่มีใครใช้ (เช่นของที่วางโครงค้างไว้)
 * ไม่ควรแก้ได้จากหน้าเว็บ — แก้แล้วไม่มีผลกับใคร แต่ดูเหมือนมีผล
 */
export function isEditableSkill(name: string): boolean {
  return listAgents().some((agent) => agent.skill === name);
}
