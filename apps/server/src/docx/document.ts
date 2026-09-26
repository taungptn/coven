import { buildZip, mediaName } from "./zip.js";

/**
 * ประกอบไฟล์ .docx จากโครงเอกสารง่าย ๆ — หัวข้อ ย่อหน้า และตารางสองคอลัมน์
 *
 * เขียน OOXML เองเพราะต้องคุมสองอย่างที่ไลบรารีทั่วไปทำให้ไม่ตรง:
 *
 * ๑. **ภาษาไทยต้องตั้งค่าคู่เสมอ** — Word แยก "ตัวอักษรธรรมดา" กับ "complex script"
 *    ออกจากกัน ภาษาไทยนับเป็นอย่างหลัง ตั้งแต่ `w:sz` โดยไม่ตั้ง `w:szCs` ด้วย
 *    ตัวหนังสือไทยจะออกมาขนาดค่าเริ่มต้นของ Word ทั้งที่โค้ดสั่งไป 16pt แล้ว
 *    (ตัวหนาก็ต้องมี `w:bCs` คู่กับ `w:b` ด้วยเหตุผลเดียวกัน)
 * ๒. ขนาดกับชื่อฟอนต์ที่เจ้าของระบบกำหนดมาต้องออกมาเป๊ะ ไม่ใช่ "สไตล์ใกล้เคียง"
 *
 * ฟอนต์ไม่ต้องมีอยู่บนเซิร์ฟเวอร์ — ไฟล์ .docx เก็บแค่ "ชื่อ" ฟอนต์ไว้
 * แล้ว Word บนเครื่องคนเปิดเป็นคนวาดเอง
 */

const FONT = "TH Sarabun New";
/** ขนาดใน OOXML เป็นครึ่งพอยต์ — 18pt = 36 · 16pt = 32 */
const SIZE_HEADING = 36;
const SIZE_BODY = 32;

/** หน้า A4 ขอบ 2.5 ซม. — เหลือพื้นที่กว้าง 16 ซม. (1 ซม. = 567 twip) */
const PAGE_WIDTH = 11906;
const PAGE_HEIGHT = 16838;
const MARGIN = 1418;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
/** คอลัมน์รูป 6 ซม. ที่เหลือเป็นข้อความ */
const COL_IMAGE = 3402;
const COL_TEXT = CONTENT_WIDTH - COL_IMAGE;
/** ความกว้างรูปที่วางจริง เผื่อขอบในช่องตารางไว้แล้ว */
const IMAGE_WIDTH_EMU = Math.round((5.6 / 2.54) * 914400);

export interface DocxImage {
  data: Buffer;
  /** ".png" หรือ ".jpg" — ใช้ตั้งชื่อไฟล์ในซิปและบอกชนิดให้ Word */
  extension: string;
  width: number;
  height: number;
}

/** บรรทัดในช่องตาราง — สตริงเปล่าคือตัวปกติ ส่งเป็นวัตถุเมื่อต้องการตัวหนา */
export type DocxLine = string | { text: string; bold: true };

export interface DocxTableRow {
  images: DocxImage[];
  lines: DocxLine[];
}

export type DocxAlign = "left" | "center";

export type DocxBlock =
  /** หัวข้อ — ตัวหนาเสมอ ขนาดปรับได้เมื่อต้องการให้เด่นกว่าหัวข้อชั้นอื่น */
  | { kind: "heading"; text: string; align?: DocxAlign; size?: number }
  | { kind: "text"; text: string; align?: DocxAlign }
  | { kind: "table"; rows: DocxTableRow[] };

/** 18pt กับ 20pt เป็นครึ่งพอยต์เหมือนกันหมด — ส่งเข้า block ได้ตรง ๆ */
export const HEADING_SIZE = SIZE_HEADING;
export const SECTION_SIZE = 40;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function runProps(bold: boolean, size: number): string {
  return (
    "<w:rPr>"
    + `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>`
    + (bold ? "<w:b/><w:bCs/>" : "")
    + `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`
    + "</w:rPr>"
  );
}

function paragraph(
  text: string,
  bold: boolean,
  size: number,
  align: DocxAlign = "left",
): string {
  return (
    "<w:p><w:pPr>"
    + (align === "center" ? '<w:jc w:val="center"/>' : "")
    + "<w:spacing w:after=\"0\" w:line=\"240\" w:lineRule=\"auto\"/></w:pPr>"
    + "<w:r>" + runProps(bold, size)
    + `<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
  );
}

/** ย่อหน้าที่มีแต่รูป — ต้องมี w:p ครอบเสมอ ช่องตารางว่างเปล่าทำให้ Word ฟ้องไฟล์เสีย */
function imageParagraph(image: DocxImage, relationId: string, index: number): string {
  const cx = IMAGE_WIDTH_EMU;
  const cy = Math.round((image.height / image.width) * IMAGE_WIDTH_EMU);
  return (
    "<w:p><w:pPr><w:spacing w:after=\"40\"/></w:pPr><w:r><w:drawing>"
    + `<wp:inline distT="0" distB="0" distL="0" distR="0">`
    + `<wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:docPr id="${index}" name="Picture ${index}"/>`
    + "<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">"
    + "<pic:pic>"
    + `<pic:nvPicPr><pic:cNvPr id="${index}" name="Picture ${index}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${relationId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + "<pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/>"
    + `<a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`
    + "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr>"
    + "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
  );
}

