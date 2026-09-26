import sharp from "sharp";

import { thaiDate } from "../db/records.js";
import {
  SECTION_LABEL,
  type ReportHalf,
  type ReportRecord,
  type ReportSection,
} from "../db/reports.js";
import {
  buildDocx,
  SECTION_SIZE,
  type DocxBlock,
  type DocxImage,
  type DocxLine,
  type DocxTableRow,
} from "../docx/document.js";
import { getDriveClient } from "../integrations/drive/client.js";

/**
 * ประกอบรายงาน .docx จากรายการที่ดึงมาแล้ว
 *
 * ลำดับชั้นตามที่เจ้าของระบบกำหนด: **ประเภท → กลุ่มสาระ → ครู → รายการล่าสุดอยู่บน**
 * โดยตัวจัดลำดับอยู่ที่ฐานข้อมูล (db/reports.ts) ไฟล์นี้แค่เดินตามลำดับที่ได้มา
 * แล้วขึ้นหัวข้อใหม่เมื่อค่าที่ใช้จัดกลุ่มเปลี่ยน — จึงไม่มีการเรียงซ้ำให้หลุดกัน
 */

/**
 * ย่อรูปก่อนฝังลงเอกสาร
 *
 * รูปต้นฉบับบน Drive กว้าง 1920 แต่ในเอกสารวางกว้างแค่ 5.6 ซม. การฝังของเต็ม
 * ทำให้รายงานทั้งโรงเรียนใหญ่หลายสิบเมกะไบต์โดยไม่ได้คมขึ้นเลยเวลาพิมพ์
 * 900px ที่ 5.6 ซม. คือราว 400 dpi ซึ่งเกินพอสำหรับงานพิมพ์
 */
const EMBED_WIDTH = 900;
const EMBED_QUALITY = 80;

/** ตัวคั่นกลุ่ม — undefined แปลว่ายังไม่เคยขึ้นหัวข้อไหนเลย */
interface GroupState {
  section?: ReportSection;
  subjectGroup?: string;
  staffId?: number;
}

export interface BuildReportArgs {
  records: ReportRecord[];
  fiscalYear: number;
  half: ReportHalf;
  /** ชื่อขอบเขตที่เลือก — ขึ้นใต้ชื่อรายงานให้รู้ว่าเป็นของใคร */
  scopeLabel: string;
  /** ทั้งโรงเรียนและทั้งกลุ่มสาระต้องขึ้นหัวข้อกลุ่มสาระ ส่วนรายคนไม่ต้อง */
  showSubjectGroups: boolean;
}

const HALF_LABEL: Record<ReportHalf, string> = {
  all: "ตลอดปีงบประมาณ",
  h1: "ครึ่งปีแรก (ตุลาคม – มีนาคม)",
  h2: "ครึ่งปีหลัง (เมษายน – กันยายน)",
};

/** ตัวโหลดรูป แยกออกมาเพื่อให้เทสต์ตรวจลำดับหัวข้อได้โดยไม่ต้องแตะ Drive */
export type ImageLoader = (record: ReportRecord) => Promise<DocxImage[]>;

export async function buildReportDocx(
  args: BuildReportArgs,
  loadImages: ImageLoader = imagesFor,
): Promise<Buffer> {
  return buildDocx(await reportBlocks(args, loadImages));
}

/**
 * โครงเอกสารก่อนถูกแปลงเป็นไฟล์ — **ลำดับหัวข้อทั้งหมดตัดสินที่นี่**
 *
 * แยกออกมาเพราะลำดับชั้นคือสิ่งที่ผิดแล้วร้ายแรงที่สุด (รายการของคนหนึ่งไปโผล่
 * ใต้ชื่ออีกคน) และเป็นสิ่งที่ตรวจได้ด้วยเทสต์ถ้ามันไม่ถูกฝังอยู่ในไฟล์ซิป
 */
