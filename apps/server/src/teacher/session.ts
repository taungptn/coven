import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { FastifyReply, FastifyRequest } from "fastify";

import { config } from "../config.js";
import { findLinkedStaff } from "../db/staff.js";

const COOKIE_NAME = "aioffice_teacher";
/** เข้าครั้งหนึ่งอยู่ได้ ๗ วัน — ครูเปิดจากเมนูลัด ไม่ควรต้องยืนยันตัวใหม่ทุกครั้ง */
const SESSION_DAYS = 7;

/**
 * เซสชันของครู — คุกกี้ที่เซ็นด้วย HMAC ฝั่งเซิร์ฟเวอร์ ไม่มีสถานะเก็บในฐาน
 *
 * เนื้อในคือ staffId กับวันหมดอายุ แก้เองไม่ได้เพราะลายเซ็นจะไม่ตรง
 *
 * **ห้ามเชื่อ userId ที่หน้าเว็บส่งมาลอย ๆ** — LIFF SDK ให้ profile ฝั่งเบราว์เซอร์ก็จริง
 * แต่ใครก็ยิง staffId ปลอมมาที่ API ได้ ทางเดียวที่ใช้ได้คือรับ ID token
 * แล้วให้ LINE เป็นคนยืนยันว่าโทเคนนี้ออกให้ใครจริง ๆ
 */
function secret(): string {
  const value = config.line.channelSecret ?? config.admin.password;
  if (value) return value;
  // ไม่มีอะไรให้เซ็นเลย = เครื่องพัฒนาที่ยังไม่ได้ตั้งค่าอะไร ใช้ของชั่วคราวไปก่อน
  // เซสชันจะหลุดทุกครั้งที่รีสตาร์ต ซึ่งยอมรับได้ในเครื่องตัวเอง
  fallbackSecret ??= randomBytes(32).toString("hex");
  return fallbackSecret;
}

let fallbackSecret: string | undefined;

function sign(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

function makeToken(staffId: number): string {
  const payload = `${staffId}.${Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000}`;
  return `${payload}.${sign(payload)}`;
}

/** คืน staffId เมื่อคุกกี้ถูกต้องและยังไม่หมดอายุ */
function readToken(token: string | undefined): number | undefined {
  if (!token) return undefined;
  const [staffId, expiresAt, signature] = token.split(".");
  if (!staffId || !expiresAt || !signature) return undefined;
  if (Number(expiresAt) < Date.now()) return undefined;

  const expected = Buffer.from(sign(`${staffId}.${expiresAt}`));
  const received = Buffer.from(signature);
  if (expected.length !== received.length) return undefined;
  if (!timingSafeEqual(expected, received)) return undefined;

  const id = Number(staffId);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

export function setTeacherCookie(reply: FastifyReply, staffId: number): void {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  reply.header(
    "set-cookie",
    `${COOKIE_NAME}=${makeToken(staffId)}; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=${maxAge}`,
  );
}

export function clearTeacherCookie(reply: FastifyReply): void {
  reply.header(
    "set-cookie",
    `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=0`,
  );
}

export function currentStaffId(request: FastifyRequest): number | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  const token = header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  return readToken(token);
}

/**
 * ด่านตรวจของทุก route ฝั่งครู
 * คืน staffId เมื่อผ่าน · คืน undefined = ตอบไปแล้ว ผู้เรียกต้องหยุด
 */
export function requireTeacher(
  request: FastifyRequest,
  reply: FastifyReply,
): number | undefined {
  const staffId = currentStaffId(request);
  if (staffId === undefined) {
    void reply.code(401).send({ error: "ต้องเปิดหน้านี้จาก LINE" });
    return undefined;
  }
  return staffId;
}

/**
 * คนที่ดูและแก้ผลงานของครูทุกคนได้จากหน้านี้ — รายชื่ออยู่ใน .env เท่านั้น
 * เปลี่ยนสิทธิ์ = แก้ .env แล้วรีสตาร์ต ซึ่งเห็นได้จาก log และย้อนดูได้
 */
export function isTeacherAdmin(staffId: number): boolean {
  return config.teacher.adminStaffIds.includes(staffId);
}

export interface VerifiedToken {
  lineUserId: string;
  displayName?: string;
}

/**
 * ให้ LINE ยืนยัน ID token ที่หน้าเว็บส่งมา
 *
 * ตรวจฝั่ง LINE แทนการถอด JWT เอง เพราะการถอดเองต้องดึงกุญแจสาธารณะมาหมุนตามเอง
 * และพลาดง่ายตรงที่ลืมตรวจ aud/exp — ส่งไปให้เจ้าของโทเคนตรวจให้จบในคำขอเดียวชัวร์กว่า
 */
export async function verifyIdToken(
  idToken: string,
): Promise<VerifiedToken | undefined> {
  const clientId = config.teacher.loginChannelId;
  if (!clientId) return undefined;

  const response = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: clientId }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.warn(`[teacher] ตรวจ ID token ไม่ผ่าน (HTTP ${response.status}): ${detail.slice(0, 200)}`);
    return undefined;
  }

  const claims = (await response.json()) as { sub?: string; name?: string };
  if (!claims.sub) return undefined;
  return { lineUserId: claims.sub, displayName: claims.name };
}

export interface SignInResult {
  ok: boolean;
  staffId?: number;
  name?: string;
  /** เหตุผลที่เข้าไม่ได้ — ครูอ่านเอง จึงต้องบอกทางแก้ด้วย */
  error?: string;
}

/** แลก ID token เป็นเซสชัน — ต้องเป็นบัญชี LINE ที่ผูกกับทะเบียนบุคลากรไว้แล้ว */
export async function signInWithIdToken(idToken: string): Promise<SignInResult> {
  const verified = await verifyIdToken(idToken);
  if (!verified) {
    return { ok: false, error: "ยืนยันตัวตนกับ LINE ไม่สำเร็จ ลองปิดหน้านี้แล้วเปิดใหม่อีกครั้ง" };
  }

  const linked = await findLinkedStaff(verified.lineUserId);
  if (!linked) {
    // ใส่ท้าย userId ไว้พอให้จับคู่กับแถวในตารางได้ ไม่เก็บทั้งตัวลง log
    console.warn(
      `[teacher] บัญชี LINE …${verified.lineUserId.slice(-6)} (${verified.displayName ?? "ไม่ทราบชื่อ"}) ` +
        "ยังไม่ผูกกับทะเบียนบุคลากร",
    );
    return {
      ok: false,
      error:
        "ยังไม่ได้ผูกบัญชีครับ กลับไปที่ห้องแชทแล้วพิมพ์ชื่อของท่านเพื่อผูกบัญชีก่อน แล้วค่อยกดเมนูนี้อีกครั้ง",
    };
  }

  return { ok: true, staffId: linked.staffId, name: linked.fullName };
}
