import {
  AttachmentBuilder,
  ThreadAutoArchiveDuration,
  type Message,
} from "discord.js";

import { getAgent } from "../agents/registry.js";
import { config } from "../config.js";
import { getTask } from "../db/repo.js";
import { lineActivityChannel, noticeChannel } from "../db/routes.js";
import type { MonitoredDocumentRow, TaskRow } from "../db/schema.js";
import { listOutputFiles } from "../storage/files.js";
import { fetchSendableChannel } from "./bot.js";
import {
  agentBot as agentBotFor,
  agentVoice,
  botUserOf,
  sendAsAgentBot,
  type SendFile,
} from "./voices.js";

/** Discord จำกัดข้อความละ 2000 ตัวอักษร — ยาวกว่านี้ส่งเป็นไฟล์แทน */
const DISCORD_MESSAGE_LIMIT = 2000;

/** ไฟล์ผลลัพธ์ที่ใหญ่กว่านี้ไม่แนบขึ้น Discord */
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export interface FinishInfo {
  model: string;
  costUsd: number;
  toolCalls: number;
}

/**
 * ป้ายบอกว่าใครพูด
 *
 * บอทมีบัญชีเดียว ทุกข้อความจึงขึ้นชื่อเดียวกันหมดไม่ว่าเนื้อหาจะเป็นของใคร
 * ป้ายชื่อเป็นทางที่ถูกที่สุดและซื่อตรงที่สุด — บอกที่มาโดยไม่แสร้งว่าเป็นคนละบัญชี
 * (webhook สวมชื่อ+รูปทำให้หน้ากากเนียนขึ้น แต่ข้างในไม่ได้แยกจากกันเพิ่มขึ้นเลย)
 */
function speakerLabel(agentId: string): string {
  return `**${getAgent(agentId)?.name ?? agentId}**`;
}

/**
 * ตอบใต้ข้อความที่สั่งงาน ไม่ใช่ตอบลอย ๆ ในห้อง
 *
 * ในห้องเดียวมีหลายเรื่องค้างพร้อมกันได้ และงานที่ส่งต่อให้ผู้เชี่ยวชาญกลับมาช้ากว่า
 * งานที่ตอบเองเสมอ — ถ้าตอบลอย ๆ ลำดับข้อความจะไม่ตรงกับลำดับคำถาม
 * reply ของ Discord ผูกคำตอบกับคำถามให้เห็นด้วยตา จึงตามเรื่องได้โดยไม่ต้องแตกเธรด
 *
 * failIfNotExists: false — ข้อความต้นทางถูกลบทิ้งได้ ไม่ควรทำให้คำตอบหายตามไปด้วย
 */
function replyTo(messageId: string | null | undefined) {
  return messageId
    ? { reply: { messageReference: messageId, failIfNotExists: false } }
    : {};
}

/**
 * ส่งผลงานกลับ ถ้ายาวเกินลิมิตให้แนบเป็นไฟล์ .md แทน
 *
 * สองทางส่ง เลือกตามว่าเอเจ้นท์เป็นเจ้าของที่ตรงนั้นไหม:
 *
 *   **เป็นเจ้าของ** → ส่งผ่าน webhook พูดในนามตัวเองพร้อมรูป ไม่ต้องมีป้ายชื่อ
 *   **ไม่ใช่**       → ส่งด้วยบัญชีบอท ติดป้ายชื่อ และ **ตอบใต้ข้อความที่สั่ง**
 *
 * เหตุผลที่ไม่ใช้ webhook ทุกที่อยู่ที่ discord/webhooks.ts — สรุปสั้น ๆ คือ
 * webhook ตอบแบบ reply ไม่ได้ ซึ่งในห้องที่มีหลายเรื่องค้างพร้อมกันคือสิ่งที่ขาดไม่ได้
 */
