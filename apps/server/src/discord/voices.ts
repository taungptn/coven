import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { REST, Routes, type Webhook } from "discord.js";

import { DEFAULT_AGENT_ID, getAgent, listAgents } from "../agents/registry.js";
import { config } from "../config.js";
import { explicitRoute, resolveAgentForChannel } from "../db/routes.js";
import { getDiscordClient } from "./bot.js";

/**
 * เอเจ้นท์พูดในนามใคร — สามชั้น ไล่จากดีที่สุดลงมา
 *
 *   ๑. **บัญชีบอทของตัวเอง** (ตั้ง DISCORD_TOKEN_<ID> ไว้) — ชื่อ รูป โปรไฟล์กดดูได้
 *      อยู่ในรายชื่อสมาชิก และ **ตอบแบบ reply ได้** ครบทุกอย่าง
 *   ๒. **webhook** — ได้ชื่อกับรูป แต่กดดูโปรไฟล์ไม่ได้ และ **ตอบ reply ไม่ได้**
 *      จึงใช้เฉพาะห้องที่ถูกมอบให้ตัวนั้น (มีเรื่องเดียว reply ไม่ได้ให้อะไรเพิ่ม)
 *   ๓. **บัญชีบอทหลัก + ป้ายชื่อ** — ใช้ได้ทุกที่ ไม่ต้องตั้งอะไรเพิ่ม
 *
 * **ชั้นที่ ๑ ไม่ได้กินแรมอย่างที่เอกสารออกแบบเคยประเมินไว้ (๖๐–๘๐ MB ต่อตัว)**
 * เพราะบอทที่ **ส่งอย่างเดียว** ไม่ต้องต่อ gateway เลย ใช้แค่ REST ซึ่งเป็น HTTP client
 * ธรรมดา ตัวที่รับข้อความยังเป็นบอทหลักตัวเดียวเหมือนเดิม — ถ้าให้ทุกตัวรับด้วย
 * ข้อความหนึ่งข้อความจะกลายเป็นงานหลายใบ
 */

const avatarDir = join(dirname(fileURLToPath(import.meta.url)), "../admin/avatars");

/**
 * ชื่อ env ของโทเคนประจำตัว — gubgib → DISCORD_TOKEN_GUBGIB
 *
 * อ่านจาก process.env ตรง ๆ ไม่ผ่าน schema ใน config.ts เพราะจำนวนเอเจ้นท์เปลี่ยนได้
 * เพิ่มตัวใหม่แล้วต้องแก้ schema ด้วยคือความจำเป็นที่ไม่ควรมี
 */
function tokenEnvName(agentId: string): string {
  return `DISCORD_TOKEN_${agentId.toUpperCase().replace(/-/g, "_")}`;
}

const restCache = new Map<string, REST>();

/**
 * user id ของบัญชีบอท → เอเจ้นท์เจ้าของบัญชี
 *
 * ต้องรู้ว่า `<@123>` ในข้อความคือใคร และ reply ที่ข้อความของบัญชีไหนหมายถึงเรียกใคร
 * (ดู discord/addressing.ts) — จดตอนบูตจากคำขอ `GET /users/@me` ที่ทำอยู่แล้ว ไม่มีคำขอเพิ่ม
 */
const botUsers = new Map<string, string>();

export function rememberBotUser(userId: string, agentId: string): void {
  botUsers.set(userId, agentId);
}

export function agentForUser(userId: string): string | undefined {
  return botUsers.get(userId);
}

/** ทางกลับ — user id ของบัญชีเอเจ้นท์ตัวนี้ (ยังไม่มีบัญชีหรือยังบูตไม่เสร็จ = undefined) */
export function botUserOf(agentId: string): string | undefined {
  for (const [userId, owner] of botUsers) if (owner === agentId) return userId;
  return undefined;
}

/**
 * บัญชีบอทของเอเจ้นท์ตัวนี้
 *
 * ตัวตั้งต้น (โฟ้ดโฟ้ด) **เป็นเจ้าของบัญชีบอทหลักอยู่แล้ว** จึงไม่ต้องตั้งโทเคนแยก —
 * และเมื่อถือว่ามันมีบัญชีของตัวเอง ข้อความของมันก็ไม่ต้องติดป้ายชื่อซ้ำอีก
 * (ชื่อบัญชีคือชื่อมันอยู่แล้ว การเขียน "**โฟ้ดโฟ้ด**" นำหน้าจึงเป็นการพูดชื่อตัวเองสองรอบ)
 */
