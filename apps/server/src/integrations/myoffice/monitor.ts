import { config } from "../../config.js";
import {
  hasSeededSource,
  markSourceSeeded,
  listPendingDocuments,
  markDocumentsNotified,
  recordDocuments,
  recordSystemMessage,
} from "../../db/repo.js";
import { noticeChannel, resolveAgentForChannel } from "../../db/routes.js";
import { buildDocumentSummary } from "./format.js";
import { notifyAlert, notifyNewDocuments } from "../../discord/notify.js";
import { createMyOfficeClient } from "./client.js";
import type { ParsedDocument } from "./parser.js";
import {
  findCategory,
  MYOFFICE_SOURCES,
  parseArchive,
  parsePendingBadges,
  parseInbox,
  type MyOfficeSource,
} from "./parser.js";

export interface CheckResult {
  source: MyOfficeSource;
  label: string;
  found: number;
  isNew: number;
  seeded: boolean;
}

/**
 * ตรวจแฟ้มรับทั้งหมดหนึ่งรอบ
 *
 * รันครั้งแรกของแต่ละแฟ้มจะบันทึกทุกฉบับแบบเงียบ (ไม่แจ้งเตือน)
 * เพราะของที่มีอยู่แล้วไม่ใช่ "ของใหม่" สำหรับผู้ใช้ — แจ้งย้อนหลังทั้งกระดานมีแต่รบกวน
 */
export async function checkMyOffice(): Promise<CheckResult[]> {
  const client = createMyOfficeClient();
  const results: CheckResult[] = [];

  // รหัสบุคคลใช้ประกอบ URL ของหน้าเข้าใหม่ — อ่านจากหน้าแรกแทนการฝังเลขไว้
  const home = await client.fetchPage("/");
  const category = findCategory(home);

  // ป้าย "เอกสารรอดำเนินการ" บอกว่าประเภทไหนมีของค้างกี่เรื่อง
  // ใช้ข้ามการดึงหน้าที่ไม่มีของ และใช้เทียบว่าตัวแยกข้อมูลยังทำงานถูกอยู่ไหม
  const badges = parsePendingBadges(home);

  for (const source of Object.keys(MYOFFICE_SOURCES) as MyOfficeSource[]) {
    const meta = MYOFFICE_SOURCES[source];
    const parsed: ParsedDocument[] = [];
    const badgeCount = badges[source];

    // 1) หน้า "เข้าใหม่" — หนังสือมาถึงที่นี่ก่อน จึงเป็นสัญญาณหลัก
    //    (อ่านอย่างเดียว ไม่แตะปุ่มลงทะเบียนรับ)
    if (category && badgeCount !== 0) {
      const inboxHtml = await client.fetchPage(
        meta.inboxPath.replace("{category}", category),
      );
      const inboxDocs = parseInbox(source, inboxHtml, config.myoffice.baseUrl);
      parsed.push(...inboxDocs);

      // ป้ายบอกว่ามีของค้าง แต่แยกข้อมูลไม่ได้เลย = ตัวแยกข้อมูลพัง
      // ต้องดังพอให้รู้ตัว ไม่ใช่เงียบแล้วปล่อยหนังสือหลุด
      if (badgeCount !== undefined && badgeCount > 0 && inboxDocs.length === 0) {
        const warning =
          `⚠️ ${meta.label}: หน้าแรกบอกว่ามี ${badgeCount} เรื่องรอดำเนินการ ` +
          `แต่ระบบแยกข้อมูลไม่ได้เลย — โครงหน้าเว็บอาจเปลี่ยน ต้องแก้ตัวแยกข้อมูล`;
        console.error(`[scout] ${warning}`);
        await notifyAlert(warning).catch(() => undefined);
      }
    }

    // 2) แฟ้มรับ — ตัวสำรอง จับของที่ผู้ใช้กดรับไปตอนระบบเราไม่ได้รัน
    //    (tkk1 ไม่มี เพราะแฟ้มของมันคือบันทึกที่เราส่งออก ไม่ใช่ที่ส่งเข้ามา)
    if (meta.archivePath) {
      const archiveHtml = await client.fetchPage(
        meta.archivePath.replace("{category}", category ?? ""),
      );
      parsed.push(...parseArchive(source, archiveHtml, config.myoffice.baseUrl));
    }

    // ฉบับเดียวกันอาจโผล่ทั้งสองหน้า — ตัดซ้ำด้วย externalId ก่อนบันทึก
    const unique = [
      ...new Map(parsed.map((doc) => [doc.externalId, doc])).values(),
    ];

    // ครั้งแรกที่ตรวจแฟ้มนี้ = บันทึกเงียบ ๆ ของที่มีอยู่แล้วไม่ใช่ "ของใหม่"
    const seeded = !(await hasSeededSource(source));
    const inserted = await recordDocuments(unique, { silent: seeded });
    if (seeded) await markSourceSeeded(source);

    results.push({
      source,
      label: meta.label,
      found: unique.length,
      isNew: seeded ? 0 : inserted.length,
      seeded,
    });
  }

  // แจ้งจาก "รายการที่ยังไม่ได้แจ้ง" ไม่ใช่จากผลรอบนี้อย่างเดียว
  // ทำให้ของที่แจ้งไม่สำเร็จรอบก่อน (เช่น Discord ล่ม) ถูกแจ้งซ้ำในรอบถัดไป
  const pending = await listPendingDocuments();
  if (pending.length > 0) {
    // โพสต์ข้อความดิบ (ไม่เรียกโมเดล จึงไม่มีค่าใช้จ่ายและไม่มีทางพิมพ์ผิด)
    const notices = await notifyNewDocuments(pending);

    // ทำเครื่องหมายเฉพาะฉบับที่ส่งถึงจริง ที่เหลือปล่อยค้างไว้ให้รอบหน้าลองใหม่
    await markDocumentsNotified(notices.map((notice) => notice.docId));

    /*
     * บันทึกสรุปของ **ฉบับนั้นฉบับเดียว** เป็นบริบทของเธรดนั้น เพื่อให้ถามต่อได้
     *
     * ผูกกับเธรดจึงไม่ปนกับเรื่องอื่น — และเธรดเป็นของฉบับเดียวแล้ว ถ้าใส่สรุปทั้งรอบ
     * เอเจ้นท์จะเห็นหนังสือฉบับอื่นปนมาแล้วเดาผิดว่ากำลังคุยเรื่องไหน
     *
     * เจ้าของบันทึกคือเอเจ้นท์ที่รับงานจากห้องแจ้งหนังสือ ตัวอื่นที่ถูก @ เข้ามาในเธรด
     * ก็ยังเห็น เพราะประวัติของเพื่อนร่วมทีมในเธรดเดียวกันถูกแนบให้ด้วย (runtime.ts)
     */
    const owner = await resolveAgentForChannel(await noticeChannel());
    for (const notice of notices) {
      const doc = pending.find((row) => row.id === notice.docId);
      if (!notice.threadId || !doc) continue;
      await recordSystemMessage({
        sourceRef: notice.threadId,
        agentId: owner,
        input: "[ระบบแจ้งอัตโนมัติ] พบหนังสือใหม่ใน MyOffice",
        result: buildDocumentSummary([doc]),
      }).catch(() => undefined);
    }
  }

  return results;
}
