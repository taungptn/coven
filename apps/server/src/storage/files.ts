import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";

import { config } from "../config.js";

/** กันชื่อไฟล์แปลก ๆ ทำให้เขียนหลุดออกนอกโฟลเดอร์ storage */
export function sanitizeFilename(name: string): string {
  const base = basename(name).replace(/[/\\]/g, "_").trim();
  if (base.length === 0 || base === "." || base === "..") {
    return "file";
  }
  return base.slice(0, 180);
}

export function taskStorageDir(taskId: string): string {
  return join(config.storageDir, taskId);
}

/**
 * ที่อยู่ของไฟล์ผลงาน — **ผูกกับ "งานหนึ่งชิ้น" ไม่ใช่กับขั้นย่อย**
 *
 * รับ id ของ task ต้นกลุ่ม (root_task_id) เสมอ ทุกขั้นในสายพานจึงเขียนและอ่าน
 * ที่เดียวกัน — ขั้นทำภาพหยิบสคริปต์ที่ขั้นก่อนเขียนไว้ได้โดยไม่ต้องส่งเนื้อไฟล์
 * ต่อกันผ่านโมเดล ซึ่งเป็นทั้งของแพงและของที่เพี้ยนได้
 *
 * ถ้าไม่กำหนดที่อยู่ไว้แต่แรก แต่ละตัวจะเก็บคนละที่ แล้ววันที่มีสายพานจริง
 * (สคริปต์ → ภาพ → วิดีโอ) จะไม่มีใครหาของของใครเจอ
 */
export function workOutputDir(rootTaskId: string): string {
  return join(taskStorageDir(rootTaskId), "outputs");
}

/** ที่เก็บผลงานของงานที่ task ใบนี้สังกัดอยู่ */
export function outputDirOf(task: {
  id: string;
  rootTaskId: string | null;
}): string {
  return workOutputDir(task.rootTaskId ?? task.id);
}

export interface StoredFile {
  filename: string;
  storagePath: string;
  sizeBytes: number;
  sha256: string;
}

