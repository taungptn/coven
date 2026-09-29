import { deleteSetting, getSetting, setSetting } from "../../db/settings.js";
import { unscheduleMyOfficeCheck } from "../../queue/index.js";
import { MyOfficeLoginError, MyOfficeNetworkError } from "./client.js";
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

/**
 * ต่อเว็บไม่ติดกี่รอบติดกันแล้วหยุด — เจ้าของระบบเลือก ๓ รอบ (ราวชั่วโมงครึ่ง)
 *
 * ต่อไม่ติดไม่ทำให้บัญชีโดนบล็อก (รหัสผ่านยังไม่ถูกส่ง) จึงไม่หยุดตั้งแต่ครั้งแรกแบบรหัสผิด
 * แต่ถ้าปล่อยยิงไปเรื่อย ๆ เว็บล่มทั้งคืนคือเตือนสีแดงทุกครึ่งชั่วโมงจนห้องรก เตือนที่สำคัญจมหาย
 * และถ้าต้นเหตุคือไฟร์วอลล์ของโรงเรียนทิ้งการเชื่อมต่อจาก IP เรา การยิงซ้ำยิ่งทำให้ถูกทิ้งนานขึ้น
 */
export const NETWORK_FAILS_TO_PAUSE = 3;

/** รอเท่านี้แล้วลองใหม่หนึ่งครั้งในรอบเดียวกัน — การสะดุดสั้น ๆ (แบบ 16:30 ของ ๒๙ ก.ย.) หายเองในไม่กี่วินาที */
const RETRY_DELAY_MS = 10_000;

const NETWORK_FAILS_KEY = "myoffice.network_fails";

export async function networkFailures(): Promise<number> {
  return Number((await getSetting(NETWORK_FAILS_KEY).catch(() => undefined)) ?? 0) || 0;
}

async function resetNetworkFailures(): Promise<void> {
  await deleteSetting(NETWORK_FAILS_KEY).catch(() => undefined);
}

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

/** เปิดกลับ = ปล่อยเบรก และล้างตัวนับรอบที่ต่อไม่ติด (เริ่มนับใหม่จากศูนย์) */
export async function clearScoutPause(): Promise<void> {
  await deleteSetting(PAUSE_KEY);
  await resetNetworkFailures();
}

export interface GuardedCheckOptions {
  /** แทนการตรวจจริง — ใช้ในเทสต์ที่ห้ามแตะเว็บโรงเรียน */
  check?: () => Promise<CheckResult[]>;
  retryDelayMs?: number;
}

/**
 * ตรวจหนึ่งรอบ พร้อมเบรกสองชนิด — ผู้เรียกยังได้ error ไปรายงานต่อเสมอ
 *
 *   ล็อกอินไม่ผ่าน → หยุดทันที (ลองซ้ำคือเสี่ยงบัญชีโดนบล็อก)
 *   ต่อไม่ติด      → ลองใหม่หนึ่งครั้งในรอบนี้ · ยังไม่ติดนับเป็นหนึ่งรอบที่ล้ม
 *                    ล้มครบ NETWORK_FAILS_TO_PAUSE รอบติดกันจึงหยุด · ผ่านเมื่อไหร่นับใหม่
 *
 * ต่อไม่ติดแล้ว error ที่โยนออกไปมี `consecutive` กับ `paused` ติดไปด้วย
 * ผู้เรียกใช้ตัดสินว่าจะเตือนหรือแค่จดใน log
 */
export async function runGuardedCheck(
  options: GuardedCheckOptions = {},
): Promise<CheckResult[]> {
  const check = options.check ?? checkMyOffice;
  const delay = options.retryDelayMs ?? RETRY_DELAY_MS;

  try {
    let results: CheckResult[];
    try {
      results = await check();
    } catch (error) {
      // ลองใหม่เฉพาะต่อไม่ติด — คำขอไปไม่ถึงเว็บ จึงไม่นับเป็นการล็อกอินผิดแม้จะล้มกลางขั้นล็อกอิน
      if (!(error instanceof MyOfficeNetworkError)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
      results = await check();
    }
    await resetNetworkFailures();
    return results;
  } catch (error) {
    if (error instanceof MyOfficeLoginError) {
      await pauseScout(error.message);
    } else if (error instanceof MyOfficeNetworkError) {
      const consecutive = (await networkFailures()) + 1;
      await setSetting(NETWORK_FAILS_KEY, String(consecutive)).catch(() => undefined);
      const paused = consecutive >= NETWORK_FAILS_TO_PAUSE;
      if (paused) {
        await pauseScout(`ต่อเว็บ MyOffice ไม่ติด ${consecutive} รอบติดกัน (${error.message})`);
      }
      Object.assign(error, { consecutive, paused });
    }
    throw error;
  }
}

/** ข้อมูลที่ runGuardedCheck ติดมากับ error ต่อไม่ติด */
export function networkFailureInfo(
  error: unknown,
): { consecutive: number; paused: boolean } | undefined {
  if (!(error instanceof MyOfficeNetworkError)) return undefined;
  const info = error as MyOfficeNetworkError & { consecutive?: number; paused?: boolean };
  return { consecutive: info.consecutive ?? 1, paused: info.paused === true };
}
