/**
 * ตรวจว่ารูปที่ขึ้น Drive มีขนาดเท่ากันทุกใบ และไฟล์บนดิสก์ถูกทิ้งหลังอัปสำเร็จ
 *
 * อัปไฟล์จริงขึ้น Shared Drive แล้วโหลดกลับมาวัดขนาด — ไม่เชื่อค่าที่ระบบคืนมา
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-drive-image.ts
 */
import { existsSync } from "node:fs";
import { eq, like } from "drizzle-orm";
import sharp from "sharp";

import { config } from "../config.js";
import { createRecord } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import { setRecordDriveFile } from "../db/records.js";
import { recordKinds, staff, teacherRecords } from "../db/schema.js";
import { createDriveClient } from "../integrations/drive/client.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import { removeRecordWithFile, discardLocalCopy } from "../records/remove.js";
import { storeRecordFile } from "../storage/files.js";
import { normalizeForDrive } from "../storage/images.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 90) });
};

/** สร้างภาพทดสอบขนาดตามต้องการ */
const make = (w: number, h: number): Promise<Buffer> =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 210, g: 215, b: 220 } } })
    .jpeg({ quality: 90 })
    .toBuffer();

async function driveSize(fileId: string): Promise<{ w: number; h: number } | null> {
  const client = createDriveClient() as unknown as { accessToken: () => Promise<string> };
  const token = await client.accessToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return null;
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  return { w: meta.width ?? 0, h: meta.height ?? 0 };
}

await db.delete(teacherRecords).where(like(teacherRecords.title, "[IMG]%"));

// ── ๑. ตัวย่อเอง: ด้านยาวสุดต้องเป็น 1920 ทั้งย่อและขยาย ────
for (const [w, h, label] of [
  [3000, 2000, "ใบใหญ่แนวนอน"],
  [768, 492, "ใบเล็กแนวนอน"],
  [1200, 1700, "ใบแนวตั้ง"],
] as const) {
  const out = await normalizeForDrive(await make(w, h));
  const longest = Math.max(out.width, out.height);
  expect(`${label} ${w}×${h} → ด้านยาวสุด 1920`,
    longest === 1920, `ได้ ${out.width}×${out.height}`);
}

// ── ๒. ของจริง: อัปขึ้น Drive แล้ววัดจากไฟล์ที่โหลดกลับมา ──
if (!config.googleDrive.enabled) {
  console.log("(ยังไม่ได้ตั้งค่า Drive — ข้ามการทดสอบอัปจริง)\n");
} else {
  const person = (await db.select({ id: staff.id, f: staff.firstName, l: staff.lastName }).from(staff).limit(1))[0]!;
  const kind = (await db.select({ id: recordKinds.id }).from(recordKinds).limit(1))[0]!;

  const recordId = await createRecord({
    staffId: person.id, kindId: kind.id, title: "[IMG] ทดสอบขนาดภาพบนไดรฟ์",
    organizer: null, venue: null, startDate: "2026-02-10", endDate: null, hours: null,
  });

  const source = await make(760, 500);
  const stored = await storeRecordFile(recordId, "small.jpg", source);
  const uploaded = await uploadRecordImage({
    fiscalYear: 2569, recordType: "development", staffId: person.id,
    firstName: person.f, lastName: person.l, eventName: null, startDate: "2026-02-10",
    title: "[IMG] ทดสอบขนาดภาพบนไดรฟ์", code: "IMGT",
    originalFilename: "small.jpg", mimeType: "image/jpeg", data: source,
  });

  if (!uploaded) {
    expect("อัปขึ้น Drive ได้", false, "uploadRecordImage คืน undefined");
  } else {
    await setRecordDriveFile({
      recordId, driveFileId: uploaded.fileId,
      driveViewUrl: uploaded.webViewLink, imageFilename: uploaded.filename,
    });

    const size = await driveSize(uploaded.fileId);
    expect("ไฟล์บน Drive กว้าง 1920 จริง (โหลดกลับมาวัด)",
      size?.w === 1920, size ? `${size.w}×${size.h}` : "โหลดไม่ได้");
    expect("ชื่อไฟล์ลงท้าย .jpg ตามรูปแบบที่อัปจริง",
      uploaded.filename.endsWith(".jpg"), uploaded.filename);

    // ── ๓. ทิ้งไฟล์บนดิสก์หลังอัปสำเร็จ ──────────────────────
    expect("ก่อนทิ้ง: ไฟล์ยังอยู่บนดิสก์", existsSync(stored.storagePath), stored.storagePath);
    await discardLocalCopy(recordId, stored.storagePath);
    expect("หลังทิ้ง: ไฟล์หายจากดิสก์", !existsSync(stored.storagePath), "ลบแล้ว");

    const [row] = await db.select({ p: teacherRecords.imageStoragePath, d: teacherRecords.driveFileId })
      .from(teacherRecords).where(eq(teacherRecords.id, recordId));
    expect("ล้างที่อยู่ไฟล์ในฐานข้อมูลด้วย", row?.p === null, String(row?.p));
    expect("แต่ยังชี้ไปไฟล์บน Drive ได้", Boolean(row?.d), String(row?.d));

    await removeRecordWithFile(recordId);
  }
}

await db.delete(teacherRecords).where(like(teacherRecords.title, "[IMG]%"));

for (const { name, ok, detail } of results) {
  console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
if (failed > 0) process.exitCode = 1;
await closeDb();
