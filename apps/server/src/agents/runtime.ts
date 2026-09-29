import type Anthropic from "@anthropic-ai/sdk";

import { config } from "../config.js";
import type { AgentNoteRow, TaskFileRow, TaskRow } from "../db/schema.js";
import { attachableNotes, renderNotes } from "../db/memory.js";
import {
  getProject,
  listProjectNotes,
  renderProjectNotes,
} from "../db/projects.js";
import { addTaskEvent, isCancelled } from "../db/repo.js";
import {
  getGroupBudget,
  getGroupCost,
  listBoardNotes,
  renderBoard,
} from "../db/work.js";
import {
  extractTokens,
  getClient,
  logUsage,
  supportsAdaptiveThinking,
  supportsEffort,
  supportsRefusalFallback,
} from "../model/router.js";
import {
  fileExists,
  isPdfMime,
  isTextMime,
  readStoredFile,
} from "../storage/files.js";
import { buildToolsForAgent } from "../tools/registry.js";
import type { ToolContext } from "../tools/types.js";
import { getAgent, listAgents, requireAgent } from "./registry.js";
import type { AgentDefinition } from "./types.js";
import { composeSystemPrompt, loadSkill } from "./skills.js";
import {
  hasComposedReply,
  takeComposedReply,
} from "../line/composed-replies.js";

/** ไฟล์ที่ใหญ่กว่านี้ไม่แนบเข้า request (ลิมิต request ของ API คือ 32MB หลัง base64) */
export const MAX_INLINE_BYTES = 15 * 1024 * 1024;

/** กันลูป tool วนไม่จบ */
const MAX_ITERATIONS = 12;

/**
 * งานชิ้นนี้ใช้เงินเกินเพดานที่ตั้งไว้
 *
 * แยกเป็นชนิดของตัวเองเพื่อให้ฝั่งที่รับรู้ได้ว่านี่ไม่ใช่ระบบพัง — เป็นเพดานทำงาน
 * ข้อความจึงต้องบอกตัวเลขจริงเสมอ ไม่งั้นคนอ่านจะไม่รู้ว่าควรขยับเพดานหรือควรหยุด
 */
/** ถูกสั่งยกเลิกระหว่างทำงาน — ไม่ใช่ความผิดพลาด จึงไม่ต้องแจ้งเตือนแบบงานล้ม */
export class TaskCancelledError extends Error {
  constructor() {
    super("งานถูกยกเลิกโดยเจ้าของระบบ");
    this.name = "TaskCancelledError";
  }
}

export class BudgetExceededError extends Error {
  constructor(
    readonly spentUsd: number,
    readonly capUsd: number,
  ) {
    super(
      `งานชิ้นนี้ใช้เงินไปแล้ว $${spentUsd.toFixed(4)} เกินเพดาน $${capUsd.toFixed(4)} จึงหยุดไว้ก่อน ` +
        `(ขยับเพดานได้ที่หน้า dashboard หรือ AGENT_JOB_BUDGET_USD ใน .env)`,
    );
    this.name = "BudgetExceededError";
  }
}

/** เพดานของงานชิ้นนี้ กับยอดที่ใช้ไปแล้วทั้งกลุ่ม — 0 หรือ null = ไม่จำกัด */
async function readBudget(
  task: TaskRow,
): Promise<{ cap: number; spent: number }> {
  const rootTaskId = task.rootTaskId ?? task.id;
  const own = await getGroupBudget(rootTaskId);
  const cap = own ?? config.agents.jobBudgetUsd;
  if (cap <= 0) return { cap: 0, spent: 0 };
  return { cap, spent: await getGroupCost(rootTaskId) };
}

/**
 * รายชื่อเพื่อนร่วมทีม — ต่อท้าย system prompt ของตัวที่ส่งงาน/ถามคนอื่นได้
 *
 * ตัวที่ผูกกับช่องทางเดียว (น้องมุดสัง) ไม่ได้รับ เพราะส่งงานต่อไม่ได้อยู่แล้ว
 * รายชื่อที่ไม่มีวันได้ใช้คือโทเคนที่จ่ายทุกใบโดยไม่ได้อะไรกลับมา
 * และงานสกัดข้อมูลยิ่งรู้จักคนอื่นน้อยยิ่งอ่านตามที่เห็นจริง
 */
