/**
 * แปลงเลขไทยที่ค้างอยู่ในฐานข้อมูลให้เป็นเลขอารบิก — ของเก่าที่บันทึกไว้ก่อนมีกฎนี้
 *
 *   # ดูก่อนว่าจะแก้อะไร (ไม่แตะอะไรเลย)
 *   pnpm --filter @coven/server exec tsx src/dev/backfill-thai-digits.ts
 *
 *   # ลงมือจริง
 *   pnpm --filter @coven/server exec tsx src/dev/backfill-thai-digits.ts --apply
 *
 * **ไม่ใช่ UPDATE ตรง ๆ ทั้งหมด** — ชื่องาน ชื่อหน่วยงาน แท็ก และชนิดกิจกรรม
 * มี unique index อยู่ แปลงแล้วอาจไปชนกับตัวที่เป็นเลขอารบิกอยู่แล้ว
 * ("ครั้งที่ ๗๒" → "ครั้งที่ 72" ที่มีอยู่แล้ว) ซึ่งคือสองแถวที่ควรเป็นแถวเดียว
 * จึงเรียกผ่าน rename* ของ db/taxonomy.ts ที่ผสานให้และย้ายโฟลเดอร์บน Drive ตาม
 *
 * ส่วนตารางผลงานไม่มี unique index บนช่องข้อความ จึง UPDATE ได้ตรง ๆ
 */
import { eq, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { teacherRecords, events, organizers, tags, recordKinds } from "../db/schema.js";
import {
  renameEvent,
  renameKind,
  renameOrganizer,
  renameTag,
} from "../db/taxonomy.js";
import { arabicDigits } from "../db/text.js";
import { syncEventFolder } from "../records/folder-sync.js";

const apply = process.argv.includes("--apply");
const THAI = /[๐-๙]/;

/** ช่องข้อความในตารางผลงานที่ต้องแปลง — ไม่มี unique index จึงเขียนทับได้เลย */
const RECORD_FIELDS = [
  ["title", teacherRecords.title],
  ["organizer", teacherRecords.organizer],
  ["venue", teacherRecords.venue],
  ["dateText", teacherRecords.dateText],
  ["nameOnCertificate", teacherRecords.nameOnCertificate],
] as const;

async function main(): Promise<void> {
  let changes = 0;

  console.log("── ตารางผลงาน ──");
  const rows = await db
    .select({
      id: teacherRecords.id,
      title: teacherRecords.title,
      organizer: teacherRecords.organizer,
      venue: teacherRecords.venue,
      dateText: teacherRecords.dateText,
      nameOnCertificate: teacherRecords.nameOnCertificate,
    })
    .from(teacherRecords);

  for (const row of rows) {
    const patch: Record<string, string> = {};
    for (const [key] of RECORD_FIELDS) {
      const value = row[key];
      if (typeof value !== "string" || !THAI.test(value)) continue;
      patch[key] = arabicDigits(value);
      console.log(`  ${row.id.slice(0, 8)} ${key}\n    "${value}"\n    → "${patch[key]}"`);
      changes++;
    }
    if (apply && Object.keys(patch).length > 0) {
      await db
        .update(teacherRecords)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(teacherRecords.id, row.id));
    }
  }

  /**
   * สี่บัญชีนี้ผ่าน rename* เสมอ เพราะแต่ละตัวมี unique index และ rename*
   * รู้วิธีผสานเมื่อชื่อใหม่ไปชนของเดิม — เขียน UPDATE เองจะได้ error
   * แล้วของครึ่งหนึ่งค้างเป็นเลขไทยต่อไปโดยไม่มีใครรู้
   */
  const buckets = [
    { label: "ชื่องาน", table: events, rename: renameEvent, isEvent: true },
    { label: "หน่วยงาน", table: organizers, rename: renameOrganizer, isEvent: false },
    { label: "แท็ก", table: tags, rename: renameTag, isEvent: false },
    { label: "ชนิดกิจกรรม", table: recordKinds, rename: renameKind, isEvent: false },
  ] as const;

  for (const bucket of buckets) {
    console.log(`\n── ${bucket.label} ──`);
    const items = await db
      .select({ id: bucket.table.id, name: bucket.table.name })
      .from(bucket.table)
      .where(sql`${bucket.table.name} ~ '[๐-๙]'`);

    for (const item of items) {
      const next = arabicDigits(item.name);
      console.log(`  ${item.id}\n    "${item.name}"\n    → "${next}"`);
      changes++;
      if (!apply) continue;

      const result = await bucket.rename(item.id, next);
      if (!result.ok) {
        console.log("    ❌ เปลี่ยนชื่อไม่สำเร็จ");
        continue;
      }
      if (result.merged) console.log(`    🔗 ผสานเข้ากับของเดิม ย้าย ${result.moved} รายการ`);
      // ชื่องานคือชื่อโฟลเดอร์ของหมวดรางวัล เปลี่ยนแล้วไฟล์ต้องย้ายตาม
      if (bucket.isEvent && result.survivorId !== undefined) {
        await syncEventFolder(result.survivorId);
      }
    }
  }

  console.log(
    changes === 0
      ? "\n✅ ไม่มีเลขไทยค้างอยู่แล้ว"
      : apply
        ? `\n✅ แก้ไป ${changes} จุด`
        : `\nพบ ${changes} จุด — ยังไม่ได้แตะอะไรเลย พอใจแล้วสั่งซ้ำโดยเติม --apply`,
  );
}

main()
  .catch((error: unknown) => {
    console.error("แปลงเลขไทยไม่สำเร็จ:", error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
