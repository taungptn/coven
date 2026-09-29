import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import {
  countByIndicator,
  halfLabel,
  isIsoDate,
  periodsAround,
  renderEntries,
  searchEntries,
  todayIso,
  vpaIndicators,
} from "../../db/portfolio.js";
import type { ToolContext } from "../types.js";

/**
 * ค้นพอร์ตงานของเจ้าของระบบ — **อ่านอย่างเดียว**
 *
 * คำถามเรื่องผลงาน ("เดือนนี้ทำอะไรไปบ้าง" "ข้อ 1.4 มีอะไรแล้ว") ต้องตอบจากตารางเสมอ
 * ไม่ใช่จากประวัติแชท — ประวัติจำได้แค่สิบตา และไม่เห็นสิ่งที่จดไว้ในเธรดอื่น
 *
 * ขอสรุปรายตัวชี้วัดได้ นับในฐานข้อมูล ไม่ส่งทุกรายการไปให้โมเดลนับเอง (นับของยาวพลาดได้)
 */
export async function makeSearchPortfolio(_ctx: ToolContext) {
  const indicators = await vpaIndicators();
  const today = todayIso();
  const { thisHalf, lastHalf, thisYear } = periodsAround(today);

  return betaZodTool({
    name: "search_portfolio",
    description:
      "ค้นพอร์ตงานของเจ้าของระบบ — ใช้ทุกครั้งที่ถูกถามว่าเคยทำอะไร มีผลงานอะไร " +
      "หรือตัวชี้วัดไหนยังว่าง อย่าตอบจากความจำหรือบทสนทนาเก่า\n\n" +
      `วันนี้คือ ${today}\n` +
      "พอร์ตแบ่งตามครึ่งปีงบประมาณ — " +
      `ครึ่งปีนี้ (${halfLabel(thisHalf.half)} ปีงบ ${thisHalf.fiscalYear}) = ${thisHalf.from} ถึง ${thisHalf.to} · ` +
      `ครึ่งปีก่อน = ${lastHalf.from} ถึง ${lastHalf.to} · ` +
      `ทั้งปีงบ ${thisYear.fiscalYear} = ${thisYear.from} ถึง ${thisYear.to}\n` +
      "ผู้ใช้พูดถึง \"รอบนี้\" หรือ \"ครึ่งปีนี้\" ให้ใช้ช่วงครึ่งปีนี้ · ไม่ใส่เงื่อนไขเลย = รายการล่าสุด",
    inputSchema: z.object({
      from: z.string().optional().describe("ตั้งแต่วันที่ YYYY-MM-DD (ค.ศ.)"),
      to: z.string().optional().describe("ถึงวันที่ YYYY-MM-DD (ค.ศ.)"),
      indicator: z.string().optional().describe("รหัสตัวชี้วัด เช่น \"1.4\""),
      tag: z.string().optional().describe("แท็ก"),
      text: z.string().optional().describe("คำที่อยู่ในชื่อหรือรายละเอียด"),
      summary: z
        .boolean()
        .optional()
        .describe("true = นับจำนวนรายการต่อตัวชี้วัดในช่วงนั้น (ไม่ระบุช่วง = ครึ่งปีนี้) แทนการคืนรายการ"),
    }),
    run: async (input) => {
      for (const value of [input.from, input.to]) {
        if (value && !isIsoDate(value)) {
          return `วันที่ "${value}" ไม่ใช่รูปแบบ YYYY-MM-DD — วันนี้คือ ${today}`;
        }
      }

      if (input.summary) {
        const from = input.from ?? thisHalf.from;
        const to = input.to ?? thisHalf.to;
        const counts = await countByIndicator(from, to);
        const lines = indicators.map((row) => {
          const n = counts.get(row.code) ?? 0;
          return `${n > 0 ? "✅" : "⬜"} ${row.code} ${row.name} — ${n} รายการ`;
        });
        return `จำนวนรายการต่อตัวชี้วัด ${from} ถึง ${to}\n${lines.join("\n")}`;
      }

      const hasFilter = Boolean(
        input.from || input.to || input.indicator || input.tag || input.text,
      );
      const entries = await searchEntries({
        ...(input.from ? { from: input.from } : {}),
        ...(input.to ? { to: input.to } : {}),
        ...(input.indicator ? { indicator: input.indicator.trim() } : {}),
        ...(input.tag ? { tag: input.tag.trim().replace(/^#/, "") } : {}),
        ...(input.text ? { text: input.text } : {}),
        // มีเงื่อนไข = อยากเห็นทั้งช่วงเรียงตามเวลา · ไม่มี = ดูล่าสุด
        order: hasFilter ? "old" : "new",
        limit: hasFilter ? 100 : 15,
      });

      if (entries.length === 0) return "ไม่พบรายการในพอร์ตงานตามเงื่อนไขนี้";
      return (
        `พบ ${entries.length} รายการ${entries.length >= 100 ? " (ตัดที่ 100 — แคบช่วงลงถ้าต้องการครบ)" : ""}\n` +
        renderEntries(entries)
      );
    },
  });
}
