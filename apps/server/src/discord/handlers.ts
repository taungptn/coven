import type { Message } from "discord.js";

import { config } from "../config.js";
import { ensureProject } from "../db/projects.js";
import { addTaskEvent, addTaskFile, createTask } from "../db/repo.js";
import {
  explicitRoute,
  listenChannels,
  resolveAgentForChannel,
} from "../db/routes.js";
import { enqueueTask } from "../queue/index.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";
import { handleAdminCommand } from "./admin-commands.js";
import { collectMessage, setBurstHandler } from "./inbox.js";
import { reactAs } from "./voices.js";

/** ไฟล์แนบใหญ่กว่านี้ไม่ดาวน์โหลด */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const DEFAULT_PROMPT_WITH_FILES = "ช่วยดูไฟล์ที่แนบมาให้หน่อย";

/**
 * รับข้อความจาก Discord แล้วแปลงเป็น task
 *
 * ขอบเขต: ตอบเฉพาะเจ้าของระบบ และเฉพาะในห้อง #fodfod หรือ thread ที่แตกจากห้องนั้น
 * ข้อความอื่นทั้งหมดถูกเมิน — bot ไม่ยุ่งกับห้องแจ้งเตือนของตัวเอง
 *
 * **ที่ที่พิมพ์ = บทสนทนาหนึ่งอัน** ห้องก็คือบทสนทนาหนึ่ง เธรดก็คือบทสนทนาหนึ่ง
 *
 * เดิมทุกข้อความในห้องแตกเธรดใหม่ให้อัตโนมัติ ผลคือถามต่อในห้องไม่ได้เลย —
 * แต่ละข้อความกลายเป็นบทสนทนาคนละอัน จึงไม่มีประวัติต่อกัน ต้องเข้าไปพิมพ์ในเธรด
 * ทุกครั้งถึงจะคุยโต้ตอบได้ ซึ่งเป็นการบังคับให้ย้ายที่พิมพ์เพื่อแลกกับความจำ
 *
 * ตอนนี้ห้องเก็บประวัติของตัวเองเหมือนเธรด อยากแยกเรื่องค่อยแตกเธรดเอง
 * (แตกจาก Discord โดยตรง หรือสั่ง `/แยกเธรด`) — จ่ายค่าแยกเมื่อต้องการแยกจริง ๆ
 */
export async function handleDiscordMessage(message: Message): Promise<void> {
  if (!config.discord.enabled) return;
  if (message.author.bot) return;
  if (message.author.id !== config.discord.ownerId) return;
  // DM ไม่รองรับ — ต้องอยู่ในเซิร์ฟเวอร์เท่านั้น (และ startThread ต้องการ guild)
  if (!message.inGuild()) return;

  // ห้องที่บอทรับงาน มาจากตารางเส้นทาง (ห้องตั้งต้น + ห้องที่ผู้ดูแลเพิ่มเอง)
  // ห้องเฝ้าดูหนังสืออยู่ในนั้นด้วย เพื่อให้ถามต่อจากการแจ้งเตือนได้
  const acceptedChannels = await listenChannels();
  const channel = message.channel;

  // คำสั่งผู้ดูแล — ตอบในโค้ดตรง ๆ ไม่เรียกโมเดล และไม่เปิด thread ใหม่ให้รก
  // ต้องดักก่อน startThread ข้างล่าง ไม่งั้นทุกคำสั่งจะทิ้ง thread ว่างไว้หนึ่งอัน
  const content = message.content.trim();
  if (content.startsWith("/")) {
    const inAcceptedPlace = channel.isThread()
      ? Boolean(channel.parentId && acceptedChannels.has(channel.parentId))
      : acceptedChannels.has(channel.id);
    if (inAcceptedPlace && (await handleAdminCommand(message, content))) {
      return;
    }
  }

  /*
   * ผ่านด่านแล้วยังไม่สร้างงาน — เข้าคิวรวมกับข้อความที่ตามมาก่อน
   *
   * คนสั่งงานพิมพ์เป็นชุด (พิมพ์ → ลากไฟล์มาวาง → พิมพ์ต่อ) ถ้าสร้างงานตั้งแต่
   * ข้อความแรก งานจะเริ่มโดยไม่มีไฟล์ แล้วจ่ายค่าโมเดลไปกับข้อมูลครึ่งเดียว
   * รายละเอียดอยู่ที่ discord/inbox.ts
   */
  collectMessage(message);
}

/**
 * เนื้อข้อความรวมของที่ **แชร์ต่อ (forward)** มาด้วย
 *
 * Discord ส่งข้อความที่แชร์ต่อมาโดยที่ `content` ของตัวมันเอง **ว่างเปล่า** เนื้อจริง
 * อยู่ใน `messageSnapshots` — ไม่ดึงออกมาก็เท่ากับผู้ใช้แชร์มาแล้วระบบเมินเงียบ ๆ
 *
 * ใช้บ่อยที่สุดกับการแจ้งเตือนหนังสือใหม่จาก MyOffice: แชร์ข้อความนั้นเข้าเธรดของ
 * กุ้บกิ้บได้เลย ไม่ต้องคัดลอกชื่อเรื่องหรือเลขทะเบียนเอง (ซึ่งเป็นจุดที่พิมพ์ผิดง่าย)
 */
function messageText(row: Message): string {
  const parts = [row.content.trim()];
  for (const snapshot of row.messageSnapshots?.values() ?? []) {
    const text = snapshot.content?.trim();
    if (text) parts.push(text);
  }
  return parts.filter((text) => text.length > 0).join("\n");
}