export function agentBot(agentId: string): REST | undefined {
  const cached = restCache.get(agentId);
  if (cached) return cached;

  const token =
    process.env[tokenEnvName(agentId)]?.trim() ??
    (agentId === DEFAULT_AGENT_ID ? config.discord.token : undefined);
  if (!token) return undefined;

  const rest = new REST({ version: "10" }).setToken(token);
  restCache.set(agentId, rest);
  return rest;
}

export interface SendFile {
  name: string;
  /** ที่อยู่ไฟล์บนดิสก์ หรือเนื้อไฟล์ตรง ๆ (ใช้กับข้อความที่ยาวเกินลิมิต) */
  path?: string;
  data?: Buffer;
}

async function bytesOf(file: SendFile): Promise<Buffer> {
  return file.data ?? (await readFile(file.path ?? ""));
}

/**
 * ส่งด้วยบัญชีของเอเจ้นท์เอง — คืน id ของข้อความ หรือ undefined ถ้าไม่มีบัญชีหรือส่งไม่สำเร็จ
 *
 * ล้มเหลวแล้วต้องให้ผู้เรียกถอยไปทางอื่นเสมอ ห้ามให้ผลงานหายเพราะบอทตัวที่สอง
 * ยังไม่ถูกเชิญเข้าเซิร์ฟเวอร์ หรือโทเคนหมดอายุ
 *
 * คืน id (ไม่ใช่แค่สำเร็จ/ไม่สำเร็จ) เพราะบรีฟที่ส่งต่องานต้องเป็นจุดที่คำตอบของ
 * ผู้เชี่ยวชาญมาเกาะ — ต้องรู้ว่าข้อความนั้นคือข้อความไหน
 */
export async function sendAsAgentBot(
  agentId: string,
  channelId: string,
  content: string,
  files: SendFile[],
  replyToId?: string | null,
): Promise<string | undefined> {
  const rest = agentBot(agentId);
  if (!rest) return undefined;

  try {
    const sent = (await rest.post(Routes.channelMessages(channelId), {
      body: {
        content,
        ...(replyToId
          ? {
              message_reference: {
                message_id: replyToId,
                fail_if_not_exists: false,
              },
            }
          : {}),
      },
      files: await Promise.all(
        files.map(async (file) => ({ name: file.name, data: await bytesOf(file) })),
      ),
    })) as { id: string };
    return sent.id;
  } catch (error) {
    console.error(`[discord] ส่งด้วยบัญชีของ ${agentId} ไม่สำเร็จ:`, error);
    return undefined;
  }
}

/**
 * ตั้งชื่อกับรูปให้บอทประจำตัวตอนบูต — เจ้าของระบบแค่วางโทเคน ที่เหลือระบบทำเอง
 *
 * แก้เฉพาะตอนที่ต่างจริง ๆ เพราะการเปลี่ยนชื่อบอทมีเพดานสองครั้งต่อชั่วโมง
 * ล้มเหลวก็ไม่เป็นไร บอทยังส่งข้อความได้ แค่หน้าตาไม่ตรง — เขียน log ไว้ให้รู้
 */
