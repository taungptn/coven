/**
 * กวาดไฟล์ที่ไม่มีรายการเป็นเจ้าของออกจากคลังภาพบน Drive
 *
 *   # ดูก่อนว่าจะลบอะไร (ไม่แตะอะไรเลย)
 *   pnpm --filter @coven/server exec tsx src/dev/sweep-drive-orphans.ts
 *
 *   # ลงมือจริง
 *   pnpm --filter @coven/server exec tsx src/dev/sweep-drive-orphans.ts --apply
 *
 * ที่มา: ลบรายการจากหน้า dashboard แล้วไฟล์ยังค้างบน Drive เพราะระบบเคยจด id
 * ไว้แค่ภาพหลัก ส่วนภาพเพิ่มเติมกับสำเนาภาพเต็มไม่เคยถูกจด (แก้ไปแล้วที่ 0027
 * แต่ของเก่ายังค้าง) และเจ้าของระบบลบเองไม่ได้ เพราะไฟล์เป็นของ service account
 *
 * **สำเนา "-เต็มภาพ" ของรายการที่ยังอยู่ ไม่ใช่ขยะ** ต่อให้ยังไม่มี id ในฐานข้อมูล
 * — มันคือภาพต้นฉบับของใบที่ตัดกรอบแล้ว ลบทิ้งคือทิ้งทางย้อนกลับของใบนั้นไปเลย
 * สคริปต์นี้จึงจับคู่มันกลับเข้าฐานข้อมูลให้แทน ไม่ลบ
 */
import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { teacherRecords } from "../db/schema.js";
import { getDriveClient } from "../integrations/drive/client.js";
import { ensureGalleryRoot } from "../integrations/drive/folders.js";

const FOLDER_MIME = "application/vnd.google-apps.folder";
const FULL_SUFFIX = "-เต็มภาพ";

const apply = process.argv.includes("--apply");

/** ชื่อไฟล์ของสำเนาภาพเต็ม → ชื่อไฟล์ของใบหลักที่มันคู่กัน */
function baseNameOfFullCopy(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  const stem = dot === -1 ? name : name.slice(0, dot);
  const extension = dot === -1 ? "" : name.slice(dot);
  return stem.endsWith(FULL_SUFFIX)
    ? stem.slice(0, -FULL_SUFFIX.length) + extension
    : undefined;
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
      imageFilename: teacherRecords.imageFilename,
      extraImageFilename: teacherRecords.extraImageFilename,
    })
    .from(teacherRecords);

  const known = new Set<string>();
  /** ชื่อไฟล์ของใบหลัก → รายการที่เป็นเจ้าของ ใช้จับคู่สำเนาภาพเต็มกลับเข้าฐาน */
  const byFilename = new Map<string, string>();
  for (const row of rows) {
    for (const id of [row.driveFileId, row.extraDriveFileId, row.fullDriveFileId]) {
      if (id) known.add(id);
    }
    for (const name of [row.imageFilename, row.extraImageFilename]) {
      if (name) byFilename.set(name, row.id);
    }
  }

  console.log(`รายการในฐานข้อมูล ${rows.length} ใบ · ไฟล์ที่รู้จัก ${known.size} ไฟล์\n`);

  // เดินทั้งคลังแบบไล่ชั้น ไม่ใช้ค้นทั้งไดรฟ์ — ขอบเขตชัด ไม่เผลอแตะของนอกคลัง
  const files: { id: string; name: string; path: string }[] = [];
  const walk = async (folderId: string, path: string): Promise<void> => {
    for (const item of await client.listChildren(folderId)) {
      if (item.mimeType === FOLDER_MIME) await walk(item.id, `${path}/${item.name}`);
      else files.push({ id: item.id, name: item.name, path });
    }
  };
  await walk(root, "");

  const orphans: typeof files = [];
  const adoptable: { file: (typeof files)[number]; recordId: string }[] = [];

  for (const file of files) {
    if (known.has(file.id)) continue;

    const base = baseNameOfFullCopy(file.name);
    const owner = base ? byFilename.get(base) : undefined;
    if (owner) adoptable.push({ file, recordId: owner });
    else orphans.push(file);
  }

  console.log(`ไฟล์ในคลังทั้งหมด ${files.length} ไฟล์`);
  console.log(`  • มีเจ้าของอยู่แล้ว ${files.length - orphans.length - adoptable.length}`);
  console.log(`  • สำเนาภาพเต็มที่ยังไม่ได้จด id ${adoptable.length} (จะจดกลับเข้าฐาน ไม่ลบ)`);
  console.log(`  • ไม่มีรายการเป็นเจ้าของ ${orphans.length} (จะลบ)\n`);

  for (const { file, recordId } of adoptable) {
    console.log(`  จด  ${file.path}/${file.name}  →  ${recordId.slice(0, 8)}`);
  }
  for (const file of orphans) {
    console.log(`  ลบ  ${file.path}/${file.name}`);
  }

  if (!apply) {
    console.log("\nยังไม่ได้แตะอะไรเลย — พอใจแล้วสั่งซ้ำโดยเติม --apply");
    return;
  }

  for (const { file, recordId } of adoptable) {
    await db
      .update(teacherRecords)
      .set({ fullDriveFileId: file.id })
      .where(eq(teacherRecords.id, recordId));
  }
  if (adoptable.length > 0) console.log(`\n✅ จดสำเนาภาพเต็ม ${adoptable.length} ไฟล์กลับเข้าฐานแล้ว`);

  let removed = 0;
  for (const file of orphans) {
    await client
      .trashFile(file.id)
      .then(() => { removed++; })
      .catch((error: unknown) => console.error(`❌ ลบ ${file.name} ไม่สำเร็จ:`, error));
  }
  console.log(`✅ ลบไฟล์กำพร้า ${removed} จาก ${orphans.length} ไฟล์`);
}

main()
  .catch((error: unknown) => {
    console.error("กวาดไฟล์ไม่สำเร็จ:", error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