function teamRoster(selfId: string): string {
  const others = listAgents().filter(
    (agent) => agent.id !== selfId && !agent.internalOnly,
  );
  if (others.length === 0) return "";

  const lines = others.map(
    (agent) => `- ${agent.name} (${agent.id}): ${agent.description}`,
  );
  return (
    "\n\n---\n\nเพื่อนร่วมทีมของคุณ:\n" +
    `${lines.join("\n")}\n\n` +
    "ข้อเท็จจริง (ทะเบียนครู ชนิดกิจกรรม หน่วยงาน ผลงานที่บันทึกไว้) อ่านจากฐานข้อมูลเสมอ " +
    "อย่าถามเพื่อนร่วมทีมแทนการอ่านตาราง เพราะคำเล่าต่อเพี้ยนได้ ส่วนตารางตรงกันทุกตัว"
  );
}

/** ท่อนหนึ่งของ system prompt พร้อมป้ายว่ามาจากไหน — หน้าจัดการใช้แสดงให้คนอ่าน */
export interface PromptPart {
  label: string;
  text: string;
}

/**
 * ประกอบ system prompt ที่โมเดลได้รับจริง — **ที่เดียวในระบบ**
 *
 * ตอนแรกหน้าจัดการประกอบเองอีกชุด แล้วมันแสดงไม่ครบ (ขาดรายชื่อทีมกับความจำ)
 * คนอ่านจึงเห็นคนละอย่างกับที่โมเดลได้รับ ซึ่งแย่กว่าไม่มีหน้านั้นเลย —
 * เพราะมันดูน่าเชื่อถือทั้งที่ผิด
 */
export async function buildSystemPrompt(
  agent: AgentDefinition,
  memory: readonly AgentNoteRow[],
): Promise<{ text: string; parts: PromptPart[] }> {
  const skill = await loadSkill(agent.skill);
  const parts: PromptPart[] = [
    { label: "คำนำหน้าจากไฟล์นิยาม", text: agent.systemPrompt },
    // แยกทีละไฟล์ในโฟลเดอร์สกิล ให้เห็นว่ากฎมาจากไหน บริบทมาจากไหน
    ...skill.files.map((file) => ({
      label: `สกิล ${skill.name}/${file.path}`
        + (file.path === "SKILL.md" && skill.edited ? " (แก้จากหน้าเว็บ)" : ""),
      text: file.text.trim(),
    })),
  ];

  const roster = agent.internalOnly ? "" : teamRoster(agent.id);
  if (roster) parts.push({ label: "รายชื่อเพื่อนร่วมทีม (ระบบเติมให้)", text: roster.trim() });

  const notes = renderNotes(memory);
  if (notes) {
    parts.push({
      label: `ความจำที่ผ่านการอนุมัติ ${memory.length} ข้อ`,
      text: notes.trim(),
    });
  }

  const text =
    (await composeSystemPrompt(agent.systemPrompt, agent.skill)) + roster + notes;
  return { text, parts };
}

export type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export function toImageMediaType(mimeType: string): ImageMediaType | undefined {
  switch (mimeType) {
    case "image/png":
    case "image/jpeg":
    case "image/gif":
    case "image/webp":
      return mimeType;
    default:
      return undefined;
  }
}

/**
 * บทสนทนาหนึ่งตาในที่เดียวกัน — ไม่มี agentId = ถือเป็นของตัวเอง (สคริปต์ทดสอบเก่าส่งมาแบบนั้น)
 */
export interface HistoryTurn {
  agentId?: string;
  input: string;
  result: string;
}

export interface RunAgentArgs {
  task: TaskRow;
  files: TaskFileRow[];
  /** บทสนทนาก่อนหน้าใน thread เดียวกัน (เก่า -> ใหม่) — ของทุกตัวในที่นั้น */
  history: HistoryTurn[];
  /** ใช้โมเดลอื่นแทนที่ประกาศไว้ใน agent — สำหรับสคริปต์เทียบโมเดลเท่านั้น */
  modelOverride?: string;
  /** ใช้ระดับการคิดอื่นแทนที่ประกาศไว้ — สำหรับสคริปต์เทียบเท่านั้น */
  effortOverride?: string;
}

export interface RunAgentResult {
  text: string;
  model: string;
  costUsd: number;
  toolCalls: number;
  /** จำนวนครั้งที่เรียกโมเดล — ตัวเลขที่บอกว่างานวนหรือไม่ */
  rounds: number;
  /** ชื่อ tool ที่ถูกเรียก พร้อมจำนวนครั้ง เช่น { list_task_files: 8 } */
  toolBreakdown: Record<string, number>;
}

