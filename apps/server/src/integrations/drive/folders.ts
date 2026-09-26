import { extname } from "node:path";

import { RECORD_TYPES, recordTypeInfo } from "../../db/record-types.js";
import { getSetting, setSetting } from "../../db/settings.js";
import { config } from "../../config.js";
import { sanitizeFilename } from "../../storage/files.js";
import { normalizeForDrive } from "../../storage/images.js";
import type { Quad } from "../../storage/perspective.js";
import { getDriveClient, type UploadedFile } from "./client.js";

/**
 * โครงโฟลเดอร์บน Drive
 *
 *   เกียรติบัตรครู/
 *     ปีงบประมาณ 2569/
 *       การพัฒนาตนเองและวิชาชีพ/
 *         016-พรศิริ พงศ์ถนอมศักดิ์/
 *           20260407-พรศิริ-พงศ์ถนอมศักดิ์-อบรมAI-48Q6.jpeg
 *       รางวัลและเชิดชูเกียรติ/
 *         016-พรศิริ พงศ์ถนอมศักดิ์/
 *
 * ภาพกิจกรรมเก็บรวมกับเกียรติบัตร ไม่แยกโฟลเดอร์ — ครูไปอบรมจริงแต่งานไม่ออกใบให้
 * ภาพนั้นคือหลักฐานเท่าที่มี ไม่ใช่หลักฐานชั้นสองที่ต้องแยกไปไว้อีกที่
 *
 * โฟลเดอร์ครูขึ้นต้นด้วยรหัสในทะเบียน เพื่อไม่ให้ครูที่ชื่อคล้ายกันปนกัน
 * และเพื่อให้ยังหาเจอแม้ภายหลังมีการแก้ตัวสะกดชื่อ
 */

/**
 * ชั้นสูงสุดของคลังภาพ — โฟลเดอร์จริงในไดรฟ์ ไม่ใช่ตัว Shared Drive
 *
 * Shared Drive ทั้งไดรฟ์แชร์ด้วยลิงก์ไม่ได้ เปิดได้เฉพาะสมาชิกไดรฟ์ ครูที่กดลิงก์
 * จึงเจอ "You need access" ทุกคน — ต้องมีโฟลเดอร์จริงคั่นไว้หนึ่งชั้นแล้วแชร์ตัวนั้น
 *
 * **ห้ามเปลี่ยนชื่อ** ด้วยเหตุผลเดียวกับชื่อโฟลเดอร์หมวด — ของเก่าอยู่ในชื่อนี้
 */
const GALLERY_ROOT_NAME = "เกียรติบัตรครู";

/** โฟลเดอร์ย่อยเก็บสำเนาภาพเต็ม — แยกออกไปไม่ให้ปนกับใบที่ตัดกรอบแล้ว */
const ORIGINALS_FOLDER = "ภาพเต็มก่อนตัดกรอบ";

/** จำไว้ตลอดอายุ process — id ตายตัว ไม่มีวันเปลี่ยน */
let galleryRootId: string | undefined;

/** ที่เก็บถาวร ใช้ข้ามการรีสตาร์ต */
const SETTING_KEY = "drive.gallery_root_id";

/**
 * id ของโฟลเดอร์คลังภาพ — **ไม่ถาม Drive เลยถ้าเคยหาเจอแล้ว**
 *
 * วัดจากของจริง: ค้นจากชื่อครั้งแรกใช้ ๕,๙๙๒ ms · หลังจากนั้น ๐ ms
 * แต่แคชในหน่วยความจำว่างใหม่ทุกครั้งที่ deploy ครูที่กดปุ่มในช่วงนั้นจึงรอหกวินาที
 * นานพอที่ replyToken ของ LINE จะหมดอายุ — id ตายตัวตั้งแต่วันที่สร้าง
 * จึงไม่มีเหตุผลให้ค้นซ้ำเลยแม้แต่ครั้งเดียว เก็บลงฐานข้อมูลแล้วอ่านจากที่นั่นแทน
 */
