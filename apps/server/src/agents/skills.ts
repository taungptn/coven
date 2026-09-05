import { readFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { getSkillOverride } from "../db/agent-config.js";
import { schoolContextText } from "../db/school.js";
import { listAgents } from "./registry.js";

const skillsDir = join(dirname(fileURLToPath(import.meta.url)), "../skills");

/**
 * สกิลหนึ่งตัว = โฟลเดอร์หนึ่งโฟลเดอร์ ตามรูปแบบ Agent Skill ของ Anthropic
 *
 *   skills/<ชื่อสกิล>/
 *   ├── SKILL.md          ← frontmatter (name · description · attach) + เนื้อกฎการทำงาน
 *   └── context/*.md      ← ไฟล์ประกอบที่ประกาศไว้ใน attach
 *
 * นอกจากไฟล์ attach ยังรับ `db:<ชื่อ>` ได้ด้วย ซึ่งเป็นข้อความที่ประกอบสดจากฐานข้อมูล
 * (ดู DB_SOURCES) — ใช้กับข้อเท็จจริงที่เปลี่ยนได้ตลอดอย่างชื่อผู้บริหาร ที่เขียนใส่ไฟล์
 * ไม่ได้เพราะจะกลายเป็นความจริงชุดที่สองซึ่งค้างเป็นของเก่าโดยไม่มีอะไรฟ้อง
 *
 * ทำไมถึงเป็นโฟลเดอร์ ไม่ใช่ไฟล์เดียว: ของบางอย่างเป็น "ความรู้ที่ไม่ใช่กฎ" —
 * บริบทโรงเรียน ตัวอย่างหนังสือจริง เทมเพลต — ปนลงในไฟล์กฎแล้วอ่านยากทั้งคู่
 * และแยกไฟล์ยังทำให้เห็นในหน้า dashboard ได้ว่าโมเดลได้รับอะไรไปบ้างเป็นท่อน ๆ
 *
 * **ต่างจากของ Anthropic ตรงที่เราแนบเนื้อเต็มทุกครั้ง** ไม่ได้โหลดตอนเกี่ยวข้อง
 * เพราะทั้งสามตัวใช้สกิลเดียวของตัวเองทุกใบอยู่แล้ว การเลื่อนไปโหลดทีหลัง
 * จะเพิ่มหนึ่งเทิร์นให้ทุกงานโดยไม่ได้ประหยัดอะไร (พรอมป์ถูกแคชอยู่แล้ว)
 */
export interface SkillFile {
  /** ชื่อที่แสดงว่าเนื้อนี้มาจากไหน เช่น "SKILL.md" หรือ "db:school" */
  path: string;
  text: string;
}

/**
 * แหล่งข้อมูลสดที่ประกาศใน attach ได้ — คีย์คือส่วนที่ตามหลัง `db:`
 *
 * ไม่แคชและไม่มีวันแคช เพราะจุดประสงค์ทั้งหมดของมันคือ "ตรงกับฐานเสมอ"
 */
const DB_SOURCES: Record<string, () => Promise<string>> = {
  school: schoolContextText,
};

export interface LoadedSkill {
  name: string;
  description: string;
  /** เนื้อ SKILL.md (ตัด frontmatter ออกแล้ว) + ไฟล์ที่ประกาศใน attach */
  files: SkillFile[];
  /** true = เนื้อ SKILL.md ถูกแก้จากหน้า dashboard ไม่ได้ใช้ไฟล์ในโค้ด */
  edited: boolean;
}

/**
 * แคชเฉพาะของที่อ่านจากดิสก์ — ไฟล์ในโค้ดไม่เปลี่ยนระหว่างที่โปรเซสยังรันอยู่
 * ส่วนฉบับที่แก้จากหน้าเว็บถูกทาบทับทีหลังทุกครั้ง จึงไม่มีทางค้างเป็นของเก่า
 */
interface SkillFolder {
  description: string;
  files: SkillFile[];
  /** ชื่อแหล่งข้อมูลสดที่ประกาศไว้ (ยังไม่ได้อ่าน — อ่านตอน loadSkill ทุกครั้ง) */
  sources: string[];
}

const diskCache = new Map<string, SkillFolder>();

export function clearSkillCache(): void {
  diskCache.clear();
}

interface Frontmatter {
  description: string;
  attach: string[];
}

/**
 * อ่าน frontmatter แบบง่าย — รองรับเท่าที่ไฟล์สกิลใช้จริง (name · description · attach)
 *
 * ไม่ดึงไลบรารี YAML เข้ามาเพราะรูปแบบที่ใช้มีสามคีย์และเราคุมไฟล์เองทั้งหมด
 * ไฟล์ที่ไม่มี frontmatter ก็ยังโหลดได้ (ถือว่าไม่มีคำอธิบาย ไม่มีไฟล์แนบ)
 */
function splitFrontmatter(raw: string): { meta: Frontmatter; body: string } {
  const meta: Frontmatter = { description: "", attach: [] };
  if (!raw.startsWith("---\n")) return { meta, body: raw };

  const end = raw.indexOf("\n---", 4);
  if (end === -1) return { meta, body: raw };

  const head = raw.slice(4, end).split("\n");
  const body = raw.slice(end + 4).replace(/^\n+/, "");

  let key = "";
  const descLines: string[] = [];
  for (const line of head) {
    const match = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (match?.[1]) {
      key = match[1];
      const value = (match[2] ?? "").trim();
      if (key === "description" && value && value !== ">-" && value !== "|") {
        descLines.push(value);
      }
      continue;
    }
    const item = /^\s*-\s*(.+)$/.exec(line);
    if (item?.[1] && key === "attach") {
      meta.attach.push(item[1].trim());
      continue;
    }
    if (key === "description" && line.trim()) descLines.push(line.trim());
  }
  meta.description = descLines.join(" ");
  return { meta, body };
}

/** กันไม่ให้ attach ชี้ออกนอกโฟลเดอร์ของสกิลตัวเอง */
function insideSkill(folder: string, relative: string): string | undefined {
  const full = normalize(join(folder, relative));
  return full.startsWith(folder) ? full : undefined;
}

/**
 * โหลดสกิลทั้งโฟลเดอร์
 *
 * เนื้อ SKILL.md ถูกแก้จากหน้า dashboard ได้ (เก็บในตาราง skill_overrides)
 * ส่วนไฟล์ใน attach อ่านจากโค้ดเสมอ — มันคือข้อเท็จจริงขององค์กร (ใครเป็นผู้ลงนาม
 * ฝ่ายมีอะไรบ้าง) ที่ควรแก้พร้อมโค้ดและผ่าน git ไม่ใช่แก้สดจากหน้าเว็บ
 */
export async function loadSkill(name: string): Promise<LoadedSkill> {
  const override = getSkillOverride(name);
  const fromDisk = diskCache.get(name) ?? (await readSkillFolder(name));

  return {
    name,
    description: fromDisk.description,
    // ฉบับที่แก้จากหน้าเว็บแทนที่เฉพาะเนื้อ SKILL.md ไฟล์ประกอบยังมาจากโค้ดเสมอ
    files: [
      ...fromDisk.files.map((file, i) =>
        i === 0 && override !== undefined ? { ...file, text: override } : file,
      ),
      ...(await readSources(name, fromDisk.sources)),
    ],
    edited: override !== undefined,
  };
}

/**
 * อ่านแหล่งข้อมูลสดที่สกิลประกาศไว้
 *
 * ฐานล่มไม่ควรทำให้เอเจ้นท์ทำงานไม่ได้เลย — ร่างหนังสือโดยไม่รู้ชื่อ ผอ. ยังมีประโยชน์
 * (สกิลสั่งให้เว้นจุดไข่ปลาไว้เมื่อไม่รู้อยู่แล้ว) ดีกว่าตอบว่าทำไม่ได้
 */
async function readSources(skill: string, sources: string[]): Promise<SkillFile[]> {
  const files: SkillFile[] = [];
  for (const key of sources) {
    const read = DB_SOURCES[key];
    if (!read) {
      console.error(`[skills] ${skill}: ไม่รู้จักแหล่งข้อมูล db:${key} — ข้าม`);
      continue;
    }
    try {
      files.push({ path: `db:${key}`, text: await read() });
    } catch (error) {
      console.error(`[skills] ${skill}: อ่าน db:${key} ไม่ได้ — ทำงานต่อโดยไม่มีก้อนนี้`, error);
    }
  }
  return files;
}

async function readSkillFolder(name: string): Promise<SkillFolder> {
  const folder = join(skillsDir, name);
  let raw: string;
  try {
    raw = await readFile(join(folder, "SKILL.md"), "utf8");
  } catch {
    throw new Error(`ไม่พบไฟล์สกิล: ${join(folder, "SKILL.md")}`);
  }

  const { meta, body } = splitFrontmatter(raw);
  const files: SkillFile[] = [{ path: "SKILL.md", text: body }];
  const sources: string[] = [];

  for (const relative of meta.attach) {
    if (relative.startsWith("db:")) {
      sources.push(relative.slice(3));
      continue;
    }
    const full = insideSkill(folder, relative);
    if (!full) {
      console.error(`[skills] ${name}: attach ชี้ออกนอกโฟลเดอร์ — ข้าม ${relative}`);
      continue;
    }
    try {
      files.push({ path: relative, text: await readFile(full, "utf8") });
    } catch {
      // ไฟล์ประกอบหายไม่ควรทำให้ทั้งระบบล้ม — เอเจ้นท์ยังทำงานได้ด้วยกฎหลัก
      console.error(`[skills] ${name}: อ่าน ${relative} ไม่ได้ — ทำงานต่อโดยไม่มีไฟล์นี้`);
    }
  }

  const loaded: SkillFolder = { description: meta.description, files, sources };
  diskCache.set(name, loaded);
  return loaded;
}

/** เนื้อทั้งสกิลต่อกันเป็นก้อนเดียว */
export function skillText(skill: LoadedSkill): string {
  return skill.files.map((file) => file.text.trim()).join("\n\n---\n\n");
}

/** รวม system prompt กับไฟล์สกิลของเอเจ้นท์ตัวนั้นเป็นก้อนเดียว */
export async function composeSystemPrompt(
  basePrompt: string,
  skill: string,
): Promise<string> {
  return [basePrompt, skillText(await loadSkill(skill))].join("\n\n---\n\n");
}

/** เนื้อ SKILL.md จากไฟล์ในโค้ดล้วน ๆ (ตัด frontmatter) — ใช้ตอนแสดงว่า "ค่าเดิม" คืออะไร */
export async function readSkillFile(name: string): Promise<string> {
  const raw = await readFile(join(skillsDir, name, "SKILL.md"), "utf8");
  return splitFrontmatter(raw).body;
}

/**
 * สกิลที่ระบบยอมให้แก้จากหน้าเว็บ = สกิลที่มีเอเจ้นท์สักตัวใช้อยู่จริงเท่านั้น
 *
 * ไม่ได้ไล่รายชื่อโฟลเดอร์ เพราะสกิลที่ไม่มีใครใช้ (เช่นของที่วางโครงค้างไว้)
 * ไม่ควรแก้ได้จากหน้าเว็บ — แก้แล้วไม่มีผลกับใคร แต่ดูเหมือนมีผล
 */
export function isEditableSkill(name: string): boolean {
  return listAgents().some((agent) => agent.skill === name);
}