/**
 * แปลงไฟล์แนบเป็น content block
 * PDF และรูปภาพต้องแนบเข้าไปตรง ๆ ส่วนไฟล์ข้อความปล่อยให้ agent เรียก tool อ่านเอง
 * (กันไฟล์ใหญ่กินคอนเท็กซ์ตั้งแต่ข้อความแรก)
 */
async function buildFileBlocks(
  files: TaskFileRow[],
): Promise<{
  blocks: Anthropic.Beta.BetaContentBlockParam[];
  notes: string[];
}> {
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  const notes: string[] = [];

  for (const file of files) {
    /**
     * ไฟล์อาจถูกลบไปแล้วหลังอัปขึ้น Drive สำเร็จ (ดู discardLocalCopy)
     * ถ้างานถูกส่งกลับเข้าคิวหลังจากนั้น จะอ่านไม่เจอ — บอกโมเดลไปตรง ๆ
     * ดีกว่าปล่อยให้ทั้งงานพังด้วย ENOENT ที่อ่านไม่รู้เรื่อง
     */
    if (!(await fileExists(file.storagePath))) {
      notes.push(`- ${file.filename} — ไฟล์ถูกย้ายไปเก็บที่อื่นแล้ว ไม่มีให้อ่าน`);
      continue;
    }

    if (file.sizeBytes > MAX_INLINE_BYTES) {
      notes.push(
        `- ${file.filename} (${file.mimeType}) ใหญ่เกินกว่าจะแนบเข้าข้อความ (${file.sizeBytes} bytes)`,
      );
      continue;
    }

    if (isPdfMime(file.mimeType)) {
      const data = (await readStoredFile(file.storagePath)).toString("base64");
      blocks.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data },
        title: file.filename,
      });
      notes.push(`- ${file.filename} (PDF, แนบมาในข้อความนี้แล้ว)`);
      continue;
    }

    const imageMediaType = toImageMediaType(file.mimeType);
    if (imageMediaType) {
      const data = (await readStoredFile(file.storagePath)).toString("base64");
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: imageMediaType, data },
      });
      notes.push(`- ${file.filename} (รูปภาพ, แนบมาในข้อความนี้แล้ว)`);
      continue;
    }

    if (isTextMime(file.mimeType)) {
      notes.push(
        `- ${file.filename} (${file.mimeType}) — ใช้ read_task_file เพื่ออ่าน`,
      );
      continue;
    }

    notes.push(
      `- ${file.filename} (${file.mimeType}) — ยังอ่านไฟล์ชนิดนี้ไม่ได้ในเฟสนี้`,
    );
  }

  return { blocks, notes };
}

/** รายชื่อไฟล์อย่างเดียว ไม่อ่านเนื้อใน — ใช้กับ agent ที่ตั้ง attachFiles: false */
function describeFilesOnly(files: TaskFileRow[]): string[] {
  return files.map(
    (file) => `- ${file.filename} (${file.mimeType}, ${file.sizeBytes} bytes)`,
  );
}

/** ความยาวสูงสุดต่อหนึ่งรายการในบันทึกของเพื่อนร่วมทีม — ของเต็มอยู่บนกระดานและในตารางงาน */
const TEAM_TURN_CHARS = 1500;

function clipTurn(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > TEAM_TURN_CHARS
    ? `${trimmed.slice(0, TEAM_TURN_CHARS - 1)}…`
    : trimmed;
}

/**
 * แยกประวัติเป็นของตัวเองกับของเพื่อนร่วมทีม
 *
 * เดิมกรองของตัวอื่นทิ้งไปเลยตั้งแต่ชั้นฐานข้อมูล เพื่อกันไม่ให้คำพูดของตัวอื่นถูก replay
 * เป็นบท assistant ของตัวเอง — ถูกครึ่งเดียว: กันการปนได้จริง แต่ทำให้ทุกตัวตาบอด
 * พอ @กุ้บกิ้บ เข้ามาในเธรดหนังสือ มันไม่เห็นทั้งสรุปหนังสือ (บันทึกไว้ในนามโฟ้ดโฟ้ด)
 * และไม่เห็นว่าคุยอะไรกันมา วงที่สมาชิกไม่ได้ยินกันไม่ใช่วง
 *
 * ตอนนี้หลักเดิมยังอยู่ครบ — **ของตัวอื่นไม่มีวันไปอยู่ในบท assistant** —
 * แค่ย้ายไปเป็นบริบทที่ติดป้ายว่าใครพูด แทนที่จะทิ้ง
 */
