import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  ThreadAutoArchiveDuration,
  type SendableChannels,
} from "discord.js";

import { DEFAULT_AGENT_ID } from "../agents/registry.js";
import { config } from "../config.js";
import { handleDiscordMessage } from "./handlers.js";
import { closeProject, getProject } from "../db/projects.js";
import { resetRoute } from "../db/routes.js";
import { clearBursts, extendForTyping } from "./inbox.js";
import {
  clearWebhookCache,
  rememberBotUser,
  setupAgentBots,
} from "./voices.js";

let client: Client | undefined;

export function getDiscordClient(): Client | undefined {
  return client?.isReady() ? client : undefined;
}

export async function startDiscordBot(): Promise<void> {
  if (!config.discord.enabled || !config.discord.token) {
    console.log(
      "[discord] ข้ามการเริ่ม bot (ยังไม่ได้ตั้ง DISCORD_BOT_TOKEN / DISCORD_OWNER_ID)",
    );
    return;
  }

  const instance = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      // ต้องรู้ว่ายังพิมพ์อยู่ไหม เพื่อรอให้พิมพ์จบก่อนเริ่มงาน (ดู discord/inbox.ts)
      GatewayIntentBits.GuildMessageTyping,
    ],
    partials: [Partials.Channel, Partials.Message],
  });

  instance.once(Events.ClientReady, (ready) => {
    console.log(`[discord] ล็อกอินเป็น ${ready.user.tag}`);
    // บัญชีหลักคือโฟ้ดโฟ้ด — @บอทหลักหรือ reply ข้อความของมันจึงแปลว่าเรียกโฟ้ดโฟ้ด
    rememberBotUser(ready.user.id, DEFAULT_AGENT_ID);
  });

  instance.on(Events.MessageCreate, (message) => {
    void handleDiscordMessage(message).catch((error: unknown) => {
      console.error("[discord] จัดการข้อความล้มเหลว:", error);
    });
  });

  /**
   * ยังพิมพ์อยู่ = ยังสั่งไม่จบ ต่อเวลารอให้
   *
   * ไม่มีอันนี้ ระบบจะเริ่มงานตอนที่คนหยุดพิมพ์ไปคิดสองสามวินาที
   * ซึ่งเป็นจังหวะที่เจอบ่อยที่สุดตอนกำลังพิมพ์ประโยคยาว ๆ
   */
  instance.on(Events.TypingStart, (typing) => {
    extendForTyping(typing.channel.id, typing.user.id);
  });

  /**
   * ลบเธรดทิ้ง = ปิดกล่องให้เอง
   *
   * กล่องผูกกับ id ของเธรด เธรดหายไปแล้วจะไม่มีที่ให้พิมพ์ `/ปิด` หรือ `/เปิด` อีกเลย
   * ถ้าไม่ปิดให้ตรงนี้ มันจะค้างเป็น "เปิดอยู่" ตลอดไปโดยไม่มีใครแตะได้
   *
   * ปิดเฉย ๆ ไม่ลบบันทึก — ของในกล่องอาจมีอะไรที่ยังอยากอ่านย้อน ดูได้ที่ /admin/projects
   * และไม่สั่งทบทวนความรู้แบบตอนพิมพ์ `/ปิด` เพราะไม่มีที่ให้รายงานผลแล้ว
   */
  instance.on(Events.ThreadDelete, (thread) => {
    void (async () => {
      if (!(await getProject(thread.id))) return;
      await closeProject(thread.id);
      // เส้นทางของเธรดที่ถูกลบก็ไม่มีความหมายอีกต่อไป เก็บไว้รกตารางเปล่า ๆ
      await resetRoute(thread.id);
      console.log(`[discord] เธรด ${thread.id} ถูกลบ — ปิดกล่องให้แล้ว`);
    })().catch((error: unknown) => {
      console.error("[discord] ปิดกล่องตอนเธรดถูกลบไม่สำเร็จ:", error);
    });
  });

  instance.on(Events.Error, (error) => {
    console.error("[discord] client error:", error);
  });

  await instance.login(config.discord.token);
  client = instance;

  /*
   * บอทประจำตัวของเอเจ้นท์ (ถ้ามีโทเคน) — ตั้งชื่อกับรูปให้เสร็จตอนบูต
   *
   * ไม่ await เพราะเป็นการตกแต่ง ไม่ควรหน่วงการเปิดระบบ และล้มเหลวก็ยังส่งข้อความได้
   */
  void setupAgentBots();
}

