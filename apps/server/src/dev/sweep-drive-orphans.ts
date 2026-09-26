/**
 * กวาดไฟล์ที่ไม่มีรายการเป็นเจ้าของ และสำเนาภาพเต็มของเก่า ออกจากคลังภาพบน Drive
 *
 *   # ดูก่อนว่าจะลบอะไร (ไม่แตะอะไรเลย)
 *   pnpm --filter @coven/server exec tsx src/dev/sweep-drive-orphans.ts
 *
 *   # ลงมือจริง
 *   pnpm --filter @coven/server exec tsx src/dev/sweep-drive-orphans.ts --apply
 *
 * ที่มา: ลบรายการจากหน้า dashboard แล้วไฟล์ยังค้างบน Drive เพราะระบบเคยจด id
 * ไว้แค่ภาพหลัก ส่วนภาพเพิ่มเติมไม่เคยถูกจด (แก้ไปแล้วที่ 0027 แต่ของเก่ายังค้าง)
 * และเจ้าของระบบลบเองไม่ได้ เพราะไฟล์เป็นของ service account
 *
 * **สำเนา "-เต็มภาพ" กลายเป็นขยะแล้ว** ตอนที่ยังตัดกรอบใบให้ มันคือทางย้อนกลับ
 * เมื่อตัดพลาด สคริปต์นี้จึงเคยจับคู่มันกลับเข้าฐานแทนที่จะลบ — พอถอดระบบตัดกรอบ
 * ออก ไฟล์ที่เก็บก็เป็นภาพเต็มอยู่แล้วทุกใบ สำเนาจึงซ้ำกับใบจริงเฉย ๆ
 * และเป็นต้นเหตุที่คนเปิดคลังแล้วสับสนว่าไฟล์ไหนของจริง
 */
import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { teacherRecords } from "../db/schema.js";
import { getDriveClient } from "../integrations/drive/client.js";
import { ensureGalleryRoot } from "../integrations/drive/folders.js";

const FOLDER_MIME = "application/vnd.google-apps.folder";
const FULL_SUFFIX = "-เต็มภาพ";
/** โฟลเดอร์ย่อยที่เคยใช้เก็บสำเนาภาพเต็ม — ทั้งโฟลเดอร์เป็นของเก่าที่ไม่ใช้แล้ว */
const ORIGINALS_FOLDER = "ภาพเต็มก่อนตัดกรอบ";

const apply = process.argv.includes("--apply");

function isFullCopyName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return (dot === -1 ? name : name.slice(0, dot)).endsWith(FULL_SUFFIX);
}

