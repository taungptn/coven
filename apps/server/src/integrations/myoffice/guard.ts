import { deleteSetting, getSetting, setSetting } from "../../db/settings.js";
import { unscheduleMyOfficeCheck } from "../../queue/index.js";
import { MyOfficeLoginError } from "./client.js";
import { checkMyOffice, type CheckResult } from "./monitor.js";

/**
 * เบรกของการเฝ้าดู MyOffice — ล็อกอินไม่ผ่านครั้งเดียว หยุดทั้งตารางจนกว่าเจ้าของระบบจะสั่งเปิด
 *
 * บัญชีเคยถูกบล็อกจากการล็อกอินผิดซ้ำ: รหัสผ่านถูกกลืน `$` ไปหนึ่งตัว แล้วตารางตรวจ
 * ก็ล็อกอินผิดทุกชั่วโมงไปเรื่อย ๆ มีแค่แจ้งเตือนสีแดงที่ไม่มีใครทันเห็น
 * รหัสผิดลองกี่รอบก็ผิด — ทางเดียวที่ปลอดภัยคือหยุดตั้งแต่ครั้งแรก แล้วให้คนดูก่อนเปิดใหม่
 *
 * เก็บในฐานข้อมูล ไม่ใช่ในหน่วยความจำ — รีสตาร์ตหรือ deploy แล้วต้องยังหยุดอยู่
 */
const PAUSE_KEY = "myoffice.paused";

export interface ScoutPause {
  at: string;
  reason: string;
}

export async function scoutPause(): Promise<ScoutPause | undefined> {
  const raw = await getSetting(PAUSE_KEY).catch(() => undefined);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as ScoutPause;
  } catch {
    return { at: "", reason: raw };
  }
}

export async function pauseScout(reason: string): Promise<void> {
  await setSetting(PAUSE_KEY, JSON.stringify({ at: new Date().toISOString(), reason }));
  await unscheduleMyOfficeCheck().catch(() => undefined);
}

export async function clearScoutPause(): Promise<void> {
  await deleteSetting(PAUSE_KEY);
}

/** ตรวจหนึ่งรอบ — ล็อกอินไม่ผ่านแล้วดึงเบรกให้เอง ผู้เรียกยังได้ error ไปรายงานต่อ */
export async function runGuardedCheck(): Promise<CheckResult[]> {
  try {
    return await checkMyOffice();
  } catch (error) {
    if (error instanceof MyOfficeLoginError) await pauseScout(error.message);
    throw error;
  }
}
