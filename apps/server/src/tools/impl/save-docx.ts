import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  AlignmentType,
  Document,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
} from "docx";
import { z } from "zod";

import { storeOutputBinary } from "../../storage/files.js";
import type { ToolContext } from "../types.js";

/**
 * ออกไฟล์ Word ของหนังสือราชการ — **รูปแบบเป็นของโค้ด เนื้อหาเป็นของโมเดล**
 *
 * ทำไมไม่ให้โมเดลเขียนไฟล์เอง: รูปแบบหนังสือราชการต้องเป๊ะทุกฉบับ (ฟอนต์ ขนาด
 * ระยะขอบ ย่อหน้า ตำแหน่งบล็อกลงชื่อ) ของแบบนี้เขียนเป็นโค้ดครั้งเดียวแล้วถูกตลอด
 * ดีกว่าให้โมเดลประกอบใหม่ทุกครั้งแล้วลุ้นว่ารอบนี้จะเลื่อนไปกี่มิลลิเมตร
 *
 * โมเดลจึงส่งมาแค่ "อะไรอยู่ช่องไหน" ส่วนหน้าตาเป็นเรื่องของไฟล์นี้ล้วน ๆ
 *
 * **ฟอนต์:** ไฟล์อ้างชื่อฟอนต์ TH Sarabun New ซึ่งเป็นฟอนต์มาตรฐานราชการไทย
 * ตัวไฟล์ไม่ได้ฝังฟอนต์มาด้วย เครื่องที่เปิดต้องมีฟอนต์นี้ (ปกติมีอยู่แล้วทุกเครื่อง
 * ในหน่วยงานราชการ) ถ้าไม่มี Word จะเลือกฟอนต์ใกล้เคียงให้เอง เนื้อหาไม่หาย
 */

/** ระเบียบงานสารบรรณ: หัวเรื่อง ๒๙ pt · ชื่อช่อง ๒๐ pt · เนื้อความ ๑๖ pt */
const PT = (n: number): number => n * 2; // docx นับขนาดเป็นครึ่งพอยต์
const FONT = "TH Sarabun New";
const CM = (n: number): number => Math.round(n * 567); // twip

/** ย่อหน้าเนื้อความราชการย่อหน้าแรกเยื้อง ๒.๕ ซม. ตามที่ใช้กันจริง */
const INDENT = CM(2.5);

function body(text: string, opts: { indent?: boolean; align?: "center" } = {}) {
  return new Paragraph({
    alignment: opts.align === "center" ? AlignmentType.CENTER : undefined,
    indent: opts.indent ? { firstLine: INDENT } : undefined,
    spacing: { after: 0, line: 360 },
    children: [new TextRun({ text, font: FONT, size: PT(16) })],
  });
}

/** บรรทัดหัวกระดาษของบันทึกข้อความ: ชื่อช่องหนา ๒๐ pt แล้วตามด้วยเนื้อ ๑๖ pt */
function field(label: string, value: string, tabAt?: number) {
  return new Paragraph({
    spacing: { after: 0, line: 360 },
    tabStops: tabAt ? [{ type: TabStopType.LEFT, position: tabAt }] : undefined,
    children: [
      new TextRun({ text: label, font: FONT, size: PT(20), bold: true }),
      new TextRun({ text: `  ${value}`, font: FONT, size: PT(16) }),
    ],
  });
}

