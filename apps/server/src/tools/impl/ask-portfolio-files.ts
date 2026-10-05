import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { findPortfolioFiles } from "../../db/portfolio.js";
import { askPortfolioFiles } from "../../portfolio/ask.js";
import type { ToolContext } from "../types.js";

/** อ่านพร้อมกันได้ไม่เกินนี้ — ปพ.5 ทั้งชุดของหนึ่งภาคเรียนพอดี และกันค่าอ่านพุ่งจากรหัสรายการใหญ่ ๆ */
const MAX_FILES = 8;

/**
 * เปิดไฟล์จริงในพอร์ตมาตอบคำถามที่ดัชนีไม่มีคำตอบ — **อ่านอย่างเดียว · มีค่าอ่านไฟล์ทุกครั้ง**
 *
 * ข้อมูลส่วนตัวของเจ้าของระบบ (ปพ.5 มีชื่อและคะแนนนักเรียน) — ให้โฟ้ดโฟ้ดเท่านั้น เหมือนเครื่องมือพอร์ตตัวอื่น
 */
export function makeAskPortfolioFiles(ctx: ToolContext) {
  return betaZodTool({
    name: "ask_portfolio_files",
    description:
      "เปิดไฟล์จริงในพอร์ตงาน (PDF/รูป) แล้วตอบคำถามที่ดัชนีตอบไม่ได้ — เช่น ผลการเรียนหรือคะแนนรายคน " +
      "จำนวนนักเรียนที่ได้ 0/ร/มส รายชื่อ ข้อความหรือเลขที่ในคำสั่ง\n\n" +
      "หารหัสไฟล์ด้วย search_portfolio ก่อนเสมอ (📎 ไฟล์ `xxxxxxxx` ในผลค้น) · " +
      "**มีค่าอ่านทุกไฟล์ทุกครั้ง** — ดัชนีมีคำตอบอยู่แล้วไม่ต้องเรียก และส่งเฉพาะไฟล์ที่เกี่ยวกับคำถาม",
    inputSchema: z.object({
      files: z
        .array(z.string())
        .min(1)
        .max(MAX_FILES)
        .describe("รหัสไฟล์ 8 ตัวจากผลของ search_portfolio (รหัสรายการ = ทุกไฟล์ของรายการนั้น)"),
      question: z
        .string()
        .min(1)
        .describe("คำถามเต็ม ๆ พร้อมบริบทที่ตัวอ่านไฟล์ต้องรู้ เช่น ชั้น ห้อง วิชา"),
    }),
    run: async (input) => {
      const files = await findPortfolioFiles(input.files, MAX_FILES);
      if (files.length === 0) {
        return "ไม่พบไฟล์ตามรหัสนี้ — ค้นด้วย search_portfolio ก่อน แล้วใช้รหัสหลัง 📎 ไฟล์";
      }
      ctx.onToolCall("ask_portfolio_files", `เปิดไฟล์ในพอร์ต ${files.length} ไฟล์`);
      return askPortfolioFiles({ files, question: input.question, taskId: ctx.task.id });
    },
  });
}