/** ไฟล์ที่ติดมากับข้อความที่แชร์ต่อ — อยู่ใน snapshot เหมือนกัน ไม่ได้อยู่ที่ตัวข้อความ */
function forwardedAttachments(row: Message) {
  return [...(row.messageSnapshots?.values() ?? [])].flatMap((snapshot) => [
    ...(snapshot.attachments?.values() ?? []),
  ]);
}

/** งานหนึ่งใบต่อหนึ่งชุดข้อความ — เรียกจาก inbox.ts เมื่อผู้ใช้พิมพ์จบแล้ว */
async function startTaskFromBurst(messages: Message[]): Promise<void> {
  const first = messages[0];
  if (!first) return;

  const channel = first.channel;
  const acceptedChannels = await listenChannels();

  let sourceRef: string;
  /** ห้องที่ใช้หาว่าใครรับงาน — เธรดที่ไม่ได้ตั้งเส้นทางเองใช้ของห้องแม่ */
  let routeChannelId: string;
  /** เธรดตั้งเส้นทางของตัวเองไว้ (สั่งเอเจ้นท์ตัวนั้นตรง ๆ) */
  let threadAgentId: string | undefined;

  if (channel.isThread()) {
    if (!channel.parentId || !acceptedChannels.has(channel.parentId)) return;
    sourceRef = channel.id;
    routeChannelId = channel.parentId;
    /*
     * เธรดมีเส้นทางของตัวเองได้ — `/แยก กุ้บกิ้บ ...` ตั้งไว้
     *
     * มีไว้เพื่อสั่งผู้เชี่ยวชาญตรง ๆ โดยไม่ต้องผ่านโฟ้ดโฟ้ด งานเอกสารที่รู้อยู่แล้ว
     * ว่าต้องการอะไร การผ่านตัวกลางคือจ่ายอีกหนึ่งเทิร์นเพื่อส่งข้อความต่อ
     * และเพิ่มจุดที่ถ้อยคำอาจเพี้ยนหนึ่งจุดโดยไม่ได้อะไรกลับมา
     */
    threadAgentId = await explicitRoute(channel.id);
    /*
     * เธรด = โปรเจกต์ กล่องจึงเกิดเองตั้งแต่ข้อความแรก ไม่ต้องสั่งเปิด
     *
     * การมีแถวกล่องอยู่จริงคือสิ่งที่แยก "เธรด" ออกจาก "ห้อง" ให้ทั้งระบบเห็น —
     * เครื่องมือจดบันทึกและคำสั่งกล่องดูที่แถวนี้ ไม่ต้องส่งต่อกันว่าตอนนี้อยู่ที่ไหน
     */
    await ensureProject(sourceRef, channel.name);
  } else if (acceptedChannels.has(channel.id)) {
    // ห้อง = แชท มีแค่ประวัติล่าสุด ไม่มีกล่องสะสม (อยากได้กล่องให้แยกเธรด)
    sourceRef = channel.id;
    routeChannelId = channel.id;
  } else {
    return;
  }

  // ทุกข้อความในชุดต่อกันเป็นโจทย์เดียว ไฟล์จากทุกข้อความรวมเป็นกองเดียว
  const input = messages
    .map((row) => messageText(row))
    .filter((text) => text.length > 0)
    .join("\n");
  const attachments = messages.flatMap((row) => [
    ...row.attachments.values(),
    ...forwardedAttachments(row),
  ]);
  if (input.length === 0 && attachments.length === 0) return;

  const agentId = threadAgentId ?? (await resolveAgentForChannel(routeChannelId));

  const task = await createTask({
    source: "discord",
    sourceRef,
    // ตอบใต้ข้อความ **แรก** ของชุด — จุดที่ผู้ใช้เริ่มเรื่องนี้ ไม่ใช่ไฟล์ใบสุดท้าย
    sourceMessageId: first.id,
    agentId,
    input: input.length > 0 ? input : DEFAULT_PROMPT_WITH_FILES,
  });

  await addTaskEvent(task.id, "queued", "รับงานจาก Discord", {
    channelId: channel.id,
    threadId: sourceRef,
    agentId,
    messageCount: messages.length,
  });

  for (const attachment of attachments) {
    try {
      if (attachment.size > MAX_ATTACHMENT_BYTES) {
        await addTaskEvent(
          task.id,
          "queued",
          `ข้ามไฟล์ ${attachment.name} เพราะใหญ่เกิน 20MB`,
        );
        continue;
      }

      const response = await fetch(attachment.url);
      if (!response.ok) {
        throw new Error(`ดาวน์โหลดไม่สำเร็จ (HTTP ${response.status})`);
      }

      const data = Buffer.from(await response.arrayBuffer());
      const stored = await storeTaskFile(task.id, attachment.name, data);

      await addTaskFile({
        taskId: task.id,
        filename: stored.filename,
        storagePath: stored.storagePath,
        mimeType: guessMimeType(
          stored.filename,
          attachment.contentType ?? undefined,
        ),
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await addTaskEvent(
        task.id,
        "queued",
        `เก็บไฟล์ ${attachment.name} ไม่สำเร็จ: ${detail}`,
      );
    }
  }

  await enqueueTask(task.id);
  // อีโมจิรับงานก็ควรเป็นของเจ้าของห้อง ด้วยเหตุผลเดียวกับจุดสามจุด
  // routeChannelId คือห้องแม่เมื่ออยู่ในเธรด และเป็นห้องตัวเองเมื่ออยู่ในห้อง
  // ซึ่งตรงกับที่ restOfPlace ต้องการพอดีทั้งสองกรณี
  if (!(await reactAs(channel.id, routeChannelId, first.id, "⏳"))) {
    await first.react("⏳").catch(() => undefined);
  }
}

setBurstHandler(startTaskFromBurst);