export async function ensureGalleryRoot(): Promise<string | undefined> {
  if (galleryRootId) return galleryRootId;

  const saved = await getSetting(SETTING_KEY).catch(() => undefined);
  if (saved) {
    galleryRootId = saved;
    return saved;
  }

  const client = getDriveClient();
  const driveId = config.googleDrive.folderId;
  if (!client || !driveId) return undefined;

  const id = await client.ensureFolder(driveId, GALLERY_ROOT_NAME);

  // ตั้งสิทธิ์ทุกครั้งที่หาเจอใหม่ ไม่ใช่เฉพาะตอนสร้าง — เผื่อมีคนถอดสิทธิ์ออกไป
  await client.shareWithLinkViewer(id).catch((error: unknown) => {
    console.error("[drive] ตั้งสิทธิ์คลังภาพไม่สำเร็จ:", error);
  });

  /**
   * ย้ายโฟลเดอร์ปีงบที่ยังค้างอยู่ชั้นนอกเข้ามา — ของที่อัปไว้ก่อนมีชั้นนี้
   * ทำทุกครั้งที่หารากใหม่ ไม่ใช่ migration ครั้งเดียว เพราะถ้าพลาดรอบหนึ่ง
   * ของก็จะค้างอยู่ข้างนอกตลอดไปโดยไม่มีอะไรฟ้อง และการย้ายซ้ำไม่ทำอะไรเสียหาย
   */
  for (const folder of await client.listChildFolders(driveId)) {
    if (folder.id === id || !folder.name.startsWith("ปีงบประมาณ")) continue;
    await client
      .moveFile(folder.id, id)
      .then(() => console.log(`[drive] ย้าย "${folder.name}" เข้าคลังภาพแล้ว`))
      .catch((error: unknown) =>
        console.error(`[drive] ย้าย "${folder.name}" ไม่สำเร็จ:`, error),
      );
  }

  await setSetting(SETTING_KEY, id).catch((error: unknown) =>
    console.error("[drive] จำ id คลังภาพไม่สำเร็จ (จะค้นใหม่รอบหน้า):", error),
  );

  galleryRootId = id;
  return id;
}

export function fiscalYearFolderName(fiscalYear: number): string {
  return `ปีงบประมาณ ${fiscalYear}`;
}


/**
 * โฟลเดอร์แยกตามหมวด — สามเรื่องนี้ส่งรายงานคนละชุด จึงไม่ปนโฟลเดอร์กัน
 * ชื่อโฟลเดอร์มาจาก RECORD_TYPES ที่เดียว ไม่ได้เขียนไว้ตรงนี้ซ้ำ
 */
export function recordTypeFolderName(recordType: string): string {
  return recordTypeInfo(recordType).folder;
}

export function staffFolderName(
  staffId: number,
  firstName: string,
  lastName: string,
): string {
  return `${String(staffId).padStart(3, "0")}-${firstName} ${lastName}`;
}

/** ตัดชื่อเรื่องให้สั้นพอใส่ในชื่อไฟล์ โดยไม่ตัดกลางคำถ้าเลี่ยงได้ */
function shortTitle(title: string, maxLength = 24): string {
  const clean = title.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return clean;
  const cut = clean.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxLength / 2 ? cut.slice(0, lastSpace) : cut).trim();
}

/**
 * ชื่อไฟล์ที่อธิบายตัวเองได้
 *
 * ตั้งใจให้อ่านออกโดยไม่ต้องเปิดฐานข้อมูล และค้นเจอใน Drive ด้วยชื่อครูหรือรหัสร่าง
 * — เป็นทางสำรองสุดท้ายเวลา drive_file_id หายไปด้วยเหตุใดก็ตาม
 */
export function buildImageFilename(args: {
  startDate: string;
  firstName: string;
  lastName: string;
  title: string;
  code: string;
  originalFilename: string | null;
  /** นามสกุลตามไฟล์ที่จะอัปจริง ไม่ใช่ของต้นฉบับ — ย่อแล้วเป็น JPEG เสมอ */
  mimeType?: string;
  /** ต่อท้ายชื่อก่อนนามสกุล — ใช้กับสำเนาต้นฉบับที่เก็บคู่กับใบที่ตัดแล้ว */
  suffix?: string;
}): string {
  const date = args.startDate.replace(/-/g, "");
  const extension = args.mimeType
    ? (args.mimeType.includes("png") ? ".png" : ".jpg")
    : extname(args.originalFilename ?? "").toLowerCase() || ".jpg";
  const name = [
    date,
    args.firstName,
    args.lastName,
    shortTitle(args.title),
    args.code,
  ].join("-");
  return sanitizeFilename(`${name}${args.suffix ?? ""}${extension}`);
}

export interface UploadRecordImageArgs extends RecordFolderTarget {
  startDate: string;
  code: string;
  originalFilename: string | null;
  mimeType: string;
  data: Buffer;
  /**
   * กรอบเกียรติบัตรสี่มุมที่โมเดลอ่านได้ — มีเฉพาะทาง LINE
   *
   * ทางที่ผู้ดูแลอัปเองจากหน้าเว็บ และสคริปต์กวาดของค้าง (upload-drive-backlog)
   * ไม่มีค่านี้ ก็ย่อเฉย ๆ เหมือนเดิม ไม่ใช่ข้อผิดพลาด
   */
  corners?: Quad;
}

