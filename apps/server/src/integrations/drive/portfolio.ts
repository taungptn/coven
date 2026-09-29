import { extname } from "node:path";

import {
  halfLabel,
  halfOf,
  markPortfolioFileUploaded,
  pendingPortfolioUploads,
} from "../../db/portfolio.js";
import { getSetting, setSetting } from "../../db/settings.js";
import { config } from "../../config.js";
import { isImageMime, readStoredFile, sanitizeFilename } from "../../storage/files.js";
import { normalizeForDrive } from "../../storage/images.js";
import { fiscalYearFolderName } from "./folders.js";
import { getDriveClient } from "./client.js";

/**
 * รูปของพอร์ตงานบน Drive
 *
 *   (ราก Shared Drive)/
 *     เกียรติบัตรครู/                          ← แชร์ลิงก์ให้ครูทุกคน (folders.ts)
 *     พอร์ตงานของฉัน/                          ← ไฟล์นี้ · ไม่แชร์
 *       ปีงบประมาณ 2570/
 *         ครึ่งปีแรก (1 ต.ค.–31 มี.ค.)/
 *           20261003-พานักเรียนแข่งหุ่นยนต์-a1b2c3d4.jpeg
 *         ครึ่งปีหลัง (1 เม.ย.–30 ก.ย.)/
 *
 * แยกตามครึ่งปีงบตามที่เจ้าของระบบสั่ง — รอบประเมินตัดทีละครึ่งปี เปิดโฟลเดอร์เดียวได้รูปทั้งรอบ
 *
 * ⚠ **ห้ามเรียก shareWithLinkViewer กับโฟลเดอร์นี้หรือลูกของมัน**
 * คลังภาพของครูเปิดได้เพราะแชร์ลิงก์ไว้ที่โฟลเดอร์ชั้นบน โฟลเดอร์นี้ไม่แชร์ จึงเห็นได้
 * เฉพาะ *สมาชิกของ Shared Drive* — เป็นข้อมูลส่วนตัวของเจ้าของระบบ ไม่ใช่ของโรงเรียน
 */
const PORTFOLIO_ROOT_NAME = "พอร์ตงานของฉัน";

const SETTING_KEY = "drive.portfolio_root_id";

let portfolioRootId: string | undefined;

/** id ของโฟลเดอร์พอร์ตงาน — จำไว้ในฐานข้อมูลแบบคลังภาพ ไม่ค้นจากชื่อซ้ำทุกครั้ง */
export async function ensurePortfolioRoot(): Promise<string | undefined> {
  if (portfolioRootId) return portfolioRootId;

  const saved = await getSetting(SETTING_KEY).catch(() => undefined);
  if (saved) {
    portfolioRootId = saved;
    return saved;
  }

  const client = getDriveClient();
  const driveId = config.googleDrive.folderId;
  if (!client || !driveId) return undefined;

  const id = await client.ensureFolder(driveId, PORTFOLIO_ROOT_NAME);
  await setSetting(SETTING_KEY, id).catch((error: unknown) =>
    console.error("[drive] จำ id พอร์ตงานไม่สำเร็จ (จะค้นใหม่รอบหน้า):", error),
  );
  portfolioRootId = id;
  return id;
}

/**
 * ชื่อไฟล์บน Drive — วันที่นำหน้าให้เรียงตามเวลาเองเวลาเปิดดูในโฟลเดอร์
 * ต่อด้วยชื่อเรื่องให้รู้ว่ารูปอะไรโดยไม่ต้องเปิด และรหัสไฟล์กันชื่อชนกัน
 */
export function portfolioFilename(args: {
  happenedOn: string;
  title: string;
  fileId: string;
  extension: string;
}): string {
  const title = sanitizeFilename(args.title).replace(/\s+/g, "").slice(0, 40) || "ผลงาน";
  return `${args.happenedOn.replace(/-/g, "")}-${title}-${args.fileId.slice(0, 8)}${args.extension}`;
}

let syncing: Promise<number> | undefined;

/**
 * อัปไฟล์ที่ยังไม่ขึ้น Drive — เรียกหลังจดทุกครั้ง ของที่ค้างจากรอบก่อนจึงตามขึ้นไปเอง
 *
 * ไม่ให้ผู้จดรอ: ผู้เรียก fire-and-forget แล้วตอบผู้ใช้ทันที ไฟล์ต้นฉบับอยู่บนดิสก์อยู่แล้ว
 * การขึ้น Drive ช้าหรือล้มจึงไม่ทำให้ของหาย แค่ `/พอร์ต` ยังขึ้น ⚠ จนกว่าจะอัปได้
 *
 * กันรันซ้อน — จดสองรายการติดกันจะได้ไม่อัปไฟล์เดียวกันสองรอบ
 */
export function syncPortfolioUploads(): Promise<number> {
  syncing ??= runSync().finally(() => {
    syncing = undefined;
  });
  return syncing;
}

async function runSync(): Promise<number> {
  const client = getDriveClient();
  const rootId = await ensurePortfolioRoot();
  if (!client || !rootId) return 0;

  let uploaded = 0;
  for (const file of await pendingPortfolioUploads()) {
    try {
      const period = halfOf(file.happenedOn);
      const yearFolder = await client.ensureFolder(
        rootId,
        fiscalYearFolderName(period.fiscalYear),
      );
      const halfFolder = await client.ensureFolder(yearFolder, halfLabel(period.half));

      let data = await readStoredFile(file.storagePath);
      let mimeType = file.mimeType;
      // ย่อเฉพาะรูป — PDF หรือเอกสารอัปตามต้นฉบับ · ย่อไม่ได้ก็อัปต้นฉบับ ดีกว่าไม่มีรูป
      if (isImageMime(mimeType)) {
        try {
          const normalized = await normalizeForDrive(data);
          data = normalized.data;
          mimeType = normalized.mimeType;
        } catch (error) {
          console.warn(`[drive] ย่อรูปพอร์ตงานไม่ได้ อัปต้นฉบับแทน (${mimeType}):`, error);
        }
      }

      const extension =
        mimeType === "image/jpeg" ? ".jpeg" : extname(file.filename) || "";
      const result = await client.uploadFile({
        folderId: halfFolder,
        filename: portfolioFilename({
          happenedOn: file.happenedOn,
          title: file.title,
          fileId: file.id,
          extension,
        }),
        mimeType,
        data,
      });
      await markPortfolioFileUploaded(file.id, result.fileId, result.webViewLink);
      uploaded += 1;
    } catch (error) {
      // ไฟล์นี้ล้มก็ไปไฟล์ต่อไป — รอบหน้าที่จดจะลองใหม่เอง
      console.error(`[drive] อัปรูปพอร์ตงาน ${file.id} ไม่สำเร็จ:`, error);
    }
  }
  return uploaded;
}