async function sendResult(
  channelId: string,
  agentId: string,
  body: string,
  filenameBase: string,
  outputs: SendFile[] = [],
  replyToId?: string | null,
): Promise<string | undefined> {
  /*
   * มีบัญชีของตัวเองก็ใช้เลย ไม่ต้องดูว่าเป็นเจ้าของห้องไหม
   *
   * บัญชีจริงตอบแบบ reply ได้ จึงไม่มีอะไรต้องแลก — ต่างจาก webhook ที่ตอบไม่ได้
   * เลยต้องจำกัดไว้เฉพาะห้องที่มีเรื่องเดียว
   */
  const ownBot = Boolean(agentBotFor(agentId));
  const voice = ownBot ? undefined : await agentVoice(channelId, agentId);
  // พูดในนามตัวเองอยู่แล้วก็ไม่ต้องมีป้ายชื่อซ้ำ
  const text = ownBot || voice ? body : `${speakerLabel(agentId)}\n${body}`;

  const tooLong = text.length > DISCORD_MESSAGE_LIMIT;
  const content = tooLong
    ? `${text.slice(0, DISCORD_MESSAGE_LIMIT - 200)}\n\n…(ยาวเกินขีดจำกัด ดูฉบับเต็มในไฟล์แนบ)`
    : text;
  const files: SendFile[] = [
    ...(tooLong
      ? [{ name: `${filenameBase}.md`, data: Buffer.from(text, "utf8") }]
      : []),
    ...outputs,
  ];

  if (ownBot) {
    const sentId = await sendAsAgentBot(agentId, channelId, content, files, replyToId);
    if (sentId) return sentId;
  }

  const attachments = files.map((file) =>
    new AttachmentBuilder(file.data ?? file.path ?? "", { name: file.name }),
  );

  if (voice) {
    const sent = await voice.webhook.send({
      content,
      username: voice.username,
      ...(attachments.length > 0 ? { files: attachments } : {}),
      ...(voice.threadId ? { threadId: voice.threadId } : {}),
    });
    return sent.id;
  }

  const channel = await fetchSendableChannel(channelId);
  if (!channel) return undefined;
  const sent = await channel.send({
    content,
    ...(attachments.length > 0 ? { files: attachments } : {}),
    ...replyTo(replyToId),
  });
  return sent.id;
}

/**
 * ให้เอเจ้นท์พูดในห้อง/เธรด — ใช้ทางส่งเดียวกับผลงานทุกอย่าง (บัญชีตัวเอง → webhook → ป้ายชื่อ)
 *
 * มีไว้ให้การทำงานร่วมกันขึ้นมาให้เห็น: บรีฟตอนส่งต่องาน คำถามกับคำตอบตอนปรึกษา
 * ของพวกนี้เกิดอยู่แล้วทุกครั้ง แค่เคยเกิดในที่มืด — การโพสต์ไม่เรียกโมเดลเพิ่มเลย
 *
 * คืน id ของข้อความ เพื่อให้คำตอบของอีกฝ่ายมาเกาะใต้ข้อความนี้ได้เป็นสาย
 * ล้มเหลวคืน undefined ไม่ throw — การแสดงให้เห็นพลาดได้ งานจริงต้องเดินต่อ
 */
export async function speakAs(args: {
  channelId: string;
  agentId: string;
  content: string;
  replyToId?: string | null;
}): Promise<string | undefined> {
  if (!config.discord.enabled) return undefined;
  try {
    return await sendResult(
      args.channelId,
      args.agentId,
      args.content,
      `${args.agentId}-${Date.now()}`,
      [],
      args.replyToId,
    );
  } catch (error) {
    console.error(`[discord] ${args.agentId} พูดในห้อง ${args.channelId} ไม่สำเร็จ:`, error);
    return undefined;
  }
}

/**
 * เรียกเพื่อนร่วมทีมในข้อความ — @จริงถ้ามีบัญชี (กดดูโปรไฟล์ได้ และ reply กลับหาถูกตัว)
 * ไม่มีบัญชีก็ใช้ชื่อตัวหนา ซึ่งยังอ่านรู้เรื่องว่าส่งให้ใคร
 */
export function agentMention(agentId: string): string {
  const userId = botUserOf(agentId);
  return userId ? `<@${userId}>` : `**${getAgent(agentId)?.name ?? agentId}**`;
}

