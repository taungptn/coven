import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { storeOutputFile } from "../../storage/files.js";
import type { ToolContext } from "../types.js";

export function makeSaveOutput(ctx: ToolContext) {
  return betaZodTool({
    name: "save_output",
    description:
      "บันทึกผลงานที่เขียนเสร็จแล้วเป็นไฟล์ เช่น .md หรือ .txt " +
      "ใช้เมื่อผู้ใช้ขอเป็นไฟล์ หรือเนื้อหายาวมากจนควรเก็บแยก " +
      "ไม่ต้องใช้กับคำตอบสั้น ๆ ทั่วไป",
    inputSchema: z.object({
      filename: z
        .string()
        .describe("ชื่อไฟล์พร้อมนามสกุล เช่น แผนการสอน.md"),
      content: z.string().describe("เนื้อหาไฟล์"),
    }),
    run: async (input) => {
      // เก็บที่ของ "งานหนึ่งชิ้น" ขั้นถัดไปในสายพานจึงหยิบไปใช้ต่อได้
      const stored = await storeOutputFile(
        ctx.task.rootTaskId ?? ctx.task.id,
        input.filename,
        input.content,
      );
      ctx.onToolCall("save_output", `บันทึกไฟล์ ${stored.filename}`);
      return `บันทึกแล้ว: ${stored.filename} (${stored.sizeBytes} bytes)`;
    },
  });
}
