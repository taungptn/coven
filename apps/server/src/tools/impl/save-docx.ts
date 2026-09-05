import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
  type ISectionOptions,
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
 * **สามชนิดคือสามเลย์เอาต์ ไม่ใช่หัวกระดาษต่างกันเฉย ๆ**
 * เดิมโค้ดนี้ทำบันทึกข้อความไว้ถูกแบบเดียว แล้วเอาโครงเดียวกันไปใช้กับหนังสือภายนอก
 * กับคำสั่งด้วย ซึ่งผิดตั้งแต่โครง — คำสั่งไม่มีคำว่า "เรียน" หนังสือภายนอกต้องมี
 * บล็อกที่อยู่ขวาบนกับคำลงท้าย ส่วนบันทึกข้อความต้องมี "ที่" กับ "วันที่" บรรทัดเดียวกัน
 * จึงแยกเป็นสามฟังก์ชัน ไม่ใช่ if/else ในฟังก์ชันเดียว
 *
 * **ฟอนต์:** อ้างชื่อ TH Sarabun New ไม่ได้ฝังมาในไฟล์ เครื่องที่เปิดต้องมีฟอนต์นี้
 * (ปกติมีอยู่แล้วทุกเครื่องในหน่วยงานราชการ) ไม่มีก็ยังอ่านได้ Word เลือกใกล้เคียงให้
 *
 * **ตราครุฑ:** ยังไม่ฝังรูปให้ — เว้นที่ว่างความสูงเท่าครุฑไว้ตามระเบียบ
 * (๓ ซม. สำหรับหนังสือภายนอกและคำสั่ง · ๑.๕ ซม. สำหรับบันทึกข้อความ)
 * ผู้ใช้วางบนกระดาษหัวจดหมายของโรงเรียน หรือวางรูปครุฑทับที่ว่างนั้นใน Word ได้
 */

/** ระเบียบงานสารบรรณ: พาดหัว ๒๙ pt · ชื่อช่องของบันทึกข้อความ ๒๐ pt · เนื้อความ ๑๖ pt */
const PT = (n: number): number => n * 2; // docx นับขนาดเป็นครึ่งพอยต์
const FONT = "TH Sarabun New";
const CM = (n: number): number => Math.round(n * 567); // twip

/** ย่อหน้าเนื้อความราชการย่อหน้าแรกเยื้อง ๒.๕ ซม. ตามที่ใช้กันจริง */
const INDENT = CM(2.5);
/** บล็อกลงชื่อและคำลงท้ายอยู่ค่อนไปทางขวา — เยื้องซ้ายราวครึ่งหน้ากระดาษ */
const SIGN_INDENT = CM(8);

interface TextOptions {
  indent?: boolean;
  align?: "center" | "right";
  bold?: boolean;
  size?: number;
  spaceAfter?: number;
  leftIndent?: number;
}

function line(text: string, opts: TextOptions = {}): Paragraph {
  return new Paragraph({
    alignment:
      opts.align === "center"
        ? AlignmentType.CENTER
        : opts.align === "right"
          ? AlignmentType.RIGHT
          : undefined,
    indent: {
      ...(opts.indent ? { firstLine: INDENT } : {}),
      ...(opts.leftIndent ? { left: opts.leftIndent } : {}),
    },
    spacing: { after: opts.spaceAfter ?? 0, line: 360 },
    children: [
      new TextRun({
        text,
        font: FONT,
        size: PT(opts.size ?? 16),
        bold: opts.bold ?? false,
      }),
    ],
  });
}

const blank = (): Paragraph => line("");

/**
 * ที่ว่างของตราครุฑ — เว้นความสูงไว้ให้เท่าของจริง
 *
 * เว้นเป็นบรรทัดว่างที่ตั้งความสูงไว้ ไม่ใช่ปล่อยว่างเปล่า ๆ เพราะถ้าไม่กันที่ไว้
 * แล้วผู้ใช้วางรูปครุฑทับทีหลัง เนื้อหาทั้งหน้าจะเลื่อนลงไปหมด
 */
function garuda(heightCm: number): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 0, line: Math.round(heightCm * 567 * 0.72) },
    children: [new TextRun({ text: "", font: FONT, size: PT(16) })],
  });
}

/** ชื่อช่องหัวบันทึกข้อความ: ชื่อช่องหนา ๒๐ pt แล้วตามด้วยเนื้อ ๑๖ pt */
function fieldRun(label: string, value: string): TextRun[] {
  return [
    new TextRun({ text: label, font: FONT, size: PT(20), bold: true }),
    new TextRun({ text: `  ${value}`, font: FONT, size: PT(16) }),
  ];
}