/**
 * ชื่อเธรดงานที่เปิดจากบรีฟ — ชื่อขั้นถ้ามี ไม่งั้นบรรทัดแรกของบรีฟ
 *
 * ชื่อตั้งต้น "งานของกุ้บกิ้บ" ใช้ไม่ได้ เพราะทุกเธรดจะชื่อเหมือนกันหมด
 * หาเธรดย้อนหลังไม่เจอ — บรรทัดแรกของบรีฟมักเป็นตัวเรื่องอยู่แล้ว
 */
export function workThreadName(stage: string | undefined, brief: string): string {
  const base = stage?.trim() || brief.trim().split("\n")[0]?.trim() || "งานใหม่";
  return base.length > 90 ? `${base.slice(0, 89)}…` : base;
}

/**
 * ตัดข้อความที่จะโชว์ให้เห็นการทำงานร่วมกัน
 *
 * บรีฟหรือคำตอบปรึกษาที่ยาวมากไม่ต้องโชว์ทั้งหมด ของเต็มอยู่บนกระดานงานแล้ว —
 * ถ้าปล่อยยาวเกินลิมิต ทางส่งจะแนบเป็นไฟล์ .md ซึ่งรกห้องโดยไม่มีใครเปิดอ่าน
 */
export function clipForShow(text: string, limit = 1500): string {
  const trimmed = text.trim();
  return trimmed.length > limit
    ? `${trimmed.slice(0, limit - 1)}…\n_(ฉบับเต็มอยู่บนกระดานงาน)_`
    : trimmed;
}

export async function notifyTaskFinished(
  task: TaskRow,
  info: FinishInfo,
): Promise<void> {
  if (!config.discord.enabled) return;

  if (task.source === "discord" && task.sourceRef && task.result) {
    // ไฟล์ที่ agent สร้างด้วย save_output ส่งแนบไปพร้อมคำตอบ
    const outputs = await listOutputFiles(task.rootTaskId ?? task.id);
    const attachments: SendFile[] = outputs
      .filter((file) => file.sizeBytes <= MAX_UPLOAD_BYTES)
      .slice(0, 5)
      .map((file) => ({ name: file.filename, path: file.path }));

    await sendResult(
      task.sourceRef,
      task.agentId,
      task.result,
      `task-${task.id.slice(0, 8)}`,
      attachments,
      task.sourceMessageId,
    );
  }

  /*
   * ห้องรายงานค่าใช้จ่าย — **ใครใช้เงิน คนนั้นรายงาน**
   *
   * เดิมทุกบรรทัดส่งด้วยบอทหลักแล้วเขียน id ของเอเจ้นท์ไว้ในข้อความ อ่านแล้วต้องไล่
   * ทีละบรรทัดว่าใครเป็นคนใช้ · ให้แต่ละตัวรายงานด้วยบัญชีตัวเองแล้วรูปกับชื่อ
   * ทำหน้าที่นั้นแทน กวาดตาทีเดียวก็เห็นว่าเงินหมดไปกับใคร
   */
  if (config.discord.channels.jobUpdates) {
    const cost = info.costUsd.toFixed(4);
    await sendResult(
      config.discord.channels.jobUpdates,
      task.agentId,
      `✅ งานเสร็จ \`${task.id.slice(0, 8)}\` — ${info.model} · $${cost}` +
        (info.toolCalls > 0 ? ` · ใช้ tool ${info.toolCalls} ครั้ง` : ""),
      `usage-${task.id.slice(0, 8)}`,
    );
  }
}

export async function notifyTaskFailed(
  taskId: string,
  message: string,
): Promise<void> {
  if (!config.discord.enabled) return;

  const task = await getTask(taskId);

  if (task?.source === "discord" && task.sourceRef) {
    await sendResult(
      task.sourceRef,
      task.agentId,
      `⚠️ ทำงานไม่สำเร็จ: ${message.slice(0, 1800)}`,
      `task-${taskId.slice(0, 8)}-error`,
      [],
      task.sourceMessageId,
    );
  }

  const alerts = await fetchSendableChannel(config.discord.channels.alerts);
  await alerts?.send(
    `🔴 task \`${taskId.slice(0, 8)}\` ล้มเหลว\n\`\`\`\n${message.slice(0, 1500)}\n\`\`\``,
  );
}