export function splitHistory(
  history: readonly HistoryTurn[],
  selfId: string,
): { own: HistoryTurn[]; team: HistoryTurn[] } {
  const own: HistoryTurn[] = [];
  const team: HistoryTurn[] = [];
  for (const turn of history) {
    (!turn.agentId || turn.agentId === selfId ? own : team).push(turn);
  }
  return { own, team };
}

export function renderTeamHistory(
  team: readonly HistoryTurn[],
  agentName: (agentId: string) => string,
): string | undefined {
  if (team.length === 0) return undefined;
  const lines = team.map((turn) => {
    const who = agentName(turn.agentId ?? "");
    return `• งานที่${who}รับ: ${clipTurn(turn.input)}\n  ${who}ตอบ: ${clipTurn(turn.result)}`;
  });
  return (
    "ก่อนหน้านี้ที่นี่ เพื่อนร่วมทีมทำงานกับเจ้าของระบบไว้ (เก่า → ใหม่) " +
    "อ่านเป็นบริบท — คำตอบเหล่านี้เป็นของเพื่อน ไม่ใช่ของคุณ:\n" +
    lines.join("\n")
  );
}

export function buildMessages(
  task: TaskRow,
  fileBlocks: Anthropic.Beta.BetaContentBlockParam[],
  fileNotes: string[],
  history: readonly HistoryTurn[],
  board?: string,
  agentName: (agentId: string) => string = (agentId) => agentId,
): Anthropic.Beta.BetaMessageParam[] {
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  const { own, team } = splitHistory(history, task.agentId);

  for (const turn of own) {
    messages.push({ role: "user", content: turn.input });
    messages.push({ role: "assistant", content: turn.result });
  }

  /**
   * บันทึกของเพื่อน → กระดานงาน → โจทย์อยู่ท้ายสุด
   * สิ่งที่ต้องลงมือทำควรเป็นสิ่งสุดท้ายที่อ่าน ไม่ใช่ถูกกลบอยู่กลางกองบริบท
   */
  const text = [
    renderTeamHistory(team, agentName),
    board,
    task.input,
    fileNotes.length > 0
      ? `ไฟล์แนบของงานนี้:\n${fileNotes.join("\n")}`
      : undefined,
  ]
    .filter((part): part is string => Boolean(part))
    .join("\n\n");

  /**
   * เอกสาร/รูปวางก่อนข้อความ ตามที่ API แนะนำ
   *
   * ปิดท้ายด้วยจุดแคช เผื่อกรณีที่ต้องเดินรอบสอง (tool ตีกลับเพราะชื่อชนิดไม่ตรง)
   * ซึ่งจะส่งรูปเดิมเข้าไปใหม่ทั้งใบ แคชไว้แล้วอ่านในราคา ๑๐% แทนจ่ายเต็มอีกครั้ง
   * ทางปกติจบใน ๑ รอบ จุดนี้จึงเป็นประกันของทางที่ไม่ค่อยเกิด ไม่ใช่ทางหลัก
   *
   * ใส่เฉพาะตอนมีไฟล์แนบ — ข้อความล้วนสั้นเกินกว่าจะคุ้มค่าเขียนแคช
   */
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    ...fileBlocks,
    fileBlocks.length > 0
      ? { type: "text", text, cache_control: { type: "ephemeral" } }
      : { type: "text", text },
  ];
  messages.push({ role: "user", content });

  return messages;
}