function field(label: string, value: string): Paragraph {
  return new Paragraph({
    spacing: { after: 0, line: 360 },
    children: fieldRun(label, value),
  });
}

/**
 * บล็อกลงชื่อ — เว้นที่เซ็นจริงสามบรรทัด แล้วตามด้วย (ชื่อ) และตำแหน่ง
 *
 * ไม่พิมพ์คำว่า "(ลงชื่อ)" ลงไป เพราะนั่นเป็นของ **แบบฟอร์มเปล่า** ที่รอคนกรอก
 * ส่วนนี่คือหนังสือที่ร่างเสร็จแล้วเอาไปเสนอเซ็น — ที่ต้องมีคือช่องว่างให้เซ็น
 */
function signature(name?: string, position?: string): Paragraph[] {
  if (!name) return [];
  const out = [blank(), blank(), blank()];
  out.push(line(`(${name})`, { align: "center", leftIndent: SIGN_INDENT }));
  if (position) {
    out.push(line(position, { align: "center", leftIndent: SIGN_INDENT }));
  }
  return out;
}

/** บันทึกข้อความ — ครุฑ ๑.๕ ซม. · หัวสี่ช่อง · "ที่" กับ "วันที่" อยู่บรรทัดเดียวกัน */
function memoDoc(input: DocInput): Array<Paragraph | Table> {
  return [
    garuda(1.5),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
      children: [
        new TextRun({ text: "บันทึกข้อความ", font: FONT, size: PT(29), bold: true }),
      ],
    }),
    field("ส่วนราชการ", input.division ?? ""),
    // ระเบียบกำหนดให้ "ที่" กับ "วันที่" อยู่บรรทัดเดียวกัน คนละครึ่งหน้า
    new Paragraph({
      spacing: { after: 0, line: 360 },
      tabStops: [{ type: TabStopType.LEFT, position: CM(8) }],
      children: [
        ...fieldRun("ที่", input.docNumber ?? ""),
        new TextRun({ text: "\t", font: FONT, size: PT(16) }),
        ...fieldRun("วันที่", input.date ?? ""),
      ],
    }),
    field("เรื่อง", input.subject),
    blank(),
    // "เรียน" ไม่ใช่ช่องหัวกระดาษ เป็นคำขึ้นต้นของเนื้อความ จึงเป็น ๑๖ pt ธรรมดา
    line(`เรียน  ${input.to ?? ""}`),
    blank(),
    ...input.paragraphs.map((text) => line(text.trim(), { indent: true })),
    ...(input.closing ? [blank(), line(input.closing, { indent: true })] : []),
    ...signature(input.signerName, input.signerPosition),
  ];
}

/**
 * หนังสือภายนอก — ครุฑ ๓ ซม. · เลขที่ซ้าย ที่อยู่ขวา · วันที่กลาง · คำลงท้าย · ท้ายเรื่อง
 *
 * บล็อกซ้าย-ขวาใช้ตารางไร้เส้น ไม่ใช่ tab stop เพราะที่อยู่มีหลายบรรทัด
 * ถ้าใช้ tab บรรทัดที่สองของที่อยู่จะไหลกลับไปชิดซ้าย
 */
function externalDoc(input: DocInput): Array<Paragraph | Table> {
  const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const cellBorders = {
    top: noBorder,
    bottom: noBorder,
    left: noBorder,
    right: noBorder,
  };

  const address = (input.senderAddress ?? "")
    .split("\n")
    .map((text) => text.trim())
    .filter((text) => text.length > 0);

  return [
    garuda(3),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: cellBorders,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              borders: cellBorders,
              width: { size: 50, type: WidthType.PERCENTAGE },
              children: [line(input.docNumber ?? "ที่ ")],
            }),
            new TableCell({
              borders: cellBorders,
              width: { size: 50, type: WidthType.PERCENTAGE },
              children:
                address.length > 0 ? address.map((text) => line(text)) : [blank()],
            }),
          ],
        }),
      ],
    }),
    blank(),
    ...(input.date ? [line(input.date, { align: "center" }), blank()] : []),
    line(`เรื่อง  ${input.subject}`),
    ...(input.to ? [line(`เรียน  ${input.to}`)] : []),
    ...(input.refer ? [line(`อ้างถึง  ${input.refer}`)] : []),
    ...(input.enclosure ? [line(`สิ่งที่ส่งมาด้วย  ${input.enclosure}`)] : []),
    blank(),
    ...input.paragraphs.map((text) => line(text.trim(), { indent: true })),
    blank(),
    // คำลงท้ายอยู่ค่อนไปทางขวา เหนือบล็อกลงชื่อ
    line(input.closing ?? "ขอแสดงความนับถือ", {
      align: "center",
      leftIndent: SIGN_INDENT,
    }),
    ...signature(input.signerName, input.signerPosition),
    blank(),
    blank(),
    // ท้ายเรื่อง: ส่วนราชการเจ้าของเรื่องกับเบอร์ติดต่อ ชิดซ้ายล่างสุด
    ...(input.division ? [line(input.division)] : []),
    ...(input.phone ? [line(`โทร. ${input.phone}`)] : []),
    ...(input.fax ? [line(`โทรสาร ${input.fax}`)] : []),
  ];
}

