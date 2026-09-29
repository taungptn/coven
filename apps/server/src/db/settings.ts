import { eq } from "drizzle-orm";

import { db } from "./client.js";
import { appSettings } from "./schema.js";

/**
 * ค่าที่ระบบหาเจอเองแล้วจำไว้ใช้ซ้ำ
 *
 * ไม่ใช่การตั้งค่าที่คนมาแก้ — ของแบบนั้นอยู่ใน .env หรือหน้า dashboard
 * ที่นี่เก็บของที่ **ค้นเจอครั้งเดียวแล้วไม่เปลี่ยนอีก** เพื่อไม่ต้องไปถามปลายทางซ้ำ
 * และสถานะที่ระบบตั้งเองแล้วต้องอยู่รอดข้ามการรีสตาร์ต (เช่นเบรกของการเฝ้าดู MyOffice)
 */
export async function getSetting(key: string): Promise<string | undefined> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .limit(1);
  return row?.value;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: new Date() },
    });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, key));
}
