import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { lt } from "drizzle-orm";
import { eq } from "drizzle-orm";

import { config } from "../config.js";
import { db } from "../db/client.js";
import { reportFiles } from "../db/schema.js";

/**
 * ที่เก็บไฟล์รายงานชั่วคราว
 *
 * อายุ ๒๔ ชั่วโมงตามที่เจ้าของระบบกำหนด — ไฟล์อยู่บนดิสก์ของ VPS ขนาด 2GB
 * และรายงานทั้งโรงเรียนที่มีรูปครบทุกใบหนักหลายเมกะไบต์ต่อฉบับ เก็บนานกว่านี้
 * คือการสะสมของที่ไม่มีใครกลับมาเปิดอีก ส่วนคนที่ต้องการใหม่ก็กดสร้างได้ตลอด
 */
const LIFETIME_MS = 24 * 60 * 60 * 1000;

/**
 * โทเคน ๓๒ ตัวอักษรจากตัวสุ่มเข้ารหัส
 *
 * ลิงก์นี้เป็นสาธารณะโดยธรรมชาติ ใครถือลิงก์ก็เปิดได้ (คนรับต้องเปิดจากคอมหรือ
 * ส่งต่อให้หัวหน้ากลุ่มสาระได้ด้วย) ความปลอดภัยจึงอยู่ที่ "เดาไม่ได้" อย่างเดียว
 * ตัวเลขลำดับหรือ id ของครูใช้ไม่ได้เด็ดขาด
 */
function newToken(): string {
  return randomBytes(24).toString("base64url");
}

export interface StoredReport {
  token: string;
  filename: string;
  sizeBytes: number;
  expiresAt: Date;
}

export async function storeReport(args: {
  filename: string;
  data: Buffer;
  requestedByStaffId: number | null;
}): Promise<StoredReport> {
  const token = newToken();
  const dir = join(config.storageDir, "reports");
  await mkdir(dir, { recursive: true });

  // ชื่อไฟล์บนดิสก์เป็นโทเคน ไม่ใช่ชื่อที่คนอ่าน — ชื่อสวย ๆ ส่งตอนดาวน์โหลดแทน
  const storagePath = join(dir, token + ".docx");
  await writeFile(storagePath, args.data);

  const expiresAt = new Date(Date.now() + LIFETIME_MS);
  await db.insert(reportFiles).values({
    token,
    filename: args.filename,
    storagePath,
    sizeBytes: args.data.byteLength,
    requestedByStaffId: args.requestedByStaffId,
    expiresAt,
  });

  return { token, filename: args.filename, sizeBytes: args.data.byteLength, expiresAt };
}

export async function findReport(token: string): Promise<
  { filename: string; storagePath: string } | undefined
> {
  const [row] = await db
    .select({
      filename: reportFiles.filename,
      storagePath: reportFiles.storagePath,
      expiresAt: reportFiles.expiresAt,
    })
    .from(reportFiles)
    .where(eq(reportFiles.token, token))
    .limit(1);

  // หมดอายุแล้วถือว่าไม่มี แม้ตัวกวาดยังไม่ได้มาเก็บ — เวลาหมดคือเวลาหมด
  if (!row || row.expiresAt.getTime() < Date.now()) return undefined;
  return { filename: row.filename, storagePath: row.storagePath };
}

/**
 * กวาดไฟล์ที่หมดอายุ — ลบไฟล์ก่อน ค่อยลบแถว
 *
 * ถ้าลบแถวก่อนแล้วลบไฟล์ไม่สำเร็จ ไฟล์จะค้างบนดิสก์โดยไม่มีใครรู้ว่ามันคืออะไร
 * สลับลำดับแล้วอย่างแย่ที่สุดคือแถวค้าง ซึ่งรอบหน้ามากวาดต่อได้
 */
export async function sweepExpiredReports(): Promise<number> {
  const expired = await db
    .select({ token: reportFiles.token, storagePath: reportFiles.storagePath })
    .from(reportFiles)
    .where(lt(reportFiles.expiresAt, new Date()));

  let removed = 0;
  for (const row of expired) {
    await rm(row.storagePath, { force: true }).catch((error: unknown) => {
      console.error("[report] ลบไฟล์หมดอายุไม่สำเร็จ:", error);
    });
    await db.delete(reportFiles).where(eq(reportFiles.token, row.token));
    removed += 1;
  }
  return removed;
}
