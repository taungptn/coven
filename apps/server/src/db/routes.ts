import { and, eq, ne } from "drizzle-orm";

import { DEFAULT_AGENT_ID, getAgent } from "../agents/registry.js";
import { config } from "../config.js";
import { db } from "./client.js";
import { agentRoutes } from "./schema.js";

/**
 * ห้อง → เอเจ้นท์ที่รับงานจากห้องนั้น
 *
 * ทำแบบเดียวกับ "ข้อความตอบกลับ": ค่าเริ่มต้นอยู่ในโค้ด ตารางเก็บเฉพาะที่แก้แล้ว
 * "คืนค่าเดิม" = ลบแถวทิ้ง
 *
 * ทำตอนที่ยังมีสามตัว เพราะตอนนี้เป็นการเพิ่มตารางเปล่ากับฟังก์ชันเดียว
 * ตอนมีสิบตัวคือการรื้อทางเข้าทุกทางที่ฝัง DEFAULT_AGENT_ID ไว้แล้ว
 */

export interface RouteDefault {
  channelId: string;
  label: string;
  agentId: string;
}

/**
 * เส้นทางตั้งต้นตามห้องที่ตั้งไว้ใน .env
 *
 * ทุกห้องเข้าโฟ้ดโฟ้ดเหมือนเดิม — ไฟล์นี้ยังไม่เปลี่ยนพฤติกรรมของระบบ
 * มันแค่ทำให้ "ห้องนี้ใครรับ" กลายเป็นค่าที่แก้ได้ แทนที่จะเป็นค่าคงที่ในโค้ด
 */
export function routeDefaults(): RouteDefault[] {
  const rooms: Array<[string | undefined, string]> = [
    [config.discord.channels.fodfod, "ห้องสั่งงานหลัก"],
    [config.discord.channels.webMonitor, "ห้องเฝ้าดูหนังสือ MyOffice"],
  ];
  return rooms
    .filter((entry): entry is [string, string] => Boolean(entry[0]))
    .map(([channelId, label]) => ({
      channelId,
      label,
      agentId: DEFAULT_AGENT_ID,
    }));
}

/**
 * ห้องใช้ทำอะไร — ห้องคุย หรือห้องแจ้งหนังสือใหม่จาก MyOffice
 *
 * ห้องแจ้งหนังสือเลือกจากหน้าเว็บได้ ไม่ต้องแก้ DISCORD_CHANNEL_WEB_MONITOR ใน .env
 * (เจ้าของระบบลบห้องใน Discord ทิ้งมาแล้วสองรอบ และการแก้ .env บน VPS มีกับดัก inode)
 */
export type RouteKind = "chat" | "notices" | "line";

/** ชนิดห้องที่มีได้ห้องเดียว — ห้องคุยมีกี่ห้องก็ได้ */
const SINGLE_KINDS: readonly RouteKind[] = ["notices", "line"];

function toKind(value: string): RouteKind {
  return value === "notices" || value === "line" ? value : "chat";
}

interface CachedRoute {
  agentId: string;
  kind: RouteKind;
  autoThread: boolean;
}

let cache: Map<string, CachedRoute> | undefined;

async function load(): Promise<Map<string, CachedRoute>> {
  if (cache) return cache;
  const rows = await db
    .select({
      channelId: agentRoutes.channelId,
      agentId: agentRoutes.agentId,
      kind: agentRoutes.kind,
      autoThread: agentRoutes.autoThread,
    })
    .from(agentRoutes);
  cache = new Map(
    rows.map((row) => [
      row.channelId,
      { agentId: row.agentId, kind: toKind(row.kind), autoThread: row.autoThread },
    ]),
  );
  return cache;
}

export function clearRouteCache(): void {
  cache = undefined;
}

/**
 * มีแถวเส้นทางของ id นี้อยู่จริงไหม — **ไม่ถอยไปค่าตั้งต้น**
 *
 * ต่างจาก `resolveAgentForChannel` ที่คืนค่าตั้งต้นเสมอเมื่อไม่เจอ ซึ่งใช้กับเธรดไม่ได้
 * เพราะเธรดที่ไม่ได้ตั้งเส้นทางต้องถอยไปใช้ของ **ห้องแม่** ไม่ใช่ของ DEFAULT_AGENT_ID
 * (ถ้าใช้ตัวนั้น ห้องที่ผู้ดูแลย้ายไปหาเอเจ้นท์อื่นจะถูกกลืนทิ้งทุกครั้งที่คุยในเธรด)
 */
