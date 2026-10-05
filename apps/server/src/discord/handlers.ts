import { MessageReferenceType, ThreadAutoArchiveDuration, type Message } from "discord.js";

import {
  DEFAULT_AGENT_ID,
  getAgent,
  listAgents,
  matchAgentName,
} from "../agents/registry.js";
import { config } from "../config.js";
import { ensureProject } from "../db/projects.js";
import { addTaskEvent, createTask } from "../db/repo.js";
import {
  explicitRoute,
  listenChannels,
  resolveAgentForChannel,
  routeAutoThread,
  setRoute,
} from "../db/routes.js";
import { enqueueTask } from "../queue/index.js";
import { handleAdminCommand } from "./admin-commands.js";
import { storeAttachments } from "./attachments.js";
import { collectMessage, setBurstHandler } from "./inbox.js";
import {
  agentFromLabel,
  humanizeMentions,
  mentionedUserIds,
  portfolioCommand,
  resolveAddressee,
  type Addressee,
} from "./addressing.js";
import { workThreadName } from "./notify.js";
import { agentForUser, reactAs } from "./voices.js";

/**
 * โจทย์แทนเมื่อส่งมาแต่ไฟล์ — **เป็นกลาง** ไม่ใช่คำขอ
 *
 * เดิมเขียนว่า "ช่วยดูไฟล์ที่แนบมาให้หน่อย" ซึ่งอ่านแล้วเป็นการสั่งงาน เอเจ้นท์จึงลงมือทำทั้งที่
 * เจ้าของระบบอาจแค่ส่งมาเก็บเข้าพอร์ต — ให้บอกตรง ๆ ว่าไม่มีข้อความ แล้วสกิลสั่งให้ถามก่อน
 */
const DEFAULT_PROMPT_WITH_FILES = "(ส่งมาแต่ไฟล์ ไม่มีข้อความ)";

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
/** ชื่อที่คนอ่าน log ออก — #ห้อง หรือ #ห้อง › เธรด */
function placeName(message: Message): string {
  const channel = message.channel;
  if (!("name" in channel)) return channel.id;
  if (channel.isThread()) return `#${channel.parent?.name ?? "?"} › ${channel.name}`;
  return `#${channel.name}`;
}

export async function handleDiscordMessage(message: Message): Promise<void> {
  if (!config.discord.enabled) return;
  if (message.author.bot) return;
  if (message.author.id !== config.discord.ownerId) {
    /*
     * จดไว้เมื่อมีคนอื่นพิมพ์ในห้องที่บอทฟัง — เคยมีข้อความหายเงียบแล้วไล่หาสาเหตุไม่ได้
     * เพราะทุกทางที่ทิ้งข้อความไม่ทิ้งร่องรอยไว้เลย (ส่งจากบัญชีอื่นคือทางที่น่าสงสัยที่สุด)
     */
    if (message.inGuild() && (await isListened(message))) {
      console.log(
        `[discord] ไม่รับข้อความจาก ${message.author.tag} (${message.author.id}) ใน ${placeName(message)} — ไม่ใช่บัญชีเจ้าของระบบ`,
      );
    }
    return;
  }
  // DM ไม่รองรับ — ต้องอยู่ในเซิร์ฟเวอร์เท่านั้น (และ startThread ต้องการ guild)
  if (!message.inGuild()) {
    console.log("[discord] ไม่รับข้อความทาง DM — สั่งงานได้เฉพาะในห้องของเซิร์ฟเวอร์");
    return;
  }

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
  if (!(await isListened(message))) {
    console.log(`[discord] ไม่รับข้อความใน ${placeName(message)} — บอทไม่ได้ฟังห้องนี้ (เพิ่มได้ที่ /admin/agents)`);
    return;
  }
  console.log(
    `[discord] รับข้อความใน ${placeName(message)}` +
      (message.attachments.size > 0 ? ` พร้อมไฟล์ ${message.attachments.size}` : ""),
  );
  collectMessage(message);
}