/**
 * คำสั่ง — ครุฑ ๓ ซม. · หัวเรื่องกลางหน้าสามบรรทัด · เส้นคั่น · **ไม่มีคำว่า "เรียน"**
 *
 * "เรียน" คือคำขึ้นต้นถึงผู้รับ แต่คำสั่งไม่ได้เขียนถึงใครคนหนึ่ง มันสั่งการ
 * ใส่ไปคือผิดชนิดหนังสือ ไม่ใช่แค่ผิดตำแหน่ง
 */
function orderDoc(input: DocInput): Array<Paragraph | Table> {
  const heading = (text: string) =>
    line(text, { align: "center", size: 20, bold: true });

  return [
    garuda(3),
    heading(input.orderHeading ?? "คำสั่ง"),
    ...(input.docNumber ? [heading(input.docNumber)] : []),
    blank(),
    heading(`เรื่อง  ${input.subject}`),
    // เส้นคั่นสั้น ๆ กลางหน้าใต้ชื่อเรื่อง ตามแบบคำสั่งราชการ
    new Paragraph({
      alignment: AlignmentType.CENTER,
      indent: { left: CM(5), right: CM(5) },
      spacing: { after: 240, line: 360 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: "000000" },
      },
      children: [new TextRun({ text: "", font: FONT, size: PT(16) })],
    }),
    ...input.paragraphs.map((text) => line(text.trim(), { indent: true })),
    blank(),
    ...(input.orderedOn
      ? [line(`สั่ง ณ วันที่ ${input.orderedOn}`, {
          align: "center",
          leftIndent: SIGN_INDENT,
        })]
      : []),
    ...signature(input.signerName, input.signerPosition),
  ];
}

const schema = z.object({
  filename: z
    .string()
    .describe("ชื่อไฟล์พร้อมนามสกุล .docx เช่น คำสั่ง-ไปราชการ-๑๑๓.docx"),
  docType: z
    .enum(["บันทึกข้อความ", "หนังสือภายนอก", "คำสั่ง"])
    .describe(
      "ชนิดหนังสือ — **คุมทั้งเลย์เอาต์ ไม่ใช่แค่หัวกระดาษ** " +
        "บันทึกข้อความ = ติดต่อภายใน · หนังสือภายนอก = ถึงหน่วยงานอื่น · คำสั่ง = สั่งการ",
    ),
  docNumber: z
    .string()
    .optional()
    .describe(
      'เลขที่หนังสือ ใส่คำนำหน้ามาด้วย เช่น "ที่ ศธ ๐๔๓๔๖.๓๕/๒๔๗" ' +
        'หรือ "ที่ ๑๑๓/๒๕๖๙" สำหรับคำสั่ง (บันทึกข้อความใส่แค่เลข ระบบเติม "ที่" ให้)',
    ),
  date: z.string().optional().describe('วันที่แบบไทย เช่น "๖ กันยายน ๒๕๖๙"'),
  subject: z.string().describe("เรื่อง"),
  to: z
    .string()
    .optional()
    .describe('ผู้รับ เช่น "ผู้อำนวยการโรงเรียน..." — คำสั่งไม่ต้องใส่ ไม่มีคำขึ้นต้น'),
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
    .describe(
      'บันทึกข้อความ: ย่อหน้าปิด เช่น "จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ" · ' +
        'หนังสือภายนอก: คำลงท้าย ไม่ใส่ = "ขอแสดงความนับถือ"',
    ),
  division: z
    .string()
    .optional()
    .describe(
      "ส่วนราชการเจ้าของเรื่อง — บันทึกข้อความขึ้นหัวกระดาษ · หนังสือภายนอกลงท้ายเรื่อง",
    ),
  senderAddress: z
    .string()
    .optional()
    .describe(
      "หนังสือภายนอกเท่านั้น: ที่อยู่ผู้ส่งที่มุมขวาบน ขึ้นบรรทัดใหม่ด้วย \\n " +
        "(ชื่อโรงเรียน / เลขที่ หมู่ ตำบล / อำเภอ จังหวัด รหัสไปรษณีย์)",
    ),
  phone: z.string().optional().describe("หนังสือภายนอกเท่านั้น: เบอร์โทรท้ายเรื่อง"),
  fax: z.string().optional().describe("หนังสือภายนอกเท่านั้น: โทรสารท้ายเรื่อง"),
  refer: z.string().optional().describe("หนังสือภายนอกเท่านั้น: อ้างถึง (ถ้ามี)"),
  enclosure: z
    .string()
    .optional()
    .describe("หนังสือภายนอกเท่านั้น: สิ่งที่ส่งมาด้วย (ถ้ามี)"),
  orderHeading: z
    .string()
    .optional()
    .describe(
      'คำสั่งเท่านั้น: บรรทัดหัวเรื่อง เช่น "คำสั่งโรงเรียนมัธยมพัชรกิติยาภา ๓ สุราษฎร์ธานี"',
    ),
  orderedOn: z
    .string()
    .optional()
    .describe('คำสั่งเท่านั้น: วันที่ท้ายคำสั่ง ใส่แค่วันที่ ระบบเติม "สั่ง ณ วันที่" ให้'),
  signerName: z.string().optional().describe("ชื่อผู้ลงนาม (ไม่ต้องใส่วงเล็บ)"),
  signerPosition: z.string().optional().describe("ตำแหน่งผู้ลงนาม"),
});

