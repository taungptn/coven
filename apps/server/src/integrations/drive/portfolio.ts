import { rm } from "node:fs/promises";
import { extname } from "node:path";

import {
  adoptSharedCopies,
  halfLabel,
  halfOf,
  localCopiesToDiscard,
  markLocalCopyRemoved,
  markPortfolioFileUploaded,
  pendingPortfolioUploads,
  portfolioDriveNames,
  portfolioFilesToName,
  setPortfolioDriveName,
} from "../../db/portfolio.js";
import { getSetting, setSetting } from "../../db/settings.js";
import { config } from "../../config.js";
import { portfolioDriveName } from "../../portfolio/naming.js";
import { fileExists, isImageMime, readStoredFile } from "../../storage/files.js";
import { normalizeForDrive } from "../../storage/images.js";
import { fiscalYearFolderName } from "./folders.js";
import { getDriveClient } from "./client.js";

/**
 * ไฟล์ของพอร์ตงานบน Drive
 *
 *   (ราก Shared Drive)/
 *     เกียรติบัตรครู/                          ← แชร์ลิงก์ให้ครูทุกคน (folders.ts)
 *     Vault/                                   ← markdown ให้ ChatGPT/Codex อ่าน (vault/) · ไม่แชร์
 *       Files/                                 ← ไฟล์นี้ · ไฟล์หลักฐานตัวจริงของพอร์ต
 *         ปีงบประมาณ 2570/
 *           ครึ่งปีแรก (1 ต.ค.–31 มี.ค.)/
 *             20261005-ปพ5-จ32201-ภาษาจีน3.pdf
 *
 * อยู่ใน Vault ตามที่เจ้าของระบบย้ายเอง — Codex ที่เปิดโฟลเดอร์ Vault บนคอมเปิดไฟล์จริงได้ด้วย
 * ไม่ใช่เห็นแค่ลิงก์เว็บที่ต้องล็อกอิน (เดิมชื่อ "พอร์ตงานของฉัน" อยู่ระดับบนสุด)
 * ระบบจำโฟลเดอร์ด้วย id — เจ้าของเปลี่ยนชื่อหรือย้ายบน Drive เองได้โดยไม่ต้องแก้โค้ด
 *
 * **ไฟล์จริงอยู่บน Drive ที่เดียว** — ขึ้น Drive และทำดัชนีแล้ว สำเนาบน VPS ถูกลบ
 * (เจ้าของระบบเลือก Drive เพื่อไม่เก็บสองที่) โฟ้ดโฟ้ดค้นจากดัชนีในฐานข้อมูล ไม่ได้ใช้ตัวไฟล์
 * ตอนต้องเปิดไฟล์จริงจึงดาวน์โหลดกลับมา (loadPortfolioFile)
 *
 * ⚠ **ห้ามเรียก shareWithLinkViewer กับโฟลเดอร์นี้หรือลูกของมัน**
 * คลังภาพของครูเปิดได้เพราะแชร์ลิงก์ไว้ที่โฟลเดอร์ชั้นบน โฟลเดอร์นี้ไม่แชร์ จึงเห็นได้
 * เฉพาะ *สมาชิกของ Shared Drive* — เป็นข้อมูลส่วนตัวของเจ้าของระบบ ไม่ใช่ของโรงเรียน
 */
export const PORTFOLIO_ROOT_NAME = "Files";

/** ที่ vault/sync.ts จำ id โฟลเดอร์ Vault ไว้ — สร้างโฟลเดอร์ใหม่ต้องอยู่ข้างใน */
const VAULT_ROOT_SETTING = "drive.vault_root_id";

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

  // Vault ยังไม่ถูกสร้าง (เครื่องใหม่ที่ยังไม่เคยเขียน vault) ก็วางไว้ระดับบนก่อน ดีกว่าอัปไม่ได้
  const parent = (await getSetting(VAULT_ROOT_SETTING).catch(() => undefined)) ?? driveId;
  const id = await client.ensureFolder(parent, PORTFOLIO_ROOT_NAME);
  await setSetting(SETTING_KEY, id).catch((error: unknown) =>
    console.error("[drive] จำ id พอร์ตงานไม่สำเร็จ (จะค้นใหม่รอบหน้า):", error),
  );
  portfolioRootId = id;
  return id;
}

