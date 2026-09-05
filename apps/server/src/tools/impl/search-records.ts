import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import {
  currentPeriod,
  listRecords,
  periodRange,
  summarizeByStaff,
  summarizeRecords,
  type ListRecordsFilter,
} from "../../db/admin.js";
import { RECORD_TYPES } from "../../db/record-types.js";
import type { ToolContext } from "../types.js";

/**
 * ค้นฐานข้อมูลผลงาน — **อ่านอย่างเดียว**
 *
 * คำถามเชิงข้อมูล ("ครูพุทธินันท์รายงานเข้ามากี่ใบ") ต้องตอบจากตาราง ไม่ใช่จากความทรงจำ
 * ของใคร — น้องมุดสังรู้แค่ใบที่ตัวเองอ่าน ไม่รู้ใบที่ผู้ดูแลกรอกเองจากหน้า dashboard
 * ความทรงจำของเอเจ้นท์จึงตอบคำถามแบบนี้ไม่ได้เลย ไม่ว่าจะใส่ความจำให้ดีแค่ไหน
 *
 * **ให้เฉพาะโฟ้ดโฟ้ด ห้ามให้น้องมุดสัง** — มุดสังคุยกับครูทุกคนทาง LINE ถ้าค้นข้ามคนได้
 * ครูจะถามผลงานของเพื่อนได้ทันที ส่วนโฟ้ดโฟ้ดคุยกับเจ้าของระบบคนเดียว
 * (บังคับที่ allowedTools ใน agents/definitions ไม่ใช่ที่พรอมป์)
 *
 * โมเดลไม่ได้เขียน SQL เอง ส่งมาเป็นเงื่อนไขที่กำหนดไว้ แล้วโค้ดประกอบคำสั่งให้
 */
export function makeSearchRecords(ctx: ToolContext) {
  const typeList = RECORD_TYPES.map((type) => `${type.id} = ${type.label}`).join(
    " · ",
  );
  const now = currentPeriod();

  return betaZodTool({
    name: "search_records",
    description:
      "ค้นตารางผลงานของบุคลากร (เกียรติบัตร รางวัล การอบรม การไปราชการ) " +
      "คืนตัวเลขสรุปพร้อมตัวอย่างรายการ หรือแยกเป็นรายคนก็ได้ " +
      "ใช้ตอบคำถามเชิงข้อมูลทุกครั้ง อย่าเดาจากความจำหรือจากบทสนทนาเก่า\n\n" +
      `หมวด: ${typeList}\n` +
      `ปีงบปัจจุบันคือ ${now.fiscalYear} (ปีงบเริ่ม ๑ ต.ค.)\n\n` +
      "อ่านอย่างเดียว แก้ไขข้อมูลไม่ได้ — การแก้ยังอยู่ที่หน้า dashboard เท่านั้น",
    inputSchema: z.object({
      search: z
        .string()
        .optional()
        .describe(
          "คำค้น — ชื่อครู ชื่อเรื่อง หน่วยงาน ชื่องาน หรือแท็ก (ขึ้นต้นด้วย #)",
        ),
      recordType: z
        .enum(["development", "honor", "other"])
        .optional()
        .describe("หมวดของผลงาน"),
      fiscalYear: z
        .number()
        .int()
        .optional()
        .describe(`ปีงบประมาณ พ.ศ. เช่น ${now.fiscalYear}`),
      period: z
        .enum(["h1", "h2", "fiscal", "calendar"])
        .optional()
        .describe(
          "ช่วงเวลา: h1 = ครึ่งปีแรกของปีงบ (ต.ค.–มี.ค.) · h2 = ครึ่งปีหลัง (เม.ย.–ก.ย.) · " +
            "fiscal = ทั้งปีงบ · calendar = ทั้งปีปฏิทิน (ต้องใส่ fiscalYear คู่กัน)",
        ),
      from: z.string().optional().describe("วันที่เริ่ม รูปแบบ YYYY-MM-DD (ค.ศ.)"),
      to: z.string().optional().describe("วันที่สิ้นสุด รูปแบบ YYYY-MM-DD (ค.ศ.)"),
      byStaff: z
        .boolean()
        .optional()
        .describe(
          "true = แยกตัวเลขเป็นรายคนทั้งโรงเรียน รวมคนที่ยังไม่มีรายงานเลย " +
            "(ใช้ตอบว่าใครยังไม่มีผลงาน หรือใครชั่วโมงยังไม่ถึงเกณฑ์)",
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe("จำนวนตัวอย่างรายการที่ขอดู (ไม่เกิน 50 · ค่าเริ่มต้น 10)"),
    }),
    run: async (input) => {
      const filter: ListRecordsFilter = {
        search: input.search,
        recordType: input.recordType,
        fiscalYear: input.fiscalYear,
        from: input.from,
        to: input.to,
        limit: Math.min(input.limit ?? 10, 50),
      };

      /**
       * ช่วงเวลาแบบสำเร็จรูปทับ from/to เสมอ — ปีงบเริ่ม ๑ ต.ค. ซึ่งโมเดลคำนวณเองผิดบ่อย
       * (เดือน ต.ค.–ธ.ค. อยู่ในปีงบถัดไป) ให้โค้ดคิดให้จบเรื่อง
       */
      let periodLabel = "";
      if (input.period) {
        const year = input.fiscalYear ?? now.fiscalYear;
        const range = periodRange(input.period, year);
        filter.from = range.from;
        filter.to = range.to;
        // ช่วงวันที่คุมขอบเขตแล้ว ใส่ปีงบซ้ำจะตัดรายการต้นปีงบทิ้งโดยไม่ตั้งใจ
        filter.fiscalYear = undefined;
        periodLabel = `ช่วง: ${range.label}\n`;
      }

      ctx.onToolCall(
        "search_records",
        `ค้นผลงาน: ${input.search ?? input.recordType ?? "ทั้งหมด"}`,
      );

      if (input.byStaff) {
        const rows = await summarizeByStaff(filter);
        const withNone = rows.filter((row) => row.records === 0).length;
        const lines = rows.map(
          (row) =>
            `- ${row.name}: ${row.records} รายการ` +
            (row.hours > 0 ? ` · ${row.hours} ชม.` : ""),
        );
        return (
          `${periodLabel}บุคลากรทั้งหมด ${rows.length} คน · ยังไม่มีรายงานในเงื่อนไขนี้ ${withNone} คน\n\n` +
          lines.join("\n")
        );
      }

      const [summary, records] = await Promise.all([
        summarizeRecords(filter),
        listRecords(filter),
      ]);

      if (summary.records === 0) {
        return `${periodLabel}ไม่พบรายการที่ตรงกับเงื่อนไขนี้เลย`;
      }

      const lines = records.map((row) => {
        const who = row.ownerName;
        const when = row.dateText ?? row.startDate;
        const hours = row.hours ? ` · ${row.hours} ชม.` : "";
        const org = row.organizer ? ` · ${row.organizer}` : "";
        return `- ${who} | ${row.title} | ${row.activityKind} | ${when}${hours}${org}`;
      });

      return (
        `${periodLabel}พบ ${summary.records} รายการ · ` +
        `รวม ${summary.hours} ชั่วโมง · จากบุคลากร ${summary.staffReported} คน ` +
        `(ทั้งหมด ${summary.totalStaff} คน)\n\n` +
        `ตัวอย่าง ${records.length} รายการล่าสุด:\n${lines.join("\n")}` +
        (summary.records > records.length
          ? `\n\n(ยังมีอีก ${summary.records - records.length} รายการที่ไม่ได้แสดง)`
          : "")
      );
    },
  });
}