function cell(width: number, content: string): string {
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>`
    + "<w:vAlign w:val=\"top\"/></w:tcPr>"
    + (content || paragraph("", false, SIZE_BODY))
    + "</w:tc>"
  );
}

/**
 * ชิ้นส่วนทั้งหมดของไฟล์ ก่อนถูกบีบเป็นซิป — แยกออกมาเพื่อให้เทสต์อ่าน XML ได้ตรง ๆ
 * โดยไม่ต้องมีตัวแกะซิปมาอีกตัวหนึ่ง
 */
export function buildDocxParts(blocks: DocxBlock[]): Record<string, Buffer> {
  /** rIdN ของรูปแต่ละใบ — ใช้ซ้ำเมื่อเป็นไฟล์เดียวกัน ไฟล์จึงไม่บวมจากรูปซ้ำ */
  const media = new Map<string, { id: string; data: Buffer; extension: string }>();
  let nextId = 1;
  let drawingIndex = 1;

  const relationFor = (image: DocxImage): string => {
    const name = mediaName(image.data, image.extension);
    const found = media.get(name);
    if (found) return found.id;
    const id = "rId" + (100 + nextId++);
    media.set(name, { id, data: image.data, extension: image.extension });
    return id;
  };

  const body = blocks
    .map((block) => {
      if (block.kind === "heading") {
        return paragraph(block.text, true, block.size ?? SIZE_HEADING, block.align);
      }
      if (block.kind === "text") return paragraph(block.text, false, SIZE_BODY, block.align);

      const rows = block.rows
        .map((row) => {
          const pictures = row.images
            .map((image) => imageParagraph(image, relationFor(image), drawingIndex++))
            .join("");
          const text = row.lines
            .map((line) =>
              typeof line === "string"
                ? paragraph(line, false, SIZE_BODY)
                : paragraph(line.text, true, SIZE_BODY),
            )
            .join("");
          return "<w:tr>" + cell(COL_IMAGE, pictures) + cell(COL_TEXT, text) + "</w:tr>";
        })
        .join("");

      return (
        "<w:tbl><w:tblPr>"
        + `<w:tblW w:w="${CONTENT_WIDTH}" w:type="dxa"/>`
        + "<w:tblBorders>"
        + ["top", "left", "bottom", "right", "insideH", "insideV"]
            .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`)
            .join("")
        + "</w:tblBorders>"
        + "<w:tblCellMar><w:top w:w=\"85\" w:type=\"dxa\"/><w:left w:w=\"113\" w:type=\"dxa\"/>"
        + "<w:bottom w:w=\"85\" w:type=\"dxa\"/><w:right w:w=\"113\" w:type=\"dxa\"/></w:tblCellMar>"
        + "</w:tblPr>"
        + `<w:tblGrid><w:gridCol w:w="${COL_IMAGE}"/><w:gridCol w:w="${COL_TEXT}"/></w:tblGrid>`
        + rows
        + "</w:tbl>"
        // ย่อหน้าว่างคั่นท้ายตาราง — สองตารางที่ติดกันสนิท Word จะรวมเป็นตารางเดียว
        + paragraph("", false, SIZE_BODY)
      );
    })
    .join("");

  const mediaList = [...media.entries()];

  const document =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    + ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
    + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
    + ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + "<w:body>" + body
    + `<w:sectPr><w:pgSz w:w="${PAGE_WIDTH}" w:h="${PAGE_HEIGHT}"/>`
    + `<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}"`
    + ' w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>'
    + "</w:body></w:document>";

  /** สไตล์ตั้งต้นของเอกสาร — กันกรณีที่ Word ไม่ได้อ่าน rPr ของย่อหน้าไหนสักอัน */
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + "<w:docDefaults><w:rPrDefault><w:rPr>"
    + `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>`
    + `<w:sz w:val="${SIZE_BODY}"/><w:szCs w:val="${SIZE_BODY}"/>`
    + "</w:rPr></w:rPrDefault></w:docDefaults>"
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">'
    + '<w:name w:val="Normal"/></w:style></w:styles>';

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Default Extension="jpg" ContentType="image/jpeg"/>'
    + '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + "</Relationships>";

  const documentRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + mediaList
        .map(([name, item]) =>
          `<Relationship Id="${item.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`)
        .join("")
    + "</Relationships>";

  return {
    "[Content_Types].xml": Buffer.from(contentTypes, "utf8"),
    "_rels/.rels": Buffer.from(rootRels, "utf8"),
    "word/document.xml": Buffer.from(document, "utf8"),
    "word/styles.xml": Buffer.from(styles, "utf8"),
    "word/_rels/document.xml.rels": Buffer.from(documentRels, "utf8"),
    ...Object.fromEntries(
      mediaList.map(([name, item]) => ["word/media/" + name, item.data]),
    ),
  };
}

/** ประกอบเป็นไฟล์จริง — รูปเก็บดิบ ไม่บีบซ้ำ */
export function buildDocx(blocks: DocxBlock[]): Buffer {
  const parts = buildDocxParts(blocks);
  return buildZip(
    Object.entries(parts).map(([name, data]) => ({
      name,
      data,
      store: name.startsWith("word/media/"),
    })),
  );
}