export async function reportBlocks(
  args: BuildReportArgs,
  loadImages: ImageLoader = imagesFor,
): Promise<DocxBlock[]> {
  /**
   * หัวรายงานอยู่กลางหน้า ส่วนหัวข้อย่อยที่เป็นชื่อคนยังชิดซ้าย
   *
   * คนอ่านกวาดสายตาหาชื่อครูตามแนวขอบซ้าย ถ้าจัดกลางด้วยกันหมด ชื่อจะลอย
   * อยู่คนละตำแหน่งทุกบรรทัดแล้วหายาก — ส่วนหัวเอกสารมีชิ้นเดียว จัดกลางได้
   */
  const blocks: DocxBlock[] = [
    {
      kind: "heading",
      align: "center",
      text:
        "รายงานผลการพัฒนาตนเองและวิชาชีพ การได้รับการยกย่องเชิดชูเกียรติ"
        + " ปีงบประมาณ " + args.fiscalYear,
    },
    { kind: "text", align: "center", text: HALF_LABEL[args.half] },
    { kind: "text", align: "center", text: "ของ " + args.scopeLabel },
    { kind: "text", text: "" },
  ];

  if (args.records.length === 0) {
    blocks.push({ kind: "text", text: "" });
    blocks.push({ kind: "text", text: "ไม่พบผลงานในช่วงเวลาที่เลือก" });
    return blocks;
  }

  const seen: GroupState = {};
  let rows: DocxTableRow[] = [];

  /** ปิดตารางที่ค้างอยู่ก่อนขึ้นหัวข้อใหม่ ไม่งั้นรายการของคนก่อนหน้าจะไหลไปอยู่ใต้หัวข้อถัดไป */
  const flush = (): void => {
    if (rows.length === 0) return;
    blocks.push({ kind: "table", rows });
    rows = [];
  };

  for (const record of args.records) {
    if (record.section !== seen.section) {
      flush();
      blocks.push({ kind: "text", text: "" });
      blocks.push({
        kind: "heading",
        align: "center",
        size: SECTION_SIZE,
        text: SECTION_LABEL[record.section],
      });
      seen.section = record.section;
      seen.subjectGroup = undefined;
      seen.staffId = undefined;
    }
    if (args.showSubjectGroups && record.subjectGroupName !== seen.subjectGroup) {
      flush();
      blocks.push({ kind: "text", text: "" });
      blocks.push({ kind: "heading", text: record.subjectGroupName });
      seen.subjectGroup = record.subjectGroupName;
      seen.staffId = undefined;
    }
    if (record.staffId !== seen.staffId) {
      flush();
      blocks.push({ kind: "heading", text: record.ownerName });
      seen.staffId = record.staffId;
    }

    rows.push({
      images: await loadImages(record),
      lines: linesFor(record),
    });
  }
  flush();

  return blocks;
}

/** คอลัมน์ขวา — วันที่ · ชื่อรายการ (ตัวหนา) · ชื่องาน · หน่วยงาน · สถานที่ */
function linesFor(record: ReportRecord): DocxLine[] {
  const lines: DocxLine[] = [
    "วันที่ " + (record.dateText?.trim() || thaiDate(record.startDate)),
    { text: titleOf(record), bold: true },
  ];
  if (record.eventName) lines.push(record.eventName);
  if (record.organizer) lines.push("โดย " + record.organizer);
  if (record.venue) lines.push(record.venue);
  return lines;
}

/**
 * ชื่อรายการที่จะพิมพ์ — หมวดรางวัลนำหน้าด้วยคำว่า "รางวัล"
 *
 * **เติมเฉพาะใบที่ยังไม่ได้ขึ้นต้นด้วยคำนี้อยู่แล้ว** ชื่อที่น้องมุดสังอ่านมาจากใบ
 * ส่วนใหญ่ขึ้นต้นว่า "รางวัลชนะเลิศ…" อยู่แล้ว เติมทื่อ ๆ จะได้ "รางวัลรางวัลชนะเลิศ"
 * ซึ่งเห็นแล้วรู้ทันทีว่าเครื่องทำ ไม่ใช่คนทำ
 */
function titleOf(record: ReportRecord): string {
  const title = record.title.trim();
  if (record.section !== "honor") return title;
  return title.startsWith("รางวัล") ? title : "รางวัล" + title;
}

/**
 * คอลัมน์ซ้าย — ภาพหลักก่อน ภาพเพิ่มเติมวางต่อข้างใต้ในช่องเดียวกัน
 *
 * โหลดไม่สำเร็จให้ข้ามรูปนั้นไป ไม่ล้มทั้งรายงาน — ใบที่ไฟล์หายจาก Drive
 * ยังควรปรากฏในรายงานพร้อมข้อความครบ ดีกว่าหายไปทั้งใบโดยไม่มีใครรู้
 */
async function imagesFor(record: ReportRecord): Promise<DocxImage[]> {
  const client = getDriveClient();
  if (!client) return [];

  const images: DocxImage[] = [];
  for (const fileId of [record.driveFileId, record.extraDriveFileId]) {
    if (!fileId) continue;
    try {
      const raw = await client.downloadFile(fileId);
      if (!raw) continue;
      const output = await sharp(raw)
        .rotate()
        .resize({ width: EMBED_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: EMBED_QUALITY })
        .toBuffer({ resolveWithObject: true });
      images.push({
        data: output.data,
        extension: ".jpg",
        width: output.info.width,
        height: output.info.height,
      });
    } catch (error) {
      console.error(`[report] ใส่รูปของรายการ ${record.id.slice(0, 8)} ไม่ได้:`, error);
    }
  }
  return images;
}
