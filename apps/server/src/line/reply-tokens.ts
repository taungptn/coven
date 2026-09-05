/**
 * เก็บ replyToken ของ LINE ไว้ใช้ตอนงานเสร็จ
 *
 * ตอบด้วย replyToken ฟรี ส่วน push กินโควตาข้อความรายเดือนของ OA
 * โทเคนอายุราว ๓๐ วินาที งาน sonnet-5 effort medium มักเสร็จใน ๑๐–๑๘ วินาที
 * จึงคุ้มที่จะเก็บไว้ลองใช้ก่อน แล้วค่อยตกไป push เมื่อหมดอายุ
 *
 * เก็บใน memory ได้เพราะ index.ts รัน route กับ worker ในโปรเซสเดียวกัน
 * ถ้าวันหลังแยก worker ออกไป takeReplyToken จะคืน undefined แล้วระบบจะใช้ push เอง
 * — เสื่อมสภาพอย่างถูกต้องโดยไม่ต้องแก้โค้ด
 */

/** เผื่อเวลาไว้ ๕ วินาทีจากอายุจริง ๓๐ วินาที กันชนขอบ */
const SAFE_WINDOW_MS = 25_000;

const tokens = new Map<string, { token: string; expiresAt: number }>();

export function rememberReplyToken(taskId: string, token: string): void {
  tokens.set(taskId, { token, expiresAt: Date.now() + SAFE_WINDOW_MS });
}

/** หยิบแล้วลบทิ้งเสมอ — โทเคนใช้ได้ครั้งเดียว เก็บไว้ต่อไม่มีประโยชน์ */
export function takeReplyToken(taskId: string): string | undefined {
  const entry = tokens.get(taskId);
  if (!entry) return undefined;

  tokens.delete(taskId);
  return Date.now() < entry.expiresAt ? entry.token : undefined;
}