/**
 * ที่อยู่ของไฟล์บน Drive — **คำนวณจากสภาพปัจจุบันของรายการเท่านั้น**
 *
 * ทุกอย่างที่ตัดสินว่าไฟล์ควรอยู่ตรงไหนรวมไว้ที่ฟังก์ชันเดียว ไม่กระจายไปตามจุด
 * ที่แก้ข้อมูล — ไม่งั้นทุกที่ที่แก้รายการต้องรู้เองว่าต้องย้ายไฟล์ไหม ซึ่งลืมได้
 * และลืมไปแล้วจริงหลายที่ (แก้ชื่องาน · ผสานงาน · แก้วันที่ข้ามปีงบ)
 */
export interface RecordFolderTarget {
  fiscalYear: number;
  recordType: string;
  staffId: number;
  firstName: string;
  lastName: string;
  title: string;
  /**
   * ชื่องานที่รายการนี้สังกัด — **บังคับให้ระบุ แม้จะเป็น null**
   *
   * เคยเป็น optional แล้วเจ็บมาแล้ว: จุดที่อัปไฟล์ลืมส่งมา TypeScript ไม่ฟ้อง
   * ใบรางวัลจึงตกไปใช้ชื่อรายการเป็นชื่อโฟลเดอร์ทุกใบ ทั้งที่อยู่งานเดียวกัน
   * บังคับให้ระบุ = ทุกจุดที่เรียกต้องตัดสินใจเอง ลืมไม่ได้อีก
   */
  eventName: string | null;
}

/**
 * ชื่อโฟลเดอร์ที่ปลอดภัยกับ Drive
 *
 * ตัดอักขระที่ทำให้ path เพี้ยนออก และจำกัดความยาว — ชื่องานไทยยาวได้มาก
 * ("งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒ ระดับชาติ ภาคตะวันออกเฉียงเหนือ")
 * โฟลเดอร์ที่ชื่อยาวเกินอ่านไม่ออกบนมือถืออยู่ดี
 */
function folderSafe(name: string, maxLength = 80): string {
  const clean = name.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length === 0) return "ไม่ระบุ";
  if (clean.length <= maxLength) return clean;
  const cut = clean.slice(0, maxLength);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxLength / 2 ? cut.slice(0, lastSpace) : cut).trim();
}

/**
 * โฟลเดอร์ปลายทางของรายการหนึ่ง — สร้างให้ถ้ายังไม่มี
 *
 * **หมวดรางวัลจัดตามงาน ไม่ใช่ตามคน** เพราะงานระดับโรงเรียนต้องหยิบภาพรางวัล
 * ของทุกคนในงานเดียวกันมาใช้ด้วยกัน การแยกตามครูทำให้ต้องไล่เปิดทีละโฟลเดอร์
 * ไม่มีชื่องานก็ใช้ชื่อรายการแทน — ชื่อไฟล์มีชื่อครูอยู่แล้ว จึงยังรู้ว่าใบไหนของใคร
 *
 * หมวดอื่นยังแยกตามครู เพราะการอบรมกับการไปราชการเป็นเรื่องของรายบุคคล
 */
export async function ensureRecordFolder(
  target: RecordFolderTarget,
): Promise<string | undefined> {
  const client = getDriveClient();
  const rootId = await ensureGalleryRoot();
  if (!client || !rootId) return undefined;

  const yearFolder = await client.ensureFolder(
    rootId,
    fiscalYearFolderName(target.fiscalYear),
  );
  const typeFolder = await client.ensureFolder(
    yearFolder,
    recordTypeFolderName(target.recordType),
  );

  return client.ensureFolder(typeFolder, recordFolderName(target));
}

/**
 * ชื่อโฟลเดอร์ชั้นในสุดของรายการหนึ่ง — **กฎล้วน ไม่แตะเครือข่าย**
 *
 * แยกออกมาเพื่อให้เทสต์ตรวจกฎได้โดยไม่ต้องต่อ Drive — กฎนี้คือสิ่งที่พังเงียบได้
 * ส่วนการคุยกับ Drive มีเทสต์ของมันอยู่แล้ว (test-record-delete)
 */
export function recordFolderName(target: RecordFolderTarget): string {
  if (target.recordType === "honor") {
    return folderSafe(target.eventName?.trim() || target.title);
  }
  return staffFolderName(target.staffId, target.firstName, target.lastName);
}