export async function runAgent(args: RunAgentArgs): Promise<RunAgentResult> {
  const { task, files, history } = args;
  const base = requireAgent(task.agentId);
  // สลับโมเดลได้เฉพาะสคริปต์ทดสอบ ใช้เทียบคุณภาพ/ราคาระหว่างโมเดลบนรูปชุดเดียวกัน
  const agent = {
    ...base,
    ...(args.modelOverride ? { model: args.modelOverride } : {}),
    ...(args.effortOverride ? { effort: args.effortOverride as typeof base.effort } : {}),
  };
  const client = getClient();

  /**
   * เช็คเพดานก่อนยิงคำขอแรก — งานลูกในสายพานทุกใบผ่านตรงนี้
   * เพดานจึงหยุดได้ทั้งกลุ่มโดยไม่ต้องไล่ยกเลิกทีละใบ
   */
  const budget = await readBudget(task);
  if (budget.cap > 0 && budget.spent >= budget.cap) {
    throw new BudgetExceededError(budget.spent, budget.cap);
  }

  /**
   * กล่องของเธรดนี้ — คุมทั้งการแนบโน้ตโปรเจกต์และสวิตช์ "อย่าเอาความรู้เดิมมาใช้"
   */
  const project = task.sourceRef ? await getProject(task.sourceRef) : undefined;
  const boxOpen = project?.status === "open";

  /**
   * ความจำรายตัว — เฉพาะโน้ตที่ผ่านการอนุมัติแล้ว และเฉพาะของตัวเอง
   * (บังคับที่ชั้นฐานข้อมูล ไม่ใช่ที่พรอมป์ — ดู db/memory.ts)
   *
   * กล่องที่ตั้ง "อย่าเอาความรู้เดิมมาใช้" ไม่แนบเลย — เป็นการเริ่มใหม่จริง ๆ
   * ไม่ใช่การขอให้โมเดลพยายามลืมซึ่งไม่มีทางเชื่อถือได้
   */
  const memory =
    agent.memory && !project?.ignoreKnowledge
      ? await attachableNotes(agent.id)
      : [];

  const systemPrompt = (await buildSystemPrompt(agent, memory)).text;

  /**
   * จดว่างานใบนี้ถูกแนบความจำอะไรเข้าไปบ้าง
   *
   * วันที่ผลลัพธ์ออกมาแปลก คำถามแรกคือ "ตอนนั้นมันเชื่ออะไรอยู่" — ถ้าไม่จด
   * ไว้ตรงนี้จะตอบไม่ได้เลย เพราะโน้ตถูกแก้และถูกเก็บเข้ากรุได้ตลอดเวลา
   */
  if (memory.length > 0) {
    await addTaskEvent(
      task.id,
      "memory",
      `แนบความจำ ${memory.length} ข้อ`,
      { noteIds: memory.map((note) => note.id) },
    ).catch(() => undefined);
  }

  // agent ที่ไม่ต้องอ่านไฟล์เอง รับแค่รายชื่อไฟล์ ไม่รับเนื้อไฟล์
  const { blocks, notes } =
    agent.attachFiles === false
      ? { blocks: [], notes: describeFilesOnly(files) }
      : await buildFileBlocks(files);

  /**
   * กระดานของงานชิ้นนี้ — ตัดโน้ตที่มีเนื้อเดียวกับโจทย์ของตัวเองออก
   * (บรีฟที่พ่อเขียนไว้บนกระดานคือ input ของงานนี้อยู่แล้ว ส่งซ้ำคือจ่ายสองรอบ)
   */
  const agentName = (agentId: string): string =>
    getAgent(agentId)?.name ?? agentId;

  const board = renderBoard(
    (await listBoardNotes(task.rootTaskId ?? task.id)).filter(
      (note) => note.body !== task.input,
    ),
    agentName,
  );

  // ชื่อเรื่อง + โน้ตของกล่อง — ปิดกล่องแล้วหยุดแนบทันที (ของยังอยู่ในตาราง ไม่ได้ลบ)
  const projectNotes =
    boxOpen && project && task.sourceRef
      ? renderProjectNotes(
          project,
          await listProjectNotes(task.sourceRef),
          agentName,
        )
      : undefined;

  const messages = buildMessages(
    task,
    blocks,
    notes,
    history,
    [projectNotes, board].filter((part): part is string => Boolean(part)).join("\n\n") ||
      undefined,
    agentName,
  );

  let toolCalls = 0;
  const pendingEvents: Array<Promise<void>> = [];

  const ctx: ToolContext = {
    task,
    onToolCall: (toolName, summary) => {
      toolCalls += 1;
      pendingEvents.push(
        addTaskEvent(task.id, "tool_call", summary, { tool: toolName }).catch(
          () => undefined,
        ),
      );
    },
  };

  const tools = await buildToolsForAgent(agent.allowedTools, ctx);

  // ส่ง object literal ตรง ๆ เพื่อให้ TypeScript ตรวจทุกฟิลด์ และเลือก overload
  // แบบ non-streaming (ลูปจะได้ BetaMessage ไม่ใช่ union กับ stream)
  const runner = client.beta.messages.toolRunner({
    model: agent.model,
    max_tokens: agent.maxTokens ?? 16000,
    system: [
      {
        type: "text",
        text: systemPrompt,
        // system prompt คงที่ทุกครั้ง — แคชไว้ลดค่าใช้จ่าย
        cache_control: { type: "ephemeral" },
      },
    ],
    // บาง model (เช่น haiku-4.5) ไม่รองรับ adaptive thinking — ส่งไปแล้วได้ 400 ทั้งคำขอ
    ...(supportsAdaptiveThinking(agent.model)
      ? { thinking: { type: "adaptive" as const } }
      : {}),
    // haiku ไม่รองรับ effort — ส่งไปได้ 400 ทั้งคำขอ เช่นเดียวกับ adaptive thinking
    ...(agent.effort && supportsEffort(agent.model)
      ? { output_config: { effort: agent.effort } }
      : {}),
    tools,
    messages,
    max_iterations: MAX_ITERATIONS,
    // ถ้าโมเดลปฏิเสธด้วยเหตุผลเชิงนโยบาย ให้เซิร์ฟเวอร์ลองโมเดลสำรองในคอลเดียวกัน
    // (เฉพาะโมเดลที่รองรับ — ตัวอื่นส่งไปจะได้ 400)
    ...(supportsRefusalFallback(agent.model)
      ? {
          betas: ["server-side-fallback-2026-07-01" as const],
          fallbacks: "default" as const,
        }
      : {}),
  });

  let totalCost = 0;
  let usedModel = agent.model;
  let final: Anthropic.Beta.BetaMessage | undefined;
  /** ข้อความที่โค้ดประกอบไว้ — ใช้แทนคำตอบของโมเดลเมื่อจบตั้งแต่รอบเดียว */
  let composed: string | undefined;

  /**
   * นับ tool จากบล็อกที่โมเดลส่งกลับมาจริง ไม่ใช่จาก ctx.onToolCall
   *
   * onToolCall ถูกเรียกเฉพาะบาง tool และเฉพาะตอนทำงานสำเร็จ — tool ที่ไม่ได้ผูกไว้
   * (เช่น list_task_files) หรือที่ return ออกไปก่อนเพราะข้อมูลไม่ผ่านเงื่อนไข
   * จะหายไปจากตัวเลขทั้งหมด เคยทำให้ใบที่วน ๑๒ รอบรายงานว่า "ใช้ tool 2 ครั้ง"
   * มองไม่ออกเลยว่ากำลังวนอยู่
   */
  let rounds = 0;
  const toolBreakdown: Record<string, number> = {};

  for await (const message of runner) {
    final = message;
    rounds += 1;
    for (const block of message.content) {
      if (block.type === "tool_use") {
        toolBreakdown[block.name] = (toolBreakdown[block.name] ?? 0) + 1;
      }
    }
    usedModel = message.model ?? agent.model;
    totalCost += await logUsage({
      taskId: task.id,
      agentId: agent.id,
      model: usedModel,
      tokens: extractTokens(message.usage),
    });

    /**
     * เช็คซ้ำทุกรอบ ไม่ใช่แค่ก่อนเริ่ม — ใบเดียวที่วนสิบสองรอบทะลุเพดานได้เอง
     * โดยไม่ต้องมีงานลูกสักใบ ตรวจก่อนเริ่มอย่างเดียวจึงกันไม่อยู่
     */
    if (budget.cap > 0 && budget.spent + totalCost >= budget.cap) {
      await addTaskEvent(
        task.id,
        "failed",
        `หยุดกลางทางเพราะชนเพดานค่าใช้จ่ายของงานชิ้นนี้`,
        { spentUsd: budget.spent + totalCost, capUsd: budget.cap },
      ).catch(() => undefined);
      throw new BudgetExceededError(budget.spent + totalCost, budget.cap);
    }

    /*
     * ถูกสั่งยกเลิกกลางทาง — หยุดก่อนเริ่มรอบถัดไป
     *
     * งานร่างเอกสารกินเวลาเป็นนาที เจ้าของระบบมีเวลาเปลี่ยนใจได้จริงระหว่างนั้น
     * เช็คระหว่างรอบเป็นจุดเดียวที่หยุดได้โดยไม่ทิ้งงานค้างครึ่ง ๆ กลาง ๆ
     * (กลางการเรียกโมเดลหยุดไม่ได้ และไม่ควรพยายาม — จ่ายไปแล้วก็ให้มันจบรอบไป)
     */
    if (await isCancelled(task.id)) {
      throw new TaskCancelledError();
    }

    // server tool ทำงานยังไม่จบ — ดันเทิร์นกลับเข้าไปให้ทำต่อ
    if (message.stop_reason === "pause_turn") {
      runner.pushMessages({ role: "assistant", content: message.content });
      continue;
    }

    /**
     * จบตั้งแต่รอบเดียวเมื่อโค้ดประกอบข้อความให้ผู้ใช้ไว้แล้ว
     *
     * โปรโตคอลของ tool บังคับสองคำขอ **ถ้าต้องการคำพูดปิดท้ายของโมเดล** —
     * คำขอแรกโมเดลสั่งเรียก tool คำขอที่สองเราส่งผลกลับให้มันรู้แล้วมันพูดจบ
     * แต่ฝั่งเกียรติบัตรทิ้งคำพูดนั้นอยู่แล้ว (ครูเห็นข้อความจากเทมเพลต)
     * รอบสองจึงเป็นการจ่ายเงินให้เขียนคำว่า "เรียบร้อยครับ" ที่ไม่มีใครอ่าน
     * คิดเป็น ~๓๐% ของค่าใช้จ่ายต่อใบ
     *
     * generateToolResponse สั่งให้ tool ทำงานทันทีโดยไม่ยิงคำขอรอบถัดไป
     * (และแคชผลไว้ ถ้าไม่ break ก็ไม่ถูกเรียกซ้ำ) จึงหยุดตรงนี้ได้อย่างปลอดภัย
     *
     * **ตัดเฉพาะตอน tool สำเร็จเท่านั้น** — ถ้า tool ตอบว่าไม่ผ่าน
     * (เช่นชื่อชนิดกิจกรรมไม่ตรง) ต้องปล่อยให้เดินรอบสอง ไม่งั้นโมเดล
     * ไม่มีโอกาสแก้ตัว ซึ่งเป็นกลไกที่กู้เคสชื่อชนิดเพี้ยนไว้ได้
     */
    if (message.stop_reason === "tool_use") {
      await runner.generateToolResponse();
      if (hasComposedReply(task.id)) {
        composed = takeComposedReply(task.id);
        break;
      }
    }
  }

  await Promise.all(pendingEvents);

  if (!final) {
    throw new Error("ไม่ได้รับคำตอบจากโมเดลเลย");
  }

  if (final.stop_reason === "refusal") {
    throw new Error(
      `โมเดลปฏิเสธคำขอนี้: ${final.stop_details?.explanation ?? "ไม่ระบุเหตุผล"}`,
    );
  }

  const text = final.content
    .filter(
      (block): block is Anthropic.Beta.BetaTextBlock => block.type === "text",
    )
    .map((block) => block.text)
    .join("\n")
    .trim();

  /**
   * จบตั้งแต่รอบเดียว = โมเดลยังไม่ได้พูดปิดท้าย ซึ่งตั้งใจให้เป็นแบบนั้น
   * ใช้ข้อความที่โค้ดประกอบไว้เป็นผลของงานแทน — Discord และหน้าประวัติงาน
   * จะได้เห็นข้อความเดียวกับที่ครูได้รับจริง ไม่ใช่ช่องว่าง
   */
  if (composed !== undefined) {
    return {
      text: composed,
      model: usedModel,
      costUsd: totalCost,
      toolCalls:
        Object.values(toolBreakdown).reduce((sum, n) => sum + n, 0) || toolCalls,
      rounds,
      toolBreakdown,
    };
  }

  if (text.length === 0) {
    throw new Error(
      `agent ไม่ได้ตอบข้อความกลับมา (stop_reason: ${final.stop_reason ?? "unknown"})`,
    );
  }

  return {
    text,
    model: usedModel,
    costUsd: totalCost,
    // ใช้ยอดจริงจากบล็อก tool_use เสมอ ถอยไปใช้ตัวนับเดิมเมื่อไม่มีข้อมูล
    toolCalls:
      Object.values(toolBreakdown).reduce((sum, n) => sum + n, 0) || toolCalls,
    rounds,
    toolBreakdown,
  };
}