/** แจ้งเตือนเข้าห้อง #alerts */
export async function notifyAlert(message: string): Promise<void> {
  if (!config.discord.enabled) return;
  const alerts = await fetchSendableChannel(config.discord.channels.alerts);
  await alerts?.send(message.slice(0, DISCORD_MESSAGE_LIMIT));
}



/**
 * รายงานความเคลื่อนไหวของ LINE OA — **ในนามน้องมุดสัง** (ชื่อ + รูปแมวส้ม ผ่าน webhook)
 *
 * แยกจาก #alerts เพราะคนละเจตนา — alerts คือ "มีอะไรพัง ต้องเข้าไปดู"
 * ส่วนห้องนี้คือ "เกิดอะไรขึ้นบ้างวันนี้" ซึ่งอ่านผ่าน ๆ ได้ ไม่ต้องลงมือทำอะไร
 * ถ้าปนกันห้อง alerts จะเต็มจนเรื่องที่ต้องรีบจริงจมหาย
 *
 * **ไม่เรียกโมเดลเลย** — ข้อความประกอบด้วยโค้ดจากข้อมูลที่บันทึกแล้ว เจ้าของระบบสั่งให้
 * มุดสังเป็นคนแจ้ง (เดิมติดป้าย [LINE] จากบอทหลัก) ซึ่งตรงกับความจริง: ใบพวกนี้คืองานที่มุดสังอ่าน
 * สิทธิ์ของมุดสังไม่เปลี่ยน — มันยังคุยกับครูทาง LINE อย่างเดียวและค้นข้ามครูไม่ได้
 *
 * webhook ตอบ reply ไม่ได้ ซึ่งไม่เสียอะไรที่นี่ เพราะรายงานแต่ละบรรทัดยืนได้ด้วยตัวเอง
 * ใช้ webhook ไม่ได้ (สิทธิ์ Manage Webhooks ไม่พอ) ถอยไปบอทหลัก + ป้ายชื่อ ข้อความไม่หาย
 *
 * ไม่ได้ตั้งห้องไว้ = เงียบไป ไม่ถือว่าผิดพลาด
 */
export async function reportLineActivity(message: string): Promise<void> {
  if (!config.discord.enabled) return;
  const channelId = await lineActivityChannel();
  if (!channelId) return;

  const text = message.slice(0, DISCORD_MESSAGE_LIMIT);
  const voice = await agentVoice(channelId, LINE_AGENT_ID, { anyPlace: true });
  if (voice) {
    await voice.webhook.send({
      content: text,
      username: voice.username,
      // รายงานไม่ควร @ ใครโดยไม่ตั้งใจ — ชื่อครูบางคนพิมพ์มากับเครื่องหมายแปลก ๆ
      allowedMentions: { parse: [] },
      ...(voice.threadId ? { threadId: voice.threadId } : {}),
    });
    return;
  }

  const room = await fetchSendableChannel(channelId);
  await room?.send({
    content: `${speakerLabel(LINE_AGENT_ID)}\n${text}`.slice(0, DISCORD_MESSAGE_LIMIT),
    allowedMentions: { parse: [] },
  });
}

/** เอเจ้นท์ที่ดูแล LINE OA — เจ้าของรายงานในห้องนี้ */
const LINE_AGENT_ID = "moodsan";

const SOURCE_LABELS: Record<string, string> = {
  tkk2: "หนังสือราชการ",
  tkk3: "หนังสือเวียน",
};

/**
 * แจ้งได้ไม่เกินเท่านี้ต่อรอบ ที่เหลือยังค้างเป็น "ยังไม่ได้แจ้ง" ให้รอบหน้าหยิบต่อ
 *
 * ฉบับละข้อความ + ฉบับละเธรด = สองคำขอต่อฉบับ หลังระบบล่มไปนานจะมีของค้างเป็นสิบ
 * ยิงรวดเดียวชนลิมิตห้องละ ๕ ข้อความต่อ ๕ วินาที แล้วลำดับเธรดจะสลับกันไปหมด
 */
export const NOTICES_PER_ROUND = 10;