async function main(): Promise<void> {
  const client = getDriveClient();
  const root = await ensureGalleryRoot();
  if (!client || !root) {
    console.error("ยังไม่ได้ตั้งค่า Drive");
    process.exitCode = 1;
    return;
  }

  const rows = await db
    .select({
      id: teacherRecords.id,
      driveFileId: teacherRecords.driveFileId,
      extraDriveFileId: teacherRecords.extraDriveFileId,
      fullDriveFileId: teacherRecords.fullDriveFileId,
    })
    .from(teacherRecords);

  // ไฟล์ที่ "มีเจ้าของ" นับเฉพาะภาพหลักกับภาพเสริม — สำเนาภาพเต็มที่จดไว้
  // ไม่ใช่ของที่ต้องเก็บอีกแล้ว จึงต้องเข้าคิวลบ ไม่ใช่เข้าชุดที่รอดชีวิต
  const known = new Set<string>();
  const legacyFullCopies = new Map<string, string>(); // fileId → recordId
  for (const row of rows) {
    for (const id of [row.driveFileId, row.extraDriveFileId]) {
      if (id) known.add(id);
    }
    if (row.fullDriveFileId) legacyFullCopies.set(row.fullDriveFileId, row.id);
  }

  console.log(`รายการในฐานข้อมูล ${rows.length} ใบ · ไฟล์ที่ต้องเก็บไว้ ${known.size} ไฟล์\n`);

  // เดินทั้งคลังแบบไล่ชั้น ไม่ใช้ค้นทั้งไดรฟ์ — ขอบเขตชัด ไม่เผลอแตะของนอกคลัง
  const files: { id: string; name: string; path: string; inOriginals: boolean }[] = [];
  /** โฟลเดอร์ "ภาพเต็มก่อนตัดกรอบ" ที่เจอ — ลบทั้งโฟลเดอร์ทีเดียวจบ */
  const originalsFolders: { id: string; path: string }[] = [];
  const walk = async (folderId: string, path: string, inOriginals: boolean): Promise<void> => {
    for (const item of await client.listChildren(folderId)) {
      if (item.mimeType === FOLDER_MIME) {
        const here = inOriginals || item.name === ORIGINALS_FOLDER;
        if (item.name === ORIGINALS_FOLDER) {
          originalsFolders.push({ id: item.id, path: `${path}/${item.name}` });
        }
        await walk(item.id, `${path}/${item.name}`, here);
      } else {
        files.push({ id: item.id, name: item.name, path, inOriginals });
      }
    }
  };
  await walk(root, "", false);

  const fullCopies: typeof files = [];
  const orphans: typeof files = [];
  let keep = 0;

  for (const file of files) {
    if (file.inOriginals || isFullCopyName(file.name) || legacyFullCopies.has(file.id)) {
      fullCopies.push(file);
    } else if (known.has(file.id)) {
      keep += 1;
    } else {
      orphans.push(file);
    }
  }

  console.log(`ไฟล์ในคลังทั้งหมด ${files.length} ไฟล์`);
  console.log(`  • มีเจ้าของอยู่แล้ว ${keep}`);
  console.log(`  • สำเนาภาพเต็มของเก่า ${fullCopies.length} (จะลบ — ถอดระบบตัดกรอบแล้ว)`);
  console.log(`  • ไม่มีรายการเป็นเจ้าของ ${orphans.length} (จะลบ)`);
  console.log(`  • โฟลเดอร์ "${ORIGINALS_FOLDER}" ${originalsFolders.length} โฟลเดอร์ (จะลบ)\n`);

  for (const file of [...fullCopies, ...orphans]) {
    console.log(`  ลบ  ${file.path}/${file.name}`);
  }
  for (const folder of originalsFolders) {
    console.log(`  ลบ  ${folder.path}/  (ทั้งโฟลเดอร์)`);
  }

  if (!apply) {
    console.log("\nยังไม่ได้แตะอะไรเลย — พอใจแล้วสั่งซ้ำโดยเติม --apply");
    return;
  }

  let removed = 0;
  for (const file of [...fullCopies, ...orphans]) {
    await client
      .trashFile(file.id)
      .then(() => { removed++; })
      .catch((error: unknown) => console.error(`❌ ลบ ${file.name} ไม่สำเร็จ:`, error));
  }
  for (const folder of originalsFolders) {
    await client
      .trashFile(folder.id)
      .catch((error: unknown) => console.error(`❌ ลบโฟลเดอร์ ${folder.path} ไม่สำเร็จ:`, error));
  }

  /**
   * ล้าง id ในฐานข้อมูลด้วย ไม่ใช่ลบแค่บนไดรฟ์
   *
   * ค้างไว้แล้วรอบหน้าจะพยายามลบไฟล์ที่ไม่มีอยู่แล้วซ้ำ ๆ และตอนลบรายการ
   * ก็จะขึ้นเตือนว่าลบไฟล์ไม่สำเร็จทั้งที่ไม่มีอะไรผิด
   */
  for (const recordId of new Set(legacyFullCopies.values())) {
    await db
      .update(teacherRecords)
      .set({ fullDriveFileId: null })
      .where(eq(teacherRecords.id, recordId));
  }

  console.log(
    `✅ ลบแล้ว ${removed} จาก ${fullCopies.length + orphans.length} ไฟล์` +
      ` · โฟลเดอร์ของเก่า ${originalsFolders.length} โฟลเดอร์`,
  );
}

main()
  .catch((error: unknown) => {
    console.error("กวาดไฟล์ไม่สำเร็จ:", error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