export async function explicitRoute(
  channelId: string | null | undefined,
): Promise<string | undefined> {
  if (!channelId) return undefined;
  try {
    const found = (await load()).get(channelId)?.agentId;
    return found && getAgent(found) ? found : undefined;
  } catch (error) {
    console.error("[routes] อ่านตารางเส้นทางไม่ได้:", error);
    return undefined;
  }
}

/**
 * ใครรับงานจากห้องนี้
 *
 * ล้มเหลวแล้วคืนตัวตั้งต้นเสมอ — ฐานข้อมูลมีปัญหาไม่ควรทำให้สั่งงานไม่ได้
 * เส้นทางที่ชี้ไปหา agent ที่ไม่มีอยู่จริง (เช่นลบนิยามทิ้งไปแล้ว) ก็ถอยกลับเช่นกัน
 * ไม่งั้นงานจะพังตอน worker หยิบไปทำ ซึ่งไกลจากจุดที่ตั้งค่าผิดมาก
 */
export async function resolveAgentForChannel(
  channelId: string | null | undefined,
): Promise<string> {
  if (!channelId) return DEFAULT_AGENT_ID;
  try {
    const found = (await load()).get(channelId)?.agentId;
    if (found && getAgent(found)) return found;
    if (found) {
      console.error(
        `[routes] ห้อง ${channelId} ชี้ไปหา agent "${found}" ที่ไม่มีอยู่จริง — ใช้ ${DEFAULT_AGENT_ID} แทน`,
      );
    }
  } catch (error) {
    console.error("[routes] อ่านตารางเส้นทางไม่ได้ ใช้ค่าเริ่มต้น:", error);
  }
  const preset = routeDefaults().find((row) => row.channelId === channelId);
  return preset?.agentId ?? DEFAULT_AGENT_ID;
}

/**
 * ห้องทั้งหมดที่บอทรับงาน — ห้องตั้งต้นบวกห้องที่ผู้ดูแลเพิ่มในตารางเส้นทาง
 *
 * เพิ่มห้องในตารางแล้วบอทฟังห้องนั้นทันที ไม่ต้องแก้ .env และไม่ต้องรีสตาร์ต
 */
export async function listenChannels(): Promise<Set<string>> {
  const ids = new Set(routeDefaults().map((row) => row.channelId));
  try {
    for (const channelId of (await load()).keys()) ids.add(channelId);
  } catch (error) {
    console.error("[routes] อ่านรายชื่อห้องไม่ได้ ใช้ห้องตั้งต้น:", error);
  }
  return ids;
}

/**
 * ห้องที่ใช้แจ้งหนังสือใหม่จาก MyOffice
 *
 * แถวในตารางที่ตั้งเป็น notices มาก่อน → ห้องใน .env ตามเดิม (WEB_MONITOR แล้วค่อยห้องหลัก)
 * ต้องเป็นห้องที่บอทฟังอยู่เสมอ ไม่งั้นเธรดที่เปิดให้หนังสือแต่ละฉบับจะตอบต่อไม่ได้ —
 * แถวในตารางถูกฟังอยู่แล้วโดยปริยาย ส่วนห้องใน .env อยู่ใน routeDefaults()
 */
export async function noticeChannel(): Promise<string | undefined> {
  try {
    for (const [channelId, route] of await load()) {
      if (route.kind === "notices") return channelId;
    }
  } catch (error) {
    console.error("[routes] อ่านห้องแจ้งหนังสือไม่ได้ ใช้ค่าใน .env:", error);
  }
  return config.discord.channels.webMonitor ?? config.discord.channels.fodfod;
}

/**
 * ห้องที่น้องมุดสังรายงานความเคลื่อนไหวของ LINE — แถวในตารางที่ตั้งเป็น line มาก่อน ถอยไป .env
 *
 * เลือกจากหน้าเว็บได้แบบห้องแจ้งหนังสือ — เดิมต้องตั้ง DISCORD_CHANNEL_LINE ใน .env บน VPS
 * ซึ่งไม่เคยถูกตั้ง รายงานทุกใบที่มุดสังบันทึกจึงเงียบหายมาตลอดโดยไม่มีอะไรฟ้อง
 */
export async function lineActivityChannel(): Promise<string | undefined> {
  try {
    for (const [channelId, route] of await load()) {
      if (route.kind === "line") return channelId;
    }
  } catch (error) {
    console.error("[routes] อ่านห้องรายงาน LINE ไม่ได้ ใช้ค่าใน .env:", error);
  }
  return config.discord.channels.lineActivity;
}

/** ห้องนี้ตั้งให้แตกเธรดทุกเรื่องไหม — อ่านไม่ได้ถือว่าไม่แตก (พฤติกรรมเดิม) */
export async function routeAutoThread(channelId: string): Promise<boolean> {
  try {
    return (await load()).get(channelId)?.autoThread === true;
  } catch {
    return false;
  }
}