/** ข้อความแจ้งหนังสือหนึ่งฉบับ — แยกเป็นฟังก์ชันล้วนให้เทสต์ได้โดยไม่แตะ Discord */
export function formatDocumentNotice(
  doc: MonitoredDocumentRow,
  mentionUserId?: string,
): string {
  const kind = SOURCE_LABELS[doc.source] ?? doc.source;
  const from = doc.sender ? ` · จาก ${doc.sender}` : "";
  const when = doc.sentAtText ? ` · ${doc.sentAtText}` : "";
  const reg = doc.regNumber ? ` (${doc.regNumber})` : "";
  const text =
    `${mentionUserId ? `<@${mentionUserId}> ` : ""}` +
    `📬 **[${kind}]** ${doc.title}${reg}${from}${when}\n<${doc.detailUrl}>`;
  return text.length > DISCORD_MESSAGE_LIMIT
    ? `${text.slice(0, DISCORD_MESSAGE_LIMIT - 1)}…`
    : text;
}

export function documentThreadName(doc: MonitoredDocumentRow): string {
  const base = doc.title.trim() || "หนังสือใหม่";
  return base.length > 90 ? `${base.slice(0, 89)}…` : base;
}

export interface DocumentNotice {
  docId: string;
  /** เปิดเธรดไม่ได้ (เช่นห้องไม่รองรับ) = ยังถือว่าแจ้งสำเร็จ แค่ไม่มีที่ให้คุยต่อ */
  threadId?: string;
}

/**
 * แจ้งหนังสือใหม่ที่พบจาก MyOffice — **ฉบับละข้อความ ฉบับละเธรด**
 *
 * เดิมหนึ่งรอบตรวจ = หนึ่งข้อความหนึ่งเธรด รวมทุกฉบับที่เจอ ("หนังสือใหม่ ๓ ฉบับ")
 * แต่คนตอบในเธรดเพื่อสั่งงาน **ทีละเรื่อง** — ฉบับละเธรดจึงสั่งงานแต่ละเรื่องแยกกันได้จริง
 * เธรดของแต่ละฉบับเป็นกล่องของตัวเอง ปิดได้เมื่อเรื่องนั้นจบ ไม่ต้องรอเรื่องอื่นในรอบเดียวกัน
 *
 * คืนเฉพาะฉบับที่ส่งถึงจริง — ผู้เรียกทำเครื่องหมายเฉพาะฉบับพวกนั้น ที่เหลือแจ้งซ้ำรอบหน้า
 */
export async function notifyNewDocuments(
  docs: MonitoredDocumentRow[],
): Promise<DocumentNotice[]> {
  if (!config.discord.enabled || docs.length === 0) return [];

  // ต้องเป็นห้องที่ handler รับข้อความ มิฉะนั้นเธรดที่เปิดจะตอบต่อไม่ได้
  const channel = await fetchSendableChannel(await noticeChannel());
  if (!channel) return [];

  /*
   * @เจ้าของระบบเฉพาะข้อความแรกของรอบ — ให้มือถือเด้งแน่นอนโดยไม่ขึ้นกับการตั้งแจ้งเตือนของห้อง
   *
   * ไม่ @ ทุกฉบับ เพราะหลังระบบหยุดไปนานจะมีของค้างเป็นสิบ เด้งสิบครั้งติดกันคือเหตุให้ปิดเสียงห้องทิ้ง
   * แล้วฉบับสำคัญครั้งหน้าก็เงียบไปด้วย
   */
  const ownerId = config.discord.ownerId;
  const sent: DocumentNotice[] = [];
  for (const [index, doc] of docs.slice(0, NOTICES_PER_ROUND).entries()) {
    let message: Message;
    try {
      const mention = index === 0 ? ownerId : undefined;
      message = await channel.send({
        content: formatDocumentNotice(doc, mention),
        allowedMentions: { users: mention ? [mention] : [] },
      });
    } catch (error) {
      // ส่งฉบับนี้ไม่ได้ = ฉบับถัดไปก็คงไม่ได้ หยุดรอบนี้ไว้ ที่เหลือยังค้างให้รอบหน้า
      console.error("[discord] แจ้งหนังสือใหม่ไม่สำเร็จ:", error);
      break;
    }

    try {
      const thread = await message.startThread({
        name: documentThreadName(doc),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      });
      sent.push({ docId: doc.id, threadId: thread.id });
    } catch {
      sent.push({ docId: doc.id });
    }
  }
  return sent;
}