export async function setupAgentBots(): Promise<void> {
  for (const agent of listAgents()) {
    const rest = agentBot(agent.id);
    if (!rest) continue;

    try {
      const me = (await rest.get(Routes.user())) as {
        id: string;
        username: string;
        avatar: string | null;
      };
      rememberBotUser(me.id, agent.id);
      const patch: Record<string, unknown> = {};
      if (me.username !== agent.name) patch.username = agent.name;
      if (!me.avatar) {
        const png = await readFile(join(avatarDir, `${agent.id}.png`)).catch(
          () => undefined,
        );
        if (png) patch.avatar = `data:image/png;base64,${png.toString("base64")}`;
      }

      if (Object.keys(patch).length > 0) {
        await rest.patch(Routes.user(), { body: patch });
        console.log(`[discord] ตั้งหน้าตาบอทของ ${agent.name} แล้ว`);
      }

      /*
       * เช็คด้วยว่าถูกเชิญเข้าเซิร์ฟเวอร์หรือยัง
       *
       * ตั้งชื่อกับรูปสำเร็จไม่ได้แปลว่าใช้งานได้ — โทเคนที่ยังไม่ได้เชิญเข้าเซิร์ฟเวอร์
       * ก็ทำสองอย่างนั้นได้ แล้วไปล้มตอนส่งข้อความจริง ซึ่งระบบจะถอยไปใช้บอทหลัก
       * เงียบ ๆ ทำให้คนตั้งค่านึกว่าตัวเองทำผิดที่อื่น (เสียเวลาไปแล้วหนึ่งรอบ
       * กับความเงียบแบบเดียวกันตอนสิทธิ์ webhook ไม่พอ)
       */
      // ตัวตั้งต้นคือบอทที่กำลังรันอยู่ ไม่ต้องเช็คว่าถูกเชิญไหม
      if (agent.id === DEFAULT_AGENT_ID) continue;

      const guilds = (await rest.get(Routes.userGuilds())) as unknown[];
      console.log(
        guilds.length > 0
          ? `[discord] บอทของ ${agent.name} พร้อมใช้งาน (อยู่ใน ${guilds.length} เซิร์ฟเวอร์)`
          : `[discord] ⚠ บอทของ ${agent.name} ยังไม่ได้ถูกเชิญเข้าเซิร์ฟเวอร์ไหนเลย —` +
            " เชิญด้วย OAuth2 URL Generator (scope: bot) ก่อน ไม่งั้นจะยังตอบด้วยบอทหลัก",
      );
    } catch (error) {
      console.error(`[discord] ตั้งหน้าตาบอทของ ${agent.name} ไม่สำเร็จ:`, error);
    }
  }
}

/**
 * ใครควรเป็นคนแสดงตัวที่ตรงนี้ — ใช้กับจุดสามจุดและอีโมจิรับงาน
 *
 * สองอย่างนั้นเกิด **ก่อน** โมเดลทำงาน จึงส่งผ่าน sendResult ไม่ได้ แต่คนเห็นก่อนเพื่อน
 * ปล่อยให้เป็นบอทหลักคือให้โฟ้ดโฟ้ดโผล่ในห้องของกุ้บกิ้บทุกครั้งที่พิมพ์
 */
async function restOfPlace(
  channelId: string,
  parentId: string | null,
): Promise<REST | undefined> {
  const agentId =
    (await explicitRoute(channelId)) ??
    (await resolveAgentForChannel(parentId ?? channelId));
  return agentBot(agentId);
}

/** จุดสามจุด "กำลังพิมพ์…" ในนามเจ้าของห้อง — หรือในนามตัวที่ถูก @ ถ้าระบุมา */
export async function typingAs(
  channelId: string,
  parentId: string | null,
  agentId?: string,
): Promise<boolean> {
  try {
    const rest = agentId ? agentBot(agentId) : await restOfPlace(channelId, parentId);
    if (!rest) return false;
    await rest.post(Routes.channelTyping(channelId));
    return true;
  } catch {
    // จุดสามจุดหายไปไม่ใช่เรื่องใหญ่ ไม่ต้องรกด้วย log
    return false;
  }
}

/**
 * ติดอีโมจิรับงานในนามเจ้าของห้อง — หรือในนามตัวที่ถูกเรียก ถ้าระบุ agentId มา
 *
 * @กุ้บกิ้บ ในห้องของโฟ้ดโฟ้ดแล้วโฟ้ดโฟ้ดเป็นคนติด ⏳ คือบอกผิดว่าใครรับงาน
 */
export async function reactAs(
  channelId: string,
  parentId: string | null,
  messageId: string,
  emoji: string,
  agentId?: string,
): Promise<boolean> {
  try {
    const rest = agentId
      ? agentBot(agentId)
      : await restOfPlace(channelId, parentId);
    if (!rest) return false;
    await rest.put(
      Routes.channelMessageOwnReaction(channelId, messageId, encodeURIComponent(emoji)),
    );
    return true;
  } catch {
    return false;
  }
}