/** รูปถูกแปลงเป็น jpeg ก่อนขึ้น Drive — ชนิดอื่นใช้นามสกุลเดิม */
function driveExtension(mimeType: string, filename: string): string {
  return isImageMime(mimeType) ? ".jpeg" : extname(filename) || "";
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
      // ยังไม่มีชื่อจากดัชนีก็อัปไปก่อน — syncPortfolioNames เปลี่ยนชื่อตามเมื่อดัชนีเสร็จ
      const name = portfolioDriveName({
        happenedOn: file.happenedOn,
        label: file.label,
        title: file.title,
        fileId: file.id,
        extension,
        taken: new Set((await portfolioDriveNames()).keys()),
      });
      const result = await client.uploadFile({ folderId: halfFolder, filename: name, mimeType, data });
      await markPortfolioFileUploaded(file.id, result.fileId, result.webViewLink, name);
      uploaded += 1;
    } catch (error) {
      // ไฟล์นี้ล้มก็ไปไฟล์ต่อไป — รอบหน้าที่จดจะลองใหม่เอง
      console.error(`[drive] อัปรูปพอร์ตงาน ${file.id} ไม่สำเร็จ:`, error);
    }
  }
  return uploaded;
}

/**
 * เปลี่ยนชื่อไฟล์บน Drive ให้ตรงกับดัชนี — id เดิม ลิงก์เดิม
 *
 * ไฟล์มักขึ้น Drive ก่อนได้ชื่อ (อัปกับอ่านดัชนีรันคู่กัน) จึงตามเปลี่ยนทีหลัง
 * เทียบกับชื่อที่จดไว้ในฐานข้อมูล ไม่ถาม Drive ทุกรอบ — รอบที่ไม่มีอะไรเปลี่ยนจึงไม่แตะ Drive เลย
 */
export async function syncPortfolioNames(): Promise<number> {
  const client = getDriveClient();
  if (!client) return 0;

  const taken = await portfolioDriveNames();
  const seen = new Set<string>();
  let renamed = 0;
  for (const file of await portfolioFilesToName()) {
    const driveFileId = file.driveFileId ?? "";
    // ไฟล์บน Drive ใบเดียวอาจถูกหลายรายการใช้ร่วมกัน (adoptSharedCopies) — ตั้งชื่อตามแถวแรก
    // ไม่งั้นสองแถวจะเปลี่ยนชื่อกลับไปกลับมาทุกรอบ
    if (seen.has(driveFileId)) continue;
    seen.add(driveFileId);

    const others = new Set([...taken].filter(([, id]) => id !== driveFileId).map(([name]) => name));
    const name = portfolioDriveName({
      happenedOn: file.happenedOn,
      label: file.label,
      title: file.title,
      fileId: file.id,
      extension: file.driveName ? extname(file.driveName) : driveExtension(file.mimeType, file.filename),
      taken: others,
    });
    if (name === file.driveName) continue;

    try {
      await client.renameFile(driveFileId, name);
      await setPortfolioDriveName(driveFileId, name);
      if (file.driveName) taken.delete(file.driveName);
      taken.set(name, driveFileId);
      renamed += 1;
    } catch (error) {
      console.error(`[drive] เปลี่ยนชื่อไฟล์พอร์ต ${file.id} ไม่สำเร็จ (จะลองรอบหน้า):`, error);
    }
  }
  return renamed;
}

/**
 * ลบสำเนาบน VPS ของไฟล์ที่อยู่บน Drive แล้ว — แบบเดียวกับรูปเกียรติบัตร (discardLocalCopy)
 *
 * ลบไม่ได้ไม่ถือว่าผิดพลาด — สำเนาบน Drive ปลอดภัยแล้ว ไฟล์ค้างแค่กินที่
 */
export async function discardPortfolioLocalCopies(): Promise<number> {
  let removed = 0;
  for (const copy of await localCopiesToDiscard()) {
    try {
      await rm(copy.storagePath, { force: true });
    } catch (error) {
      console.warn("[portfolio] ลบสำเนาบนดิสก์ไม่สำเร็จ:", error);
    }
    await markLocalCopyRemoved(copy.taskFileId);
    removed += 1;
  }
  return removed;
}

/** แถวที่ผูกไฟล์ซึ่งลบจากเครื่องไปแล้ว — รับไฟล์บน Drive ตัวเดิมมาใช้ ไม่อัปซ้ำ */
export { adoptSharedCopies };

/**
 * เนื้อไฟล์จริงของไฟล์ในพอร์ต — บนเครื่องถ้ายังอยู่ ไม่งั้นดาวน์โหลดจาก Drive
 *
 * สำเนาบนเครื่องอาจถูกลบระหว่างทาง (รอบเก็บกวาดรันพร้อมกัน) จึงลองอ่านแล้วค่อยถอยไป Drive
 * ไม่ใช่เชื่อผลตรวจว่ามีไฟล์ก่อนอ่าน
 */
export async function loadPortfolioFile(file: {
  storagePath: string;
  driveFileId: string | null;
}): Promise<Buffer | undefined> {
  if (await fileExists(file.storagePath)) {
    try {
      return await readStoredFile(file.storagePath);
    } catch {
      // ถูกลบไปพอดี — ไปเอาจาก Drive
    }
  }
  if (!file.driveFileId) return undefined;
  return (await getDriveClient()?.downloadFile(file.driveFileId)) ?? undefined;
}