/**
 * อัปภาพเกียรติบัตรขึ้น Drive ตามโครงโฟลเดอร์
 * คืน undefined เมื่อยังไม่ได้ตั้งค่า Drive — ผู้เรียกถือว่าไม่ใช่ความผิดพลาด
 */
export async function uploadRecordImage(
  args: UploadRecordImageArgs,
): Promise<
  | (UploadedFile & {
      filename: string;
      /** สำเนาภาพเต็มที่เก็บคู่กัน — มีเฉพาะตอนที่ตัดกรอบสำเร็จ */
      fullFileId?: string;
    })
  | undefined
> {
  const client = getDriveClient();
  const staffFolder = await ensureRecordFolder(args);
  if (!client || !staffFolder) return undefined;

  /**
   * ปรับขนาดให้เท่ากันทุกใบก่อนอัป — ทำที่นี่ที่เดียว จึงครอบทุกทางที่ไฟล์ขึ้น Drive
   * (ทั้งทาง LINE และทางที่ผู้ดูแลอัปเองจากหน้าเว็บ)
   *
   * ย่อไม่สำเร็จก็ยังอัปต้นฉบับขึ้นไป — ภาพขนาดไม่ตรงมาตรฐานยังดีกว่าไม่มีภาพเลย
   */
  let data = args.data;
  let mimeType = args.mimeType;
  let cropped = false;
  try {
    const normalized = await normalizeForDrive(args.data, args.corners);
    data = normalized.data;
    mimeType = normalized.mimeType;
    cropped = normalized.cropped;
  } catch (error) {
    console.error("[drive] ปรับขนาดภาพไม่สำเร็จ อัปต้นฉบับแทน:", error);
  }

  const filename = buildImageFilename({ ...args, mimeType });
  const uploaded = await client.uploadFile({
    folderId: staffFolder,
    filename,
    mimeType,
    data,
  });

  /**
   * ตัดกรอบแล้วต้องเก็บภาพเต็มไว้ด้วยเสมอ
   *
   * ไฟล์บนดิสก์ถูกลบทิ้งทันทีหลังอัปสำเร็จ (ดู discardLocalCopy) ถ้าไม่เก็บภาพเต็ม
   * ไว้ที่นี่ ใบที่ตัดพลาดจะกู้ไม่ได้เลย — และการย้อนโค้ดกลับก็ไม่ช่วยอะไร
   * เพราะภาพต้นฉบับหายไปแล้ว นี่คือทางย้อนกลับระดับข้อมูล ไม่ใช่ระดับโค้ด
   *
   * ย่อด้วยเหมือนกัน (ไม่ส่งกรอบไป) — เก็บไว้เป็นหลักฐาน ไม่ใช่เก็บไว้ให้เปลืองที่
   * ล้มเหลวก็ปล่อยผ่าน ใบที่ตัดแล้วขึ้นไปเรียบร้อยแล้ว ไม่ควรพังตามกัน
   */
  let fullFileId: string | undefined;
  if (cropped) {
    try {
      const full = await normalizeForDrive(args.data);
      /**
       * สำเนาภาพเต็มอยู่โฟลเดอร์ย่อย ไม่ปนกับใบจริง
       *
       * เดิมวางไว้ที่เดียวกัน คนเปิดดูเห็นสองไฟล์ต่อหนึ่งใบแล้วสับสนว่าอันไหน
       * ของจริง — โดยเฉพาะโฟลเดอร์งานที่รวมใบของหลายคนไว้ด้วยกัน
       * ยังเก็บไว้เหมือนเดิม เพราะเป็นทางย้อนกลับเดียวเมื่อตัดกรอบพลาด
       * (ไฟล์บนดิสก์ถูกลบทันทีหลังอัปสำเร็จ)
       */
      const originals = await client.ensureFolder(staffFolder, ORIGINALS_FOLDER);
      const saved = await client.uploadFile({
        folderId: originals,
        filename: buildImageFilename({
          ...args,
          mimeType: full.mimeType,
          suffix: "-เต็มภาพ",
        }),
        mimeType: full.mimeType,
        data: full.data,
      });
      // ต้องจด id ไว้ ไม่งั้นลบรายการแล้วสำเนานี้ค้างบน Drive ตลอดไป
      fullFileId = saved.fileId;
    } catch (error) {
      console.error("[drive] เก็บสำเนาภาพเต็มไม่สำเร็จ:", error);
    }
  }

  return { ...uploaded, filename, fullFileId };
}

