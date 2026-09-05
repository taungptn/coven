import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { listTaskFiles } from "../../db/repo.js";
import {
  isTextMime,
  listOutputFiles,
  readStoredFile,
} from "../../storage/files.js";
import type { ToolContext } from "../types.js";

/** กันไฟล์ข้อความก้อนใหญ่กินคอนเท็กซ์จนเต็ม */
const MAX_CHARS = 200_000;

export function makeReadTaskFile(ctx: ToolContext) {
  return betaZodTool({
    name: "read_task_file",
    description:
      "อ่านเนื้อหาไฟล์ข้อความที่แนบมากับงานนี้ (txt, md, csv, json, xml) " +
      "หรือไฟล์ผลงานที่ขั้นก่อนหน้าของงานชิ้นเดียวกันสร้างไว้ " +
      "ไฟล์ PDF และรูปภาพไม่ต้องใช้ tool นี้ เพราะแนบมาในข้อความให้แล้ว",
    inputSchema: z.object({
      filename: z.string().describe("ชื่อไฟล์ที่ต้องการอ่าน"),
    }),
    run: async (input) => {
      ctx.onToolCall("read_task_file", `อ่านไฟล์ ${input.filename}`);

      const files = await listTaskFiles(ctx.task.id);
      const file = files.find((candidate) => candidate.filename === input.filename);

      if (!file) {
        /**
         * ไม่เจอในไฟล์แนบ ให้ลองในผลงานของงานชิ้นเดียวกันต่อ
         *
         * ขั้นถัดไปในสายพานต้องหยิบของที่ขั้นก่อนเขียนไว้ได้ ไม่งั้นต้องส่งเนื้อไฟล์
         * ต่อกันผ่านโมเดล ซึ่งทั้งแพงและเพี้ยนได้ทุกทอด
         */
        const outputs = await listOutputFiles(ctx.task.rootTaskId ?? ctx.task.id);
        const output = outputs.find((o) => o.filename === input.filename);
        if (output) {
          const text = (await readStoredFile(output.path)).toString("utf8");
          return text.length > MAX_CHARS
            ? `${text.slice(0, MAX_CHARS)}\n\n[...ตัดที่ ${MAX_CHARS} ตัวอักษร จากทั้งหมด ${text.length}]`
            : text;
        }

        const available = [
          ...files.map((candidate) => candidate.filename),
          ...outputs.map((o) => o.filename),
        ].join(", ");
        return `ไม่พบไฟล์ "${input.filename}" — ไฟล์ที่มี: ${available || "ไม่มีไฟล์แนบ"}`;
      }

      if (!isTextMime(file.mimeType)) {
        return `ไฟล์ "${file.filename}" เป็น ${file.mimeType} ไม่ใช่ไฟล์ข้อความ — เนื้อหาแนบมาในข้อความให้แล้ว`;
      }

      const buffer = await readStoredFile(file.storagePath);
      const text = buffer.toString("utf8");

      if (text.length > MAX_CHARS) {
        return `${text.slice(0, MAX_CHARS)}\n\n[...ตัดที่ ${MAX_CHARS} ตัวอักษร จากทั้งหมด ${text.length}]`;
      }
      return text;
    },
  });
}