export function makeSaveDocx(ctx: ToolContext) {
  return betaZodTool({
    name: "save_docx",
    description:
      "บันทึกหนังสือราชการเป็นไฟล์ Word (.docx) ที่จัดรูปแบบตามระเบียบงานสารบรรณให้เรียบร้อยแล้ว " +
      "ผู้ใช้จะได้ไฟล์แนบกลับไปที่ช่องทางเดิม เปิดแก้ต่อใน Word ได้ทันที\n\n" +
      "ส่งมาเฉพาะ **เนื้อหา** ไม่ต้องจัดหน้าเอง ไม่ต้องใส่เว้นวรรคหรือขีดเส้นให้ตรงคอลัมน์ " +
      "ระบบจัดฟอนต์ ขนาด ระยะขอบ และย่อหน้าให้ตามระเบียบ\n\n" +
      "ใช้เมื่อผู้ใช้ขอเป็นไฟล์ หรือขอหนังสือที่ต้องเอาไปเสนอเซ็นจริง " +
      "ถ้าเป็นการร่างให้ดูเฉย ๆ ตอบเป็นข้อความก็พอ",
    inputSchema: z.object({
      filename: z
        .string()
        .describe("ชื่อไฟล์พร้อมนามสกุล .docx เช่น บันทึกขออนุมัติไปราชการ.docx"),
      docType: z
        .enum(["บันทึกข้อความ", "หนังสือภายนอก", "คำสั่ง", "ประกาศ"])
        .describe("ชนิดหนังสือ — คุมรูปแบบหัวกระดาษ"),
      docNumber: z.string().optional().describe('เลขที่หนังสือ เช่น "ศธ ๐๔๒๗๘.๓๑/๑๒๓"'),
      division: z
        .string()
        .optional()
        .describe("ส่วนราชการเจ้าของเรื่อง (ใช้กับบันทึกข้อความ)"),
      date: z.string().optional().describe('วันที่แบบไทย เช่น "๑๕ กันยายน ๒๕๖๙"'),
      subject: z.string().describe("เรื่อง"),
      to: z.string().optional().describe('ผู้รับ เช่น "ผู้อำนวยการโรงเรียน..."'),
      paragraphs: z
        .array(z.string())
        .min(1)
        .describe(
          "เนื้อความทีละย่อหน้า ย่อหน้าละหนึ่งรายการ — อย่ารวมทุกย่อหน้าเป็นก้อนเดียว " +
            "และอย่าใส่ช่องว่างนำหน้าเพื่อจัดย่อหน้า ระบบเยื้องให้เอง",
        ),
      closing: z
        .string()
        .optional()
        .describe('ข้อความปิดท้าย เช่น "จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ"'),
      signerName: z.string().optional().describe("ชื่อผู้ลงนาม (ไม่ต้องใส่วงเล็บ)"),
      signerPosition: z.string().optional().describe("ตำแหน่งผู้ลงนาม"),
    }),
    run: async (input) => {
      const children: Paragraph[] = [];

      if (input.docType === "บันทึกข้อความ") {
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: "บันทึกข้อความ",
                font: FONT,
                size: PT(29),
                bold: true,
              }),
            ],
          }),
          field("ส่วนราชการ", input.division ?? ""),
          field("ที่", input.docNumber ?? ""),
          field("วันที่", input.date ?? ""),
          field("เรื่อง", input.subject),
          body(""),
          field("เรียน", input.to ?? ""),
          body(""),
        );
      } else {
        // ชนิดอื่นยังใช้หัวกระดาษแบบเรียบ — หัวครุฑกับบล็อกที่อยู่ยังไม่รองรับ
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: input.docType,
                font: FONT,
                size: PT(29),
                bold: true,
              }),
            ],
          }),
          ...(input.docNumber ? [body(input.docNumber, { align: "center" })] : []),
          body(""),
          field("เรื่อง", input.subject),
          ...(input.to ? [field("เรียน", input.to)] : []),
          ...(input.date ? [body(input.date, { align: "center" })] : []),
          body(""),
        );
      }

      for (const paragraph of input.paragraphs) {
        children.push(body(paragraph.trim(), { indent: true }));
      }

      if (input.closing) {
        children.push(body(""), body(input.closing, { indent: true }));
      }

      if (input.signerName) {
        children.push(body(""), body(""));
        const sign = (text: string) =>
          new Paragraph({
            alignment: AlignmentType.CENTER,
            indent: { left: CM(8) },
            spacing: { after: 0, line: 360 },
            children: [new TextRun({ text, font: FONT, size: PT(16) })],
          });
        children.push(sign("(ลงชื่อ)"));
        children.push(sign(`(${input.signerName})`));
        if (input.signerPosition) children.push(sign(input.signerPosition));
      }

      const doc = new Document({
        sections: [
          {
            properties: {
              page: {
                // ระเบียบงานสารบรรณ: บน ๒.๕ · ซ้าย ๓ · ขวา ๒ · ล่าง ๒ ซม.
                margin: {
                  top: CM(2.5),
                  left: CM(3),
                  right: CM(2),
                  bottom: CM(2),
                },
              },
            },
            children,
          },
        ],
      });

      const name = input.filename.endsWith(".docx")
        ? input.filename
        : `${input.filename}.docx`;
      const stored = await storeOutputBinary(
        ctx.task.rootTaskId ?? ctx.task.id,
        name,
        await Packer.toBuffer(doc),
      );

      ctx.onToolCall("save_docx", `ออกไฟล์ ${stored.filename}`);
      return (
        `บันทึกเป็นไฟล์ Word แล้ว: ${stored.filename} (${stored.sizeBytes} bytes) ` +
        `ระบบจะแนบไฟล์นี้ส่งกลับให้ผู้ใช้เอง — ตอบสั้น ๆ ว่าร่างเสร็จแล้วพอ ` +
        `ไม่ต้องพิมพ์เนื้อหนังสือซ้ำในข้อความ`
      );
    },
  });
}