/* ── ชั้นที่ ๒: webhook ─────────────────────────────────────── */

/** webhook ที่สร้างไว้แล้ว — คีย์คือ "ห้องแม่:เอเจ้นท์" */
const cache = new Map<string, Webhook>();

export function clearWebhookCache(): void {
  cache.clear();
  restCache.clear();
  botUsers.clear();
}

export interface AgentVoice {
  webhook: Webhook;
  username: string;
  /** ส่งเข้าเธรดไหน — webhook ผูกกับห้องแม่เสมอ ไม่ได้ผูกกับเธรด */
  threadId?: string;
}

/**
 * เอเจ้นท์ตัวนี้ "เป็นเจ้าของ" ที่ตรงนี้ไหม
 *
 * ตรรกะเดียวกับ discord/handlers.ts ตอนเลือกว่าใครรับงาน — ถ้าสองที่นี้ไม่ตรงกัน
 * จะเกิดกรณีที่ตัวหนึ่งรับงานแต่อีกตัวสวมหน้ากากตอบ ซึ่งอ่านแล้วงงกว่าไม่มีหน้ากากเลย
 */
async function ownsPlace(
  channelId: string,
  parentId: string | null,
  agentId: string,
): Promise<boolean> {
  const own = await explicitRoute(channelId);
  if (own) return own === agentId;
  return (await resolveAgentForChannel(parentId ?? channelId)) === agentId;
}

/**
 * หา (หรือสร้าง) webhook สำหรับให้เอเจ้นท์พูดในที่นี้
 *
 * คืน undefined เมื่อไม่ควรใช้หน้ากาก หรือใช้ไม่ได้ — ผู้เรียกต้องถอยไปส่งแบบปกติ
 * เสมอ ห้ามให้ข้อความหาย เพราะสิทธิ์ ManageWebhooks ที่ขาดไปไม่ควรทำให้ผลงานตกหล่น
 */
export async function agentVoice(
  sourceRef: string,
  agentId: string,
  options: { anyPlace?: boolean } = {},
): Promise<AgentVoice | undefined> {
  const agent = getAgent(agentId);
  const client = getDiscordClient();
  if (!agent || !client) return undefined;

  try {
    const channel = await client.channels.fetch(sourceRef);
    if (!channel || !("guild" in channel)) return undefined;

    const isThread = channel.isThread();
    const parent = isThread ? channel.parent : channel;
    if (!parent || !("fetchWebhooks" in parent)) return undefined;

    if (
      !options.anyPlace &&
      !(await ownsPlace(sourceRef, isThread ? channel.parentId : null, agentId))
    ) {
      return undefined;
    }

    const key = `${parent.id}:${agentId}`;
    const cached = cache.get(key);
    if (cached) {
      return {
        webhook: cached,
        username: agent.name,
        ...(isThread ? { threadId: channel.id } : {}),
      };
    }

    // ของเดิมที่บอทตัวนี้เคยสร้างไว้ — ห้องหนึ่งมี webhook ได้ ๑๕ อัน อย่าสร้างซ้ำทุกครั้ง
    const existing = (await parent.fetchWebhooks()).find(
      (hook) => hook.owner?.id === client.user?.id && hook.name === agent.name,
    );

    const webhook =
      existing ??
      (await parent.createWebhook({
        name: agent.name,
        avatar: await readFile(join(avatarDir, `${agentId}.png`)).catch(
          () => undefined,
        ),
        reason: `ให้ ${agent.name} พูดในนามตัวเองในห้องที่ถูกมอบให้`,
      }));

    cache.set(key, webhook);
    return {
      webhook,
      username: agent.name,
      ...(isThread ? { threadId: channel.id } : {}),
    };
  } catch (error) {
    // สิทธิ์ไม่พอ · ห้องหาย · Discord ล่ม — ทั้งหมดแปลว่า "ส่งแบบปกติไปเถอะ"
    console.error(`[discord] เตรียมหน้ากากของ ${agentId} ไม่สำเร็จ:`, error);
    return undefined;
  }
}