/** ห้อง/เธรดนี้อยู่ในที่ที่บอทฟังไหม — เธรดนับตามห้องแม่ */
async function isListened(message: Message): Promise<boolean> {
  const accepted = await listenChannels();
  const channel = message.channel;
  return channel.isThread()
    ? Boolean(channel.parentId && accepted.has(channel.parentId))
    : accepted.has(channel.id);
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

/**
 * ข้อความที่ถูก reply เป็นของเอเจ้นท์ตัวไหน
 *
 * บัญชีของตัวเอง → จาก user id · webhook → จากชื่อผู้ส่ง · บอทหลัก → จากป้ายชื่อนำหน้า
 * (บอทหลักพูดแทนตัวที่ยังไม่มีบัญชี) ถ้าไม่มีป้ายก็คือโฟ้ดโฟ้ดเอง
 * ข้อความของคน (รวมของตัวเอง) = ไม่ได้เรียกใคร
 */
async function referencedMessage(row: Message): Promise<Message | undefined> {
  // แชร์ต่อ (forward) ก็มี reference เหมือนกัน แต่ไม่ใช่การตอบใคร
  if (!row.reference?.messageId || row.reference.type !== MessageReferenceType.Default) {
    return undefined;
  }
  // ข้อความต้นทางถูกลบไปแล้ว — ถือว่าไม่ได้ตอบใคร ปล่อยไปตามเส้นทางปกติ
  return row.fetchReference().catch(() => undefined);
}

function agentOfMessage(ref: Message): string | undefined {
  if (ref.webhookId) return matchAgentName(ref.author.username)?.id;
  const owner = agentForUser(ref.author.id);
  if (owner === DEFAULT_AGENT_ID) return agentFromLabel(ref.content) ?? owner;
  return owner;
}

async function repliedAgent(row: Message): Promise<string | undefined> {
  const ref = await referencedMessage(row);
  return ref ? agentOfMessage(ref) : undefined;
}

/**
 * ตอบรายงานของน้องมุดสัง — แนบเนื้อรายงานไปเป็นบริบทให้เจ้าของห้อง
 *
 * ไม่งั้นโฟ้ดโฟ้ดเห็นแค่ "ใบนี้ชื่อผิด" โดยไม่รู้ว่าใบไหน ต้องถามกลับ (ซึ่งมีราคา)
 */
async function internalReplyContext(messages: Message[]): Promise<string | undefined> {
  for (const row of messages) {
    const ref = await referencedMessage(row);
    if (!ref) continue;
    const agentId = agentOfMessage(ref);
    const agent = agentId ? getAgent(agentId) : undefined;
    if (!agent?.internalOnly) continue;
    const quoted = ref.content
      .split("\n")
      .map((line) => `> ${line.replace(/^>\s?/, "")}`)
      .join("\n");
    return `[ตอบรายงานของ${agent.name}]\n${quoted}`;
  }
  return undefined;
}

/** ชุดข้อความนี้เรียกใคร — ข้อความแรกที่มีสัญญาณชนะ (ดูกฎที่ discord/addressing.ts) */
async function addresseeOf(messages: Message[]): Promise<Addressee | undefined> {
  for (const row of messages) {
    // ดูเฉพาะเนื้อของตัวเอง ไม่ดูข้อความที่แชร์ต่อมา — @ในนั้นเป็นของคนอื่น ไม่ใช่การเรียก
    const mentionsAgent = mentionedUserIds(row.content).some((id) => agentForUser(id));
    const hit = resolveAddressee(
      {
        content: row.content,
        // มี @เอเจ้นท์อยู่แล้วไม่ต้องไปดึงข้อความที่ถูก reply — ประหยัดคำขอหนึ่งครั้ง
        repliedAgentId: mentionsAgent ? undefined : await repliedAgent(row),
      },
      agentForUser,
      getAgent,
    );
    if (hit) return hit;
  }
  return undefined;
}

/**
 * ป้ายกำกับต้นโจทย์ของ `/ฟ` — สกิลของโฟ้ดโฟ้ดสั่งให้เห็นป้ายนี้แล้วเรียก log_work เท่านั้น
 * อยู่ในเนื้อโจทย์ (ไม่ใช่ช่องแยก) เพราะต้องไปกับประวัติด้วย ตาถัดไปจะได้รู้ว่าตานี้ทำอะไร
 */
export const PORTFOLIO_MARKER = "[/ฟ] เจ้าของระบบสั่งจดลงพอร์ตงาน — จดด้วย log_work เท่านั้น ไม่ต้องตีความเป็นงานให้ทำ";

/** เอเจ้นท์ที่ถือกุญแจจดพอร์ต — หาจากสิทธิ์ ไม่ฝังชื่อ ย้ายกุญแจไปตัวอื่นวันหน้าก็ยังถูก */
function portfolioKeeper(): Addressee | undefined {
  const keeper = listAgents().find((agent) =>
    (agent.allowedTools as readonly string[]).includes("log_work"),
  );
  return keeper ? { kind: "agent", agentId: keeper.id } : undefined;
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

  /*
   * `/ฟ` ข้อความไหนก็ได้ในชุด = สั่งจดลงพอร์ตแน่นอน (ดู portfolioCommand)
   *
   * ลากไฟล์มาวางหลังพิมพ์ `/ฟ` ก็ยังเป็นงานเดียวกัน เพราะรวมทั้งชุดก่อนตัดสิน
   * ตัดคำสั่งออกจากเนื้อ แล้วติดป้ายกำกับไว้ต้นโจทย์ให้โฟ้ดโฟ้ดรู้ว่าห้ามตีความเป็นงานอื่น
   */
  let forcePortfolio = false;
  const texts = messages.map((row) => {
    const parsed = portfolioCommand(messageText(row));
    if (parsed.matched) forcePortfolio = true;
    return humanizeMentions(parsed.rest, agentForUser, (id) => getAgent(id)?.name);
  });

  // ทุกข้อความในชุดต่อกันเป็นโจทย์เดียว ไฟล์จากทุกข้อความรวมเป็นกองเดียว
  const said = texts.filter((text) => text.length > 0).join("\n");
  const attachments = messages.flatMap((row) => [
    ...row.attachments.values(),
    ...forwardedAttachments(row),
  ]);
  if (said.length === 0 && attachments.length === 0) {
    if (forcePortfolio) {
      await first
        .reply("ใช้แบบนี้ครับ: `/ฟ อบรม PLC 3 ต.ค.` แล้วแนบรูปหรือไฟล์มาด้วยก็ได้")
        .catch(() => undefined);
    }
    return;
  }

  const replyContext = forcePortfolio ? undefined : await internalReplyContext(messages);
  const body = replyContext ? `${replyContext}\n${said}` : said;
  const input = forcePortfolio
    ? `${PORTFOLIO_MARKER}\n${said || "(ส่งมาแต่ไฟล์ ไม่มีคำอธิบาย)"}`
    : body;

  /*
   * ใครรับงาน: ตัวที่ถูกเรียก (@ · reply · `@ชื่อ`) → เส้นทางของเธรด → เส้นทางของห้อง
   *
   * การเรียกมีผลกับชุดข้อความนี้ชุดเดียว ไม่เปลี่ยนเจ้าของห้องหรือเธรด — ข้อความถัดไป
   * ที่ไม่ได้เรียกใครก็กลับไปหาเจ้าของที่ตรงนั้นเหมือนเดิม (เหตุผลอยู่ที่ discord/addressing.ts)
   */
  // `/ฟ` ไปหาตัวที่จดพอร์ตได้เสมอ ไม่ว่าจะพิมพ์ในห้องหรือเธรดของใคร — มีแค่โฟ้ดโฟ้ดที่ถือกุญแจนี้
  const addressee = forcePortfolio
    ? portfolioKeeper()
    : await addresseeOf(messages);
  if (addressee?.kind === "refused") {
    const names = listAgents()
      .filter((agent) => !agent.internalOnly)
      .map((agent) => agent.name)
      .join(" · ");
    await first
      .reply(
        `${addressee.agent.name}รับงานทาง LINE เท่านั้นครับ — ใน Discord เรียกได้: ${names}`,
      )
      .catch(() => undefined);
    return;
  }

  const roomOwner = await resolveAgentForChannel(routeChannelId);
  const agentId = addressee?.agentId ?? threadAgentId ?? roomOwner;

  /*
   * ห้องที่ตั้ง "แตกเธรดทุกเรื่อง" (ห้องทำงาน เช่น #office) — เรื่องใหม่ในห้องเปิดเธรดของตัวเอง
   *
   * เคยแตกเธรดทุกข้อความทุกห้อง แล้วเลิกเพราะคุยเล่น/ถามต่อในห้องไม่ได้เลย ตอนนี้เจ้าของระบบ
   * แยกห้องคุยเล่น (#lobby) ไว้ต่างหาก จึงให้ห้องทำงานแตกเธรดได้โดยไม่เสียอะไร —
   * เธรดคือกล่องโปรเจกต์ จำบันทึกไว้จนกว่าจะ `/ปิด` และงานแต่ละเรื่องไม่ปนกันในห้อง
   *
   * `/ฟ` ไม่แตก — จดพอร์ตตอบบรรทัดเดียว เธรดละรายการมีแต่รก
   * เปิดเธรดไม่ได้ (สิทธิ์ไม่พอ) ก็ตอบในห้องตามเดิม งานไม่หาย
   */
  let replyToId: string | null = first.id;
  if (!channel.isThread() && !forcePortfolio && (await routeAutoThread(channel.id))) {
    const name = workThreadName(undefined, said || attachments[0]?.name || "เรื่องใหม่");
    const thread = await first
      .startThread({ name, autoArchiveDuration: ThreadAutoArchiveDuration.OneDay })
      .catch((error: unknown) => {
        console.error("[discord] แตกเธรดอัตโนมัติไม่สำเร็จ ตอบในห้องแทน:", error);
        return undefined;
      });
    if (thread) {
      sourceRef = thread.id;
      // หัวเธรดอยู่ในห้องแม่ คนละช่องกับเธรด — reply ข้ามช่องไม่ได้
      replyToId = null;
      await ensureProject(thread.id, name);
      // เรียก @กุ้บกิ้บ มาตั้งแต่ข้อความแรก = เธรดนี้เป็นของกุ้บกิ้บ พิมพ์ต่อไม่ต้อง @ ซ้ำ
      if (agentId !== roomOwner) await setRoute(thread.id, agentId, name);
    }
  }

  const task = await createTask({
    source: "discord",
    sourceRef,
    // ตอบใต้ข้อความ **แรก** ของชุด — จุดที่ผู้ใช้เริ่มเรื่องนี้ ไม่ใช่ไฟล์ใบสุดท้าย
    sourceMessageId: replyToId,
    agentId,
    input: input.length > 0 ? input : DEFAULT_PROMPT_WITH_FILES,
  });

  console.log(
    `[discord] สร้างงาน ${task.id.slice(0, 8)} ให้ ${agentId}` +
      (sourceRef !== channel.id ? ` ในเธรด ${sourceRef}` : "") +
      (attachments.length > 0 ? ` · ไฟล์ ${attachments.length}` : ""),
  );
  await addTaskEvent(task.id, "queued", "รับงานจาก Discord", {
    channelId: channel.id,
    threadId: sourceRef,
    agentId,
    // ถูกเรียกด้วย @/reply ไหม — วันที่งานไปผิดตัว คำถามแรกคือระบบเห็นว่าเรียกใคร
    addressed: addressee?.agentId ?? null,
    messageCount: messages.length,
  });

  await storeAttachments(task.id, attachments);

  await enqueueTask(task.id);
  // อีโมจิรับงานก็ควรเป็นของเจ้าของห้อง ด้วยเหตุผลเดียวกับจุดสามจุด
  // routeChannelId คือห้องแม่เมื่ออยู่ในเธรด และเป็นห้องตัวเองเมื่ออยู่ในห้อง
  // ซึ่งตรงกับที่ restOfPlace ต้องการพอดีทั้งสองกรณี
  // ถูกเรียกมาเฉพาะ = ตัวนั้นติด ⏳ เอง ไม่ใช่เจ้าของห้อง
  if (!(await reactAs(channel.id, routeChannelId, first.id, "⏳", addressee?.agentId))) {
    await first.react("⏳").catch(() => undefined);
  }
}

setBurstHandler(startTaskFromBurst);
