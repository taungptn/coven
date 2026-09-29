import type { Message } from "discord.js";

import { mentionedUserIds } from "./addressing.js";
import { agentForUser, typingAs } from "./voices.js";

/**
 * รวมข้อความที่พิมพ์ติด ๆ กันให้เป็นงานเดียว
 *
 * **ปัญหาที่แก้:** เดิมหนึ่งข้อความ Discord = หนึ่งงานทันที แต่คนสั่งงานจริงพิมพ์
 * เป็นชุด — "ออกคำสั่งไปราชการ" แล้วค่อยลากไฟล์หนังสือเชิญมาวาง แล้วค่อยพิมพ์
 * "ครูศุภิสิทธิ์" ตามมา ผลคืองานเริ่มตั้งแต่ข้อความแรกซึ่งยังไม่มีไฟล์และไม่มีชื่อคน
 * โฟ้ดโฟ้ดส่งต่อไปเลย แล้วกุ้บกิ้บออกไฟล์จากข้อมูลครึ่งเดียว
 *
 * **ทำไมต้องแก้ที่นี่ ไม่ใช่ที่สกิล:** เอเจ้นท์ไม่มีทางรู้ว่ายังมีของตามมาอีก
 * และเงินถูกจ่ายไปแล้วตั้งแต่วินาทีที่สร้างงาน — การให้กุ้บกิ้บ "ถามกลับก่อนออกไฟล์"
 * ไม่ได้ประหยัดอะไรเลย เพราะเทิร์นที่แพงคือเทิร์นที่รันไปแล้ว ไม่ใช่ตัวไฟล์
 * ทางเดียวที่ประหยัดจริงคือ **อย่าเพิ่งสร้างงาน** จนกว่าคนจะพิมพ์จบ
 *
 * รอเงียบ QUIET_MS แล้วค่อยเริ่ม · มีข้อความใหม่หรือกำลังพิมพ์อยู่ให้ต่อเวลา ·
 * แต่ไม่เกิน MAX_WAIT_MS เพื่อไม่ให้คนที่พิมพ์ยาว ๆ รอไม่จบ
 */

/**
 * เงียบเท่านี้ถือว่าพิมพ์จบ — สั้นพอที่ถามสั้น ๆ ยังรู้สึกทันใจ
 *
 * อ่านค่าทุกครั้งที่ใช้ ไม่ใช่ตอนโหลดโมดูล — ปรับได้จาก .env โดยไม่ต้อง rebuild
 * และเทสต์ตั้งค่าสั้น ๆ ได้โดยไม่ต้องกังวลลำดับการ import
 */
function quietMs(): number {
  return Number(process.env.DISCORD_BURST_MS ?? 4000);
}

/**
 * มีไฟล์แนบมาให้รอนานขึ้น
 *
 * คนแนบไฟล์มักแนบหลายใบติดกัน หรือแนบก่อนแล้วค่อยพิมพ์อธิบาย
 * และไฟล์คือของที่ขาดแล้วเจ็บที่สุด (กุ้บกิ้บร่างจากข้อมูลที่ไม่มีไฟล์)
 */
function quietWithFilesMs(): number {
  return quietMs() * 3;
}

/** เพดานรวม — พิมพ์ต่อเนื่องแค่ไหนก็ต้องได้เริ่มงานภายในเวลานี้ */
const MAX_WAIT_MS = 60_000;

interface Burst {
  messages: Message[];
  /** ตัวจับเวลาปัจจุบัน ยกเลิกแล้วตั้งใหม่ทุกครั้งที่มีความเคลื่อนไหว */
  timer: NodeJS.Timeout;
  /** เวลาที่ข้อความแรกของชุดนี้มาถึง ใช้คุมเพดาน */
  startedAt: number;
}

const bursts = new Map<string, Burst>();

/** หนึ่งชุด = คนหนึ่งคนในที่หนึ่งที่ (เธรดกับห้องแม่นับแยกกัน) */
function keyOf(channelId: string, userId: string): string {
  return `${channelId}:${userId}`;
}

export type BurstHandler = (messages: Message[]) => Promise<void>;

let onBurst: BurstHandler | undefined;

export function setBurstHandler(handler: BurstHandler): void {
  onBurst = handler;
}

function schedule(key: string, waitMs: number): void {
  const burst = bursts.get(key);
  if (!burst) return;

  clearTimeout(burst.timer);
  const remaining = MAX_WAIT_MS - (Date.now() - burst.startedAt);
  burst.timer = setTimeout(() => {
    bursts.delete(key);
    const handler = onBurst;
    if (!handler) return;
    void handler(burst.messages).catch((error: unknown) => {
      console.error("[discord] จัดการชุดข้อความล้มเหลว:", error);
    });
  }, Math.max(0, Math.min(waitMs, remaining)));
}

/** รับข้อความเข้าชุด — งานจะเริ่มเมื่อเงียบพอ ไม่ใช่ทันทีที่ข้อความมาถึง */
export function collectMessage(message: Message): void {
  const key = keyOf(message.channel.id, message.author.id);
  // ไฟล์ที่แชร์ต่อมาอยู่ใน snapshot ไม่ได้อยู่ที่ตัวข้อความ — นับด้วย ไม่งั้นรอสั้นเกิน
  const files =
    message.attachments.size +
    [...(message.messageSnapshots?.values() ?? [])].reduce(
      (sum, snapshot) => sum + (snapshot.attachments?.size ?? 0),
      0,
    );
  const wait = files > 0 ? quietWithFilesMs() : quietMs();

  const existing = bursts.get(key);
  if (existing) {
    existing.messages.push(message);
  } else {
    bursts.set(key, {
      messages: [message],
      timer: setTimeout(() => undefined, 0),
      startedAt: Date.now(),
    });
  }

  /**
   * จุดสามจุดระหว่างรอ — บอกว่า "ได้ยินแล้ว กำลังรอให้พิมพ์จบ"
   *
   * ไม่มีอันนี้ ช่วงรอจะดูเหมือนบอทเงียบหาย ซึ่งแย่กว่าตอบช้า
   *
   * ต้องเป็นชื่อ **เจ้าของห้อง** ไม่ใช่บอทหลัก — ไม่งั้นพิมพ์ในห้องกุ้บกิ้บแล้วขึ้นว่า
   * "โฟ้ดโฟ้ดกำลังพิมพ์" ทุกครั้ง ซึ่งขัดกับที่แยกห้องกันไว้ตั้งแต่ต้น
   */
  const channel = message.channel;
  const parentId = channel.isThread() ? channel.parentId : null;
  // @ใครมา ตัวนั้นพิมพ์ — ดูได้จากเนื้อข้อความทันที ไม่ต้องรอดึงข้อความที่ถูก reply
  const called = mentionedUserIds(message.content)
    .map((id) => agentForUser(id))
    .find((id): id is string => Boolean(id));
  void typingAs(channel.id, parentId, called).then((sent) => {
    if (!sent && "sendTyping" in channel) {
      void channel.sendTyping().catch(() => undefined);
    }
  });

  schedule(key, wait);
}

/** ยังพิมพ์อยู่ = ยังไม่จบ ต่อเวลาให้ */
export function extendForTyping(channelId: string, userId: string): void {
  const key = keyOf(channelId, userId);
  if (!bursts.get(key)) return;
  schedule(key, quietMs());
}

/** ปิดระบบ: ทิ้งตัวจับเวลาที่ค้าง ไม่ให้ process ค้างเพราะ timer */
export function clearBursts(): void {
  for (const burst of bursts.values()) clearTimeout(burst.timer);
  bursts.clear();
}
