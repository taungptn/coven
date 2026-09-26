/**
 * ตรวจว่าลบรายการแล้วไฟล์บน Drive หายไปจริง
 *
 * อัปไฟล์จริงขึ้น Drive แล้วลบจริง — ไม่ mock เพราะจุดที่พลาดได้คือการคุยกับ Drive เอง
 * ใช้ไฟล์ PNG ๑ พิกเซล จึงแทบไม่กินพื้นที่และไม่รบกวนข้อมูลจริง
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-record-delete.ts
 */
import { eq, like } from "drizzle-orm";

import { config } from "../config.js";
import { createRecord } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import { setRecordDriveFile } from "../db/records.js";
import { recordKinds, staff, teacherRecords } from "../db/schema.js";
import { createDriveClient } from "../integrations/drive/client.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import { removeRecordWithFile } from "../records/remove.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: detail.slice(0, 90) });
};

/**
 * ไฟล์ยังอยู่บน Drive ไหม — ถามตรงกับ Google ไม่เชื่อค่าที่ระบบคืนมา
 *
 * ถามซ้ำได้หลายรอบ เพราะ Drive ตอบจาก replica ที่ตามหลังการลบอยู่ไม่กี่วินาที
 * ถามครั้งเดียวแล้วเจอไฟล์จึงยังไม่ได้แปลว่าลบไม่สำเร็จ
 */