type DocInput = z.infer<typeof schema>;

export function makeSaveDocx(ctx: ToolContext) {
  return betaZodTool({
    name: "save_docx",
    description:
      "บันทึกหนังสือราชการเป็นไฟล์ Word (.docx) ที่จัดรูปแบบตามระเบียบงานสารบรรณให้เรียบร้อยแล้ว " +
      "ผู้ใช้จะได้ไฟล์แนบกลับไปที่ช่องทางเดิม เปิดแก้ต่อใน Word ได้ทันที\n\n" +
      "ส่งมาเฉพาะ **เนื้อหา** ไม่ต้องจัดหน้าเอง ไม่ต้องใส่เว้นวรรคหรือขีดเส้นให้ตรงคอลัมน์ " +
      "ระบบจัดฟอนต์ ขนาด ระยะขอบ และย่อหน้าให้ตามระเบียบ\n\n" +
      "**สามชนิดใช้เลย์เอาต์คนละแบบ** เลือก docType ให้ถูกก่อน แล้วส่งช่องเฉพาะของชนิดนั้นมาด้วย\n\n" +
      "ยังไม่ฝังตราครุฑให้ — เว้นที่ไว้ตามขนาดจริง ต้องบอกผู้ใช้ทุกครั้งว่าให้วางครุฑ " +
      "หรือพิมพ์บนกระดาษหัวจดหมายของหน่วยงานเอง",
    inputSchema: schema,
    run: async (input) => {
      const children =
        input.docType === "บันทึกข้อความ"
          ? memoDoc(input)
          : input.docType === "คำสั่ง"
            ? orderDoc(input)
            : externalDoc(input);

      const section: ISectionOptions = {
        properties: {
          page: {
            // ระเบียบงานสารบรรณ: บน ๒.๕ · ซ้าย ๓ · ขวา ๒ · ล่าง ๒ ซม.
            margin: { top: CM(2.5), left: CM(3), right: CM(2), bottom: CM(2) },
          },
        },
        children,
      };

      const name = input.filename.endsWith(".docx")
        ? input.filename
        : `${input.filename}.docx`;
      const stored = await storeOutputBinary(
        ctx.task.rootTaskId ?? ctx.task.id,
        name,
        await Packer.toBuffer(new Document({ sections: [section] })),
      );

      ctx.onToolCall("save_docx", `ออกไฟล์ ${stored.filename}`);
      return (
        `บันทึกเป็นไฟล์ Word แล้ว: ${stored.filename} (${stored.sizeBytes} bytes) ` +
        `ระบบจะแนบไฟล์นี้ส่งกลับให้ผู้ใช้เอง — ตอบสั้น ๆ ว่าร่างเสร็จแล้วพอ ` +
        `ไม่ต้องพิมพ์เนื้อหนังสือซ้ำในข้อความ ` +
        `และบอกผู้ใช้ว่ายังไม่มีตราครุฑในไฟล์ ต้องวางเองหรือพิมพ์บนกระดาษหัวจดหมาย`
      );
    },
  });
}