/** เก็บไฟล์ต้นฉบับไว้เป็นหลักฐาน — ไม่แก้ ไม่ทับ */
export async function storeTaskFile(
  taskId: string,
  filename: string,
  data: Buffer,
): Promise<StoredFile> {
  const dir = taskStorageDir(taskId);
  await mkdir(dir, { recursive: true });

  const safeName = sanitizeFilename(filename);
  const storagePath = join(dir, safeName);
  await writeFile(storagePath, data);

  return {
    filename: safeName,
    storagePath,
    sizeBytes: data.byteLength,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}

/**
 * เก็บภาพที่ผู้ดูแลอัปจากหน้า dashboard
 *
 * แยกโฟลเดอร์จากไฟล์ของงาน เพราะรายการที่กรอกเองไม่มี task ผูกอยู่
 * ต้นฉบับยังอยู่บนเซิร์ฟเวอร์เสมอ แม้อัปขึ้น Drive สำเร็จแล้ว
 */
export async function storeRecordFile(
  recordId: string,
  filename: string,
  data: Buffer,
): Promise<StoredFile> {
  const dir = join(config.storageDir, "records", recordId);
  await mkdir(dir, { recursive: true });

  const safeName = sanitizeFilename(filename);
  const storagePath = join(dir, safeName);
  await writeFile(storagePath, data);

  return {
    filename: safeName,
    storagePath,
    sizeBytes: data.byteLength,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}

/** เขียนผลลัพธ์ที่ agent สร้าง — ใช้โดย tool save_output (รับ id ต้นกลุ่ม) */
export async function storeOutputFile(
  rootTaskId: string,
  filename: string,
  content: string,
): Promise<StoredFile> {
  return storeOutputBinary(rootTaskId, filename, Buffer.from(content, "utf8"));
}

/** เหมือน storeOutputFile แต่รับไบต์ดิบ — ใช้กับไฟล์เอกสารที่ประกอบเป็นไบนารี (.docx) */
export async function storeOutputBinary(
  rootTaskId: string,
  filename: string,
  data: Buffer,
): Promise<StoredFile> {
  const dir = workOutputDir(rootTaskId);
  await mkdir(dir, { recursive: true });

  const safeName = sanitizeFilename(filename);
  const storagePath = join(dir, safeName);
  await writeFile(storagePath, data);

  return {
    filename: safeName,
    storagePath,
    sizeBytes: data.byteLength,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}

export interface OutputFile {
  filename: string;
  path: string;
  sizeBytes: number;
}

/** ไฟล์ยังอยู่บนดิสก์ไหม — ใช้ก่อนอ่าน เพราะไฟล์ถูกลบได้หลังอัปขึ้น Drive แล้ว */
export async function fileExists(storagePath: string): Promise<boolean> {
  try {
    await stat(storagePath);
    return true;
  } catch {
    return false;
  }
}

/** ไฟล์ผลงานทั้งหมดของงานชิ้นนี้ (ทุกขั้นรวมกัน) — ใช้ส่งกลับให้ผู้ใช้ */
export async function listOutputFiles(
  rootTaskId: string,
): Promise<OutputFile[]> {
  const dir = workOutputDir(rootTaskId);
  try {
    const names = await readdir(dir);
    const files = await Promise.all(
      names.map(async (name) => {
        const path = join(dir, name);
        const info = await stat(path);
        return { filename: name, path, sizeBytes: info.size };
      }),
    );
    return files.filter((file) => file.sizeBytes > 0);
  } catch {
    // ยังไม่มีโฟลเดอร์ outputs = agent ไม่ได้สร้างไฟล์
    return [];
  }
}

/**
 * อ่านไฟล์จาก storage — ปฏิเสธ path ที่หลุดออกนอกโฟลเดอร์ storage
 * (กันกรณี agent เดา path เอง)
 */
export async function readStoredFile(storagePath: string): Promise<Buffer> {
  const absolute = resolve(storagePath);
  const rel = relative(resolve(config.storageDir), absolute);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("อ่านไฟล์นอกโฟลเดอร์ storage ไม่ได้");
  }
  return readFile(absolute);
}

const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  /**
   * รูปจาก iPhone เป็น .heic ตั้งแต่ปี 2017 — ทางเว็บ (หน้าครู/หน้าผู้ดูแล) ครู
   * หยิบจากแอปไฟล์มาอัปได้ตรง ๆ จึงเจอนามสกุลนี้เยอะ ส่วนทาง LINE ไม่เคยเจอ
   * เพราะ LINE แปลงเป็น JPEG ให้ก่อนส่งเสมอ
   */
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".xml": "application/xml",
  ".html": "text/html",
};

export function guessMimeType(filename: string, fallback?: string): string {
  const ext = extname(filename).toLowerCase();
  return MIME_BY_EXTENSION[ext] ?? fallback ?? "application/octet-stream";
}

/**
 * ชนิดไฟล์ที่ถือว่าเป็น "ภาพ" และรับเข้าระบบได้
 *
 * **กว้างกว่าที่ sharp ย่อได้โดยตั้งใจ** — วัดจากของจริงบนทั้งเครื่องพัฒนาและ VPS:
 * jpeg · png · gif · webp · tiff · avif ย่อได้ ส่วน **heic ถอดรหัสไม่ได้**
 * (libheif อ่านโครงไฟล์ออกแต่ไม่มีตัวถอด HEVC ซึ่งติดสิทธิบัตร) และ bmp
 * sharp ไม่รองรับเลย
 *
 * สองตัวหลังยังรับไว้แล้วอัปต้นฉบับขึ้น Drive ตรง ๆ — Drive เปิดดูได้ และหน้าเว็บ
 * แสดงภาพด้วย "ลิงก์ไป Drive" ไม่ใช่ <img> จึงไม่มีอะไรพัง เสียแค่ไม่ได้ย่อ
 * การปฏิเสธด้วยคำว่า "รับเฉพาะไฟล์ภาพ" ทั้งที่ครูเลือกภาพมาจริง ๆ แย่กว่ามาก
 * เพราะครูแก้เองไม่ได้และไม่รู้ด้วยว่าต้องทำอะไร
 */
export function isImageMime(mimeType: string): boolean {
  return [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/avif",
    "image/bmp",
    "image/tiff",
  ].includes(mimeType);
}

export function isPdfMime(mimeType: string): boolean {
  return mimeType === "application/pdf";
}

export function isTextMime(mimeType: string): boolean {
  return (
    mimeType.startsWith("text/") ||
    ["application/json", "application/xml"].includes(mimeType)
  );
}