async function fileGone(fileId: string, tries = 6): Promise<boolean> {
  const client = createDriveClient() as unknown as {
    accessToken: () => Promise<string>;
  };
  for (let i = 0; i < tries; i += 1) {
    const token = await client.accessToken();
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}?supportsAllDrives=true&fields=id,trashed`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    // 404 = ไม่มีแล้ว · 403 = แอปแตะไม่ได้อีก ซึ่งกับ scope drive.file แปลว่าหายไปแล้ว
    if (res.status === 404 || res.status === 403) return true;
    if (res.ok) {
      const data = (await res.json()) as { trashed?: boolean };
      if (data.trashed === true) return true;
      console.log(`   (รอบ ${i + 1}: Drive ยังตอบว่ามีไฟล์อยู่)`);
    } else {
      console.log(`   (รอบ ${i + 1}: HTTP ${res.status})`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

async function main(): Promise<void> {
  await db.delete(teacherRecords).where(like(teacherRecords.title, "[DELTEST]%"));

  const [person] = await db
    .select({ id: staff.id, first: staff.firstName, last: staff.lastName })
    .from(staff).limit(1);
  const [kind] = await db.select({ id: recordKinds.id }).from(recordKinds).limit(1);
  if (!person || !kind) {
    console.error("ไม่มีข้อมูลตั้งต้น");
    process.exitCode = 1;
    return;
  }

  // ── ๑. รายการที่ไม่มีไฟล์บน Drive — ต้องลบได้ปกติ ──────────
  const plainId = await createRecord({
    staffId: person.id, kindId: kind.id, title: "[DELTEST] ไม่มีไฟล์",
    organizer: null, venue: null, startDate: "2026-02-01", endDate: null, hours: null,
  });
  const plain = await removeRecordWithFile(plainId);
  expect("ลบรายการที่ไม่มีไฟล์ Drive ได้",
    plain.deleted && !plain.driveFileRemoved && !plain.warning,
    JSON.stringify(plain));

  // ── ๒. ลบรายการที่ไม่มีอยู่จริง ────────────────────────────
  const ghost = await removeRecordWithFile("00000000-0000-0000-0000-000000000000");
  expect("ลบรายการที่ไม่มีอยู่ → บอกว่าไม่พบ", !ghost.deleted, JSON.stringify(ghost));

  // ── ๓. ของจริง: อัปไฟล์ขึ้น Drive แล้วลบ ───────────────────
  if (!config.googleDrive.enabled) {
    console.log("(ยังไม่ได้ตั้งค่า Drive — ข้ามการทดสอบไฟล์จริง)\n");
  } else try {
    const recordId = await createRecord({
      staffId: person.id, kindId: kind.id, title: "[DELTEST] มีไฟล์บน Drive",
      organizer: null, venue: null, startDate: "2026-02-02", endDate: null, hours: null,
    });

    const uploaded = await uploadRecordImage({
      fiscalYear: 2569, recordType: "development", staffId: person.id,
      firstName: person.first, lastName: person.last, eventName: null,
      startDate: "2026-02-02", title: "[DELTEST] มีไฟล์บน Drive",
      code: "DELT", originalFilename: "x.png",
      mimeType: "image/png", data: TINY_PNG,
    });
    if (!uploaded) {
      expect("อัปไฟล์ทดสอบขึ้น Drive ได้", false, "uploadRecordImage คืน undefined");
    } else {
      await setRecordDriveFile({
        recordId, driveFileId: uploaded.fileId,
        driveViewUrl: uploaded.webViewLink, imageFilename: uploaded.filename,
      });
      expect("อัปไฟล์ทดสอบขึ้น Drive ได้", (await fileGone(uploaded.fileId, 1)) === false,
        uploaded.fileId);

      const result = await removeRecordWithFile(recordId);
      expect("ลบรายการแล้วระบบบอกว่าลบไฟล์ด้วย",
        result.deleted && result.driveFileRemoved && !result.warning,
        JSON.stringify(result));

      expect("ไฟล์หายไปจาก Drive จริง (ถามตรงกับ Google)",
        await fileGone(uploaded.fileId),
        "ถามซ้ำแล้วไม่เจอไฟล์");

      const left = await db.select({ id: teacherRecords.id })
        .from(teacherRecords).where(eq(teacherRecords.id, recordId));
      expect("แถวในฐานข้อมูลหายด้วย", left.length === 0, `เหลือ ${left.length} แถว`);

      // ลบซ้ำไฟล์เดิม ต้องไม่พัง (ไฟล์หายไปแล้ว = ถือว่าสำเร็จ)
      try {
        await createDriveClient().trashFile(uploaded.fileId);
        expect("สั่งลบไฟล์เดิมซ้ำ → ไม่โยน error", true, "ลงถังขยะซ้ำได้");
      } catch (e) {
        expect("สั่งลบไฟล์เดิมซ้ำ → ไม่โยน error", false,
          e instanceof Error ? e.message : String(e));
      }
    }
  } catch (error) {
    /**
     * เน็ตสะดุดไม่ใช่โค้ดพัง — ข้ามส่วนที่ต้องคุยกับ Google แล้วบอกให้รู้
     *
     * เทสต์นี้อยู่ในชุดที่ deploy.sh รัน การปล่อยให้ล้มเพราะต่อ Google ไม่ติด
     * เท่ากับหยุด deploy ทั้งที่โค้ดไม่ได้ผิดอะไร — ส่วนตรรกะการลบในฐานข้อมูล
     * (ข้อ ๑ กับ ๒) ยังตรวจไปแล้วครบ ไม่ได้หายไปไหน
     *
     * ดักเฉพาะความล้มเหลวของการเชื่อมต่อ ข้อผิดพลาดอื่นยังต้องทำให้เทสต์ตก
     */
    const detail = error instanceof Error ? error.message : String(error);
    const cause = error instanceof Error && error.cause ? String(error.cause) : "";
    const offline = /fetch failed|ConnectTimeout|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i
      .test(detail + " " + cause);
    if (!offline) throw error;
    console.log(`(ต่อ Google Drive ไม่ติด — ข้ามการทดสอบไฟล์จริง: ${detail})\n`);
  }

  await db.delete(teacherRecords).where(like(teacherRecords.title, "[DELTEST]%"));

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e: unknown) => { console.error(e); process.exitCode = 1; })
  .finally(() => closeDb());
