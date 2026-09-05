import { createHmac, timingSafeEqual } from "node:crypto";

import type { FastifyReply, FastifyRequest } from "fastify";

import { config } from "../config.js";

const COOKIE_NAME = "aioffice_admin";
/** ล็อกอินหนึ่งครั้งอยู่ได้ ๗ วัน — นาน ๆ ใช้ที ไม่ควรต้องกรอกรหัสทุกครั้ง */
const SESSION_DAYS = 7;

/**
 * เซสชันผู้ดูแล — คุกกี้ที่เซ็นด้วย ADMIN_PASSWORD
 *
 * ไม่เก็บสถานะฝั่งเซิร์ฟเวอร์ ตัวคุกกี้พกวันหมดอายุมาเองแล้วเซ็นกำกับ
 * แก้วันหมดอายุเองไม่ได้เพราะลายเซ็นจะไม่ตรง และเปลี่ยนรหัสผ่านใน .env
 * เท่ากับเตะทุกเซสชันออกทันที ซึ่งเป็นพฤติกรรมที่ต้องการอยู่แล้ว
 */
function sign(value: string): string {
  return createHmac("sha256", config.admin.password ?? "")
    .update(value)
    .digest("base64url");
}

function makeToken(): string {
  const expiresAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  return `${expiresAt}.${sign(String(expiresAt))}`;
}

function isValidToken(token: string | undefined): boolean {
  if (!token) return false;
  const [expiresAt, signature] = token.split(".");
  if (!expiresAt || !signature) return false;
  if (Number(expiresAt) < Date.now()) return false;

  const expected = Buffer.from(sign(expiresAt));
  const received = Buffer.from(signature);
  if (expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

/** เทียบรหัสผ่านแบบไม่รั่วเวลา — กันการเดาทีละตัวอักษร */
export function checkPassword(input: string): boolean {
  const expected = Buffer.from(config.admin.password ?? "");
  const received = Buffer.from(input);
  if (expected.length === 0 || expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

export function setSessionCookie(reply: FastifyReply): void {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  // HttpOnly กัน JS อ่าน · SameSite=Lax กันยิงข้ามเว็บ · Secure เพราะอยู่หลัง HTTPS เสมอ
  reply.header(
    "set-cookie",
    `${COOKIE_NAME}=${makeToken()}; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=${maxAge}`,
  );
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    "set-cookie",
    `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=0`,
  );
}

export function isLoggedIn(request: FastifyRequest): boolean {
  const header = request.headers.cookie;
  if (!header) return false;
  const token = header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  return isValidToken(token);
}

/**
 * ด่านตรวจสำหรับทุก route ของผู้ดูแล
 * คืน true = ผ่าน · false = ตอบไปแล้ว ผู้เรียกต้องหยุด
 */
export function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
): boolean {
  if (!config.admin.enabled) {
    void reply.code(404).send({ error: "ไม่พบหน้านี้" });
    return false;
  }
  if (!isLoggedIn(request)) {
    void reply.code(401).send({ error: "ต้องเข้าสู่ระบบก่อน" });
    return false;
  }
  return true;
}
