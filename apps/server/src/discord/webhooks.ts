import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Webhook } from "discord.js";

import { getAgent } from "../agents/registry.js";
import { explicitRoute, resolveAgentForChannel } from "../db/routes.js";
import { getDiscordClient } from "./bot.js";

/**
 * ให้เอเจ้นท์พูดในนามตัวเอง (ชื่อ + รูป) เฉพาะในห้องที่ถูกมอบให้มันแล้ว
 *
 * **ทำไมไม่ทำทุกที่:** webhook ของ Discord **ตอบแบบ reply ไม่ได้** (`message_reference`
 * ใช้กับ webhook ไม่ได้) — ในห้องที่มีหลายเรื่องค้างพร้อมกัน reply คือสิ่งเดียว
 * ที่ผูกคำตอบเข้ากับคำถาม เสียไปแล้วตามเรื่องไม่ได้เลย
 *
 * แต่ในห้องหรือเธรดที่ `/มอบ` ให้ตัวนั้นไปแล้ว มีเรื่องเดียวและมีคนตอบคนเดียว
 * reply จึงไม่ได้ให้อะไรเพิ่ม — ตรงนั้นแลกเป็นชื่อกับรูปได้เต็ม ๆ โดยไม่เสียอะไร
 *
 * **ข้อจำกัดที่ยังจริงเหมือนเดิม:** นี่คือหน้ากาก ไม่ใช่การแยกตัวตน ข้างในยังเป็น
 * บอทบัญชีเดียวที่ถือกุญแจคนละดอกกับสมุดบันทึกคนละเล่ม (ดู docs/ระบบเอเจ้นท์.md ข้อ ๒)
 */

const avatarDir = join(dirname(fileURLToPath(import.meta.url)), "../admin/avatars");

/** webhook ที่สร้างไว้แล้ว — คีย์คือ "ห้องแม่:เอเจ้นท์" */
const cache = new Map<string, Webhook>();

export function clearWebhookCache(): void {
  cache.clear();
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
 * เธรดที่ตั้งเส้นทางเองชนะเสมอ · ไม่ได้ตั้งก็ถือตามห้องแม่
 * (ตรรกะเดียวกับ discord/handlers.ts ตอนเลือกว่าใครรับงาน — ถ้าสองที่นี้ไม่ตรงกัน
 * จะเกิดกรณีที่ตัวหนึ่งรับงานแต่อีกตัวสวมหน้ากากตอบ ซึ่งอ่านแล้วงงกว่าไม่มีหน้ากากเลย)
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

    if (!(await ownsPlace(sourceRef, isThread ? channel.parentId : null, agentId))) {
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