/**
 * ย้ายไฟล์ของรายการหนึ่งไปโฟลเดอร์ที่ตรงกับหมวดปัจจุบัน
 *
 * เรียกหลังแก้หมวดของรายการ — ระบบเลือกโฟลเดอร์ตอนอัปครั้งเดียว ไฟล์จึงค้างอยู่
 * หมวดเดิมตลอดไปถ้าไม่ย้ายตาม ลิงก์ยังเปิดได้เพราะอ้างด้วย id แต่คนที่เปิด Drive
 * ไล่ดูตามโฟลเดอร์จะเจอใบนั้นผิดหมวด ซึ่งเป็นความไม่ตรงที่หาสาเหตุยากมาก
 *
 * ย้ายด้วย id ไม่ได้อัปใหม่ ลิงก์เดิมจึงใช้ได้ต่อทุกที่โดยไม่ต้องแก้อะไรในฐานข้อมูล
 */
export async function moveRecordImagesToFolder(
  args: RecordFolderTarget & { fileIds: (string | null | undefined)[] },
): Promise<number> {
  const client = getDriveClient();
  const ids = args.fileIds.filter((id): id is string => Boolean(id));
  if (!client || ids.length === 0) return 0;

  const staffFolder = await ensureRecordFolder(args);
  if (!staffFolder) return 0;

  let moved = 0;
  for (const id of ids) {
    if (await client.moveFile(id, staffFolder)) moved++;
  }
  return moved;
}

/**
 * ลิงก์โฟลเดอร์ของแต่ละหมวดในปีงบหนึ่ง — ใช้กับปุ่ม "ดูคลังภาพ" บนเมนูลัด
 *
 * ประกอบสดตอนกด ไม่เก็บ id ไว้ใน .env เพราะโฟลเดอร์เกิดใหม่ทุกปีงบ
 * ถ้าฝังไว้ก็ต้องมาแก้ทุกวันที่ ๑ ตุลาคม ซึ่งจะลืมแน่นอน
 *
 * ensureFolder สร้างให้ถ้ายังไม่มี — ปีงบที่ยังไม่มีใบเข้ามาเลยจะได้โฟลเดอร์ว่าง
 * ซึ่งถูกต้องกว่าการตอบว่าไม่มีอะไร และมันจะถูกใช้อยู่ดีเมื่อมีใบแรกเข้ามา
 */
/**
 * ลิงก์เปิดคลังภาพ — ชั้นสูงสุดที่รวมทุกปีงบ
 *
 * ไม่แยกลิงก์รายหมวด เพราะหมวดอยู่ถัดเข้าไปอีกชั้นเดียวและกดต่อได้เอง
 * ส่วนการหาโฟลเดอร์หมวดของปีปัจจุบันคือการยิง Drive อีกสามครั้งเพื่อลิงก์ที่
 * ใช้ได้แค่ปีเดียว — พอขึ้นปีงบใหม่ก็กลายเป็นลิงก์ผิดโดยไม่มีอะไรบอก
 */
/**
 * บังคับให้ LINE เปิดลิงก์ด้วยเบราว์เซอร์ของเครื่อง ไม่ใช่เบราว์เซอร์ในแอป
 *
 * **จำเป็นกับลิงก์ Google** — เบราว์เซอร์ในไลน์คือ webview และ Google บล็อก
 * การล็อกอินจาก webview ครูที่กดจากในไลน์จึงเจอ "You need access" หรือเข้าไป
 * ด้วยบัญชีผิด ทั้งที่แชร์โฟลเดอร์ถูกต้องแล้ว
 *
 * ห้ามใส่กับลิงก์ LIFF — LIFF ต้องเปิดในแอปไลน์เท่านั้น ออกไปข้างนอกแล้วใช้ไม่ได้
 */
export function openInExternalBrowser(url: string): string {
  return url + (url.includes("?") ? "&" : "?") + "openExternalBrowser=1";
}

export async function galleryFolderUrl(): Promise<string | undefined> {
  const id = await ensureGalleryRoot();
  /**
   * ไม่ใส่ /u/0/ — มันบังคับบัญชี Google ตัวแรกที่ล็อกอินอยู่ ครูที่มีหลายบัญชี
   * และบัญชีโรงเรียนไม่ได้อยู่อันแรกจะเปิดไม่ได้ ปล่อยให้ Drive เลือกเองปลอดภัยกว่า
   */
  return id
    ? openInExternalBrowser(`https://drive.google.com/drive/folders/${id}`)
    : undefined;
}