export async function stopDiscordBot(): Promise<void> {
  clearBursts();
  // webhook ที่แคชไว้ผูกกับ client ตัวเก่า ใช้ต่อกับ client ตัวใหม่ไม่ได้
  clearWebhookCache();
  if (!client) return;
  await client.destroy();
  client = undefined;
}

export interface DiscordChannelOption {
  id: string;
  name: string;
  /** ห้องอยู่ใต้หมวดไหน — ช่วยให้เลือกถูกเมื่อชื่อห้องซ้ำกัน */
  category: string | null;
}

/**
 * ห้องข้อความทั้งหมดที่บอทเห็น — ให้หน้า dashboard เอาไปทำเป็นตัวเลือก
 *
 * มีไว้เพื่อไม่ให้ต้องคัดลอก id ห้องจาก Discord มากรอกเอง ซึ่งเป็นขั้นตอนที่
 * ต้องเปิดโหมดนักพัฒนาก่อนถึงจะทำได้ และพิมพ์ผิดทีก็เงียบไปเลยไม่มีอะไรฟ้อง
 * (ห้องที่ตั้งค่าไว้แล้วถูกลบทิ้งก็เข้าข่ายเดียวกัน — id ยังอยู่แต่ไม่มีห้องแล้ว)
 */
export function listDiscordChannels(): DiscordChannelOption[] {
  const ready = getDiscordClient();
  if (!ready) return [];

  const out: DiscordChannelOption[] = [];
  for (const guild of ready.guilds.cache.values()) {
    for (const channel of guild.channels.cache.values()) {
      if (!channel.isTextBased() || channel.isThread()) continue;
      out.push({
        id: channel.id,
        name: channel.name,
        category: "parent" in channel ? (channel.parent?.name ?? null) : null,
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "th"));
}

/** ดึงห้องที่ส่งข้อความได้ตาม id — คืน undefined ถ้าไม่มีหรือส่งไม่ได้ */
export async function fetchSendableChannel(
  channelId: string | undefined,
): Promise<SendableChannels | undefined> {
  if (!channelId) return undefined;

  const active = getDiscordClient();
  if (!active) return undefined;

  try {
    const channel = await active.channels.fetch(channelId);
    if (channel?.isSendable()) {
      return channel;
    }
  } catch (error) {
    console.error(`[discord] เปิดห้อง ${channelId} ไม่ได้:`, error);
  }
  return undefined;
}

/**
 * เปิดเธรดจากข้อความในห้อง — คืน id ของเธรด
 *
 * คืน undefined เมื่อข้อความอยู่ในเธรดอยู่แล้ว (เธรดซ้อนเธรดไม่ได้ และก็ไม่ต้อง)
 * หรือเปิดไม่ได้ เช่นบอทไม่มีสิทธิ์ Create Public Threads — ผู้เรียกต้องทำงานต่อ
 * ในที่เดิมได้เสมอ ห้ามให้งานหายเพราะเปิดเธรดไม่สำเร็จ
 */
export async function startThreadFromMessage(
  channelId: string,
  messageId: string,
  name: string,
): Promise<string | undefined> {
  const active = getDiscordClient();
  if (!active) return undefined;

  try {
    const channel = await active.channels.fetch(channelId);
    if (!channel?.isTextBased() || channel.isThread() || channel.isDMBased()) {
      return undefined;
    }
    const message = await channel.messages.fetch(messageId);
    const thread = await message.startThread({
      name,
      // เท่ากับเธรดที่ `/มอบ` เปิด — งานชิ้นเดียวกัน อายุเท่ากัน
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
    });
    return thread.id;
  } catch (error) {
    console.error(`[discord] เปิดเธรดจากข้อความ ${messageId} ไม่ได้:`, error);
    return undefined;
  }
}
