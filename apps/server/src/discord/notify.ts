import {
  AttachmentBuilder,
  ThreadAutoArchiveDuration,
  type Message,
} from "discord.js";

import { getAgent } from "../agents/registry.js";
import { config } from "../config.js";
import { getTask } from "../db/repo.js";
import type { MonitoredDocumentRow, TaskRow } from "../db/schema.js";
import { listOutputFiles } from "../storage/files.js";
import { fetchSendableChannel } from "./bot.js";
import {
  agentBot as agentBotFor,
  agentVoice,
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
): Promise<void> {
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

  if (ownBot && (await sendAsAgentBot(agentId, channelId, content, files, replyToId))) {
    return;
  }

  const attachments = files.map((file) =>
    new AttachmentBuilder(file.data ?? file.path ?? "", { name: file.name }),
  );

  if (voice) {
    await voice.webhook.send({
      content,
      username: voice.username,
      ...(attachments.length > 0 ? { files: attachments } : {}),
      ...(voice.threadId ? { threadId: voice.threadId } : {}),
    });
    return;
  }

  const channel = await fetchSendableChannel(channelId);
  if (!channel) return;
  await channel.send({
    content,
    ...(attachments.length > 0 ? { files: attachments } : {}),
    ...replyTo(replyToId),
  });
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
 * รายงานความเคลื่อนไหวของ LINE OA
 *
 * แยกจาก #alerts เพราะคนละเจตนา — alerts คือ "มีอะไรพัง ต้องเข้าไปดู"
 * ส่วนห้องนี้คือ "เกิดอะไรขึ้นบ้างวันนี้" ซึ่งอ่านผ่าน ๆ ได้ ไม่ต้องลงมือทำอะไร
 * ถ้าปนกันห้อง alerts จะเต็มจนเรื่องที่ต้องรีบจริงจมหาย
 *
 * **ข้อความพวกนี้ไม่ใช่น้องมุดสังพูด** เป็น log ที่โค้ดเขียนตอนครูทำอะไรบางอย่าง
 * จึงติดป้ายช่องทางไว้ ไม่ใช่ป้ายชื่อเอเจ้นท์ — มุดสังเป็นคนงานเบื้องหลังที่ webhook
 * ปลุกให้อ่านรูปแล้วจบ ไม่ได้มีตัวตนใน Discord และไม่ควรทำให้ดูเหมือนมี
 *
 * ไม่ได้ตั้งช่องไว้ = เงียบไป ไม่ถือว่าผิดพลาด
 */
export async function reportLineActivity(message: string): Promise<void> {
  if (!config.discord.enabled) return;
  const room = await fetchSendableChannel(config.discord.channels.lineActivity);
  const tagged = `\`[LINE]\` ${message}`;
  await room?.send(tagged.slice(0, DISCORD_MESSAGE_LIMIT));
}

const SOURCE_LABELS: Record<string, string> = {
  tkk2: "หนังสือราชการ",
  tkk3: "หนังสือเวียน",
};

/** แจ้งหนังสือใหม่ที่พบจาก MyOffice */
export async function notifyNewDocuments(
  docs: MonitoredDocumentRow[],
): Promise<string | null> {
  if (!config.discord.enabled || docs.length === 0) return null;

  // ต้องเป็นห้องที่ handler รับข้อความ มิฉะนั้น thread ที่เปิดจะตอบต่อไม่ได้
  // (#job-updates เป็นห้องแจ้งเตือนทางเดียว ใช้ไม่ได้กับการถามต่อ)
  const channel =
    (await fetchSendableChannel(config.discord.channels.webMonitor)) ??
    (await fetchSendableChannel(config.discord.channels.fodfod));
  if (!channel) return null;

  const header =
    docs.length === 1
      ? "📬 มีหนังสือใหม่ใน MyOffice"
      : `📬 มีหนังสือใหม่ใน MyOffice ${docs.length} ฉบับ`;

  const lines = docs.map((doc) => {
    const kind = SOURCE_LABELS[doc.source] ?? doc.source;
    const from = doc.sender ? ` · จาก ${doc.sender}` : "";
    const when = doc.sentAtText ? ` · ${doc.sentAtText}` : "";
    const reg = doc.regNumber ? ` (${doc.regNumber})` : "";
    return `**[${kind}]** ${doc.title}${reg}${from}${when}\n<${doc.detailUrl}>`;
  });

  // Discord จำกัด 2000 ตัวอักษรต่อข้อความ — ทยอยส่งเป็นก้อน
  let first: Message | undefined;
  let buffer = header;
  for (const line of lines) {
    if (buffer.length + line.length + 2 > DISCORD_MESSAGE_LIMIT) {
      const sent = await channel.send(buffer);
      first ??= sent;
      buffer = "";
    }
    buffer += (buffer ? "\n\n" : "") + line;
  }
  if (buffer) {
    const sent = await channel.send(buffer);
    first ??= sent;
  }

  // เปิด thread ให้ข้อความแจ้งเตือน เพื่อให้ถามต่อกับโฟ้ดโฟ้ดได้
  // โดยบทสนทนานั้นแยกขาดจาก thread อื่น ไม่ปนกัน
  if (first && "startThread" in first) {
    try {
      const thread = await first.startThread({
        name: threadName(docs),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      });
      return thread.id;
    } catch {
      // เปิด thread ไม่ได้ (เช่นห้องไม่รองรับ) — ยังถือว่าแจ้งสำเร็จ
    }
  }
  return first ? "sent" : null;
}

function threadName(docs: MonitoredDocumentRow[]): string {
  const base =
    docs.length === 1 && docs[0]
      ? `หนังสือใหม่: ${docs[0].title}`
      : `หนังสือใหม่ ${docs.length} ฉบับ`;
  return base.length > 90 ? `${base.slice(0, 89)}…` : base;
}
