import { eq } from "drizzle-orm";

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

let cache: Map<string, string> | undefined;

async function load(): Promise<Map<string, string>> {
  if (cache) return cache;
  const rows = await db
    .select({ channelId: agentRoutes.channelId, agentId: agentRoutes.agentId })
    .from(agentRoutes);
  cache = new Map(rows.map((row) => [row.channelId, row.agentId]));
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
    const found = (await load()).get(channelId);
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
    const found = (await load()).get(channelId);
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

export interface RouteRow {
  channelId: string;
  label: string | null;
  agentId: string;
  /** true = ยังเป็นค่าตั้งต้น ยังไม่เคยถูกแก้ */
  isDefault: boolean;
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
      isDefault: true,
      defaultAgentId: preset.agentId,
    });
  }

  for (const row of overrides) {
    const preset = byId.get(row.channelId);
    byId.set(row.channelId, {
      channelId: row.channelId,
      label: row.label ?? preset?.label ?? null,
      agentId: row.agentId,
      isDefault: false,
      // ห้องที่ผู้ดูแลเพิ่มเอง ไม่มีค่าตั้งต้นของตัวเอง — คืนค่าเดิมคือกลับไปหาโฟ้ดโฟ้ด
      defaultAgentId: preset?.defaultAgentId ?? DEFAULT_AGENT_ID,
    });
  }

  return [...byId.values()];
}

export async function setRoute(
  channelId: string,
  agentId: string,
  label?: string | null,
): Promise<void> {
  await db
    .insert(agentRoutes)
    .values({ channelId, agentId, label: label ?? null })
    .onConflictDoUpdate({
      target: agentRoutes.channelId,
      set: { agentId, label: label ?? null, updatedAt: new Date() },
    });
  clearRouteCache();
}

/** คืนค่าเดิม = ลบแถวที่แก้ไว้ทิ้ง */
export async function resetRoute(channelId: string): Promise<void> {
  await db.delete(agentRoutes).where(eq(agentRoutes.channelId, channelId));
  clearRouteCache();
}