export interface RouteRow {
  channelId: string;
  label: string | null;
  agentId: string;
  kind: RouteKind;
  autoThread: boolean;
  /** true = ยังเป็นค่าตั้งต้น ยังไม่เคยถูกแก้ */
  isDefault: boolean;
  /**
   * มาจาก .env — ลบจากหน้าเว็บไม่ได้ ("คืนค่าเดิม" คือกลับไปค่าใน .env)
   * แถวที่ผู้ดูแลเพิ่มเองเป็น false — ลบแถวคือเอาห้องออก บอทเลิกฟัง
   */
  fromEnv: boolean;
  defaultAgentId: string;
}

/** เส้นทางทั้งหมดที่ระบบรู้จัก — ทั้งของตั้งต้นและห้องที่ผู้ดูแลเพิ่มเอง */
export async function listRoutes(): Promise<RouteRow[]> {
  const overrides = await db.select().from(agentRoutes);
  const presets = routeDefaults();
  const byId = new Map<string, RouteRow>();

  for (const preset of presets) {
    byId.set(preset.channelId, {
      channelId: preset.channelId,
      label: preset.label,
      agentId: preset.agentId,
      kind:
        preset.channelId === config.discord.channels.webMonitor ? "notices" : "chat",
      autoThread: false,
      isDefault: true,
      fromEnv: true,
      defaultAgentId: preset.agentId,
    });
  }

  for (const row of overrides) {
    const preset = byId.get(row.channelId);
    byId.set(row.channelId, {
      channelId: row.channelId,
      label: row.label ?? preset?.label ?? null,
      agentId: row.agentId,
      kind: toKind(row.kind),
      autoThread: row.autoThread,
      isDefault: false,
      fromEnv: Boolean(preset),
      // ห้องที่ผู้ดูแลเพิ่มเอง ไม่มีค่าตั้งต้นของตัวเอง — คืนค่าเดิมคือกลับไปหาโฟ้ดโฟ้ด
      defaultAgentId: preset?.defaultAgentId ?? DEFAULT_AGENT_ID,
    });
  }

  return [...byId.values()];
}

/**
 * ตั้งเส้นทางของห้อง — ไม่ส่ง kind มา = คงชนิดเดิมไว้ (แถวใหม่เป็นห้องคุย)
 *
 * `/มอบ` ในเธรดเรียกตัวนี้โดยไม่รู้เรื่องชนิดห้องเลย ถ้าเขียนทับเป็น chat ทุกครั้ง
 * ห้องแจ้งหนังสือจะหายไปเงียบ ๆ เพราะคำสั่งที่ไม่เกี่ยวกันเลย
 */
export async function setRoute(
  channelId: string,
  agentId: string,
  label?: string | null,
  kind?: RouteKind,
  autoThread?: boolean,
): Promise<void> {
  await db.transaction(async (tx) => {
    /*
     * ห้องแจ้งหนังสือมีได้ห้องเดียว — ตั้งห้องใหม่แล้วห้องเก่ากลับเป็นห้องคุยเอง
     *
     * ถ้ามีสองห้อง ระบบจะหยิบห้องไหนก็ได้ตามลำดับที่ฐานข้อมูลคืนมา ซึ่งเปลี่ยนได้
     * โดยไม่มีใครแตะอะไร หนังสือจะไปโผล่คนละห้องแบบสุ่ม
     */
    if (kind && SINGLE_KINDS.includes(kind)) {
      await tx
        .update(agentRoutes)
        .set({ kind: "chat", updatedAt: new Date() })
        .where(and(eq(agentRoutes.kind, kind), ne(agentRoutes.channelId, channelId)));
    }
    await tx
      .insert(agentRoutes)
      .values({
        channelId,
        agentId,
        label: label ?? null,
        kind: kind ?? "chat",
        autoThread: autoThread ?? false,
      })
      .onConflictDoUpdate({
        target: agentRoutes.channelId,
        set: {
          agentId,
          label: label ?? null,
          ...(kind ? { kind } : {}),
          // ไม่ส่งมา = คงค่าเดิม — เปลี่ยนเจ้าของห้องไม่ควรปิดการแตกเธรดไปด้วย
          ...(autoThread !== undefined ? { autoThread } : {}),
          updatedAt: new Date(),
        },
      });
  });
  clearRouteCache();
}

/** คืนค่าเดิม = ลบแถวที่แก้ไว้ทิ้ง */
export async function resetRoute(channelId: string): Promise<void> {
  await db.delete(agentRoutes).where(eq(agentRoutes.channelId, channelId));
  clearRouteCache();
}
