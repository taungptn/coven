import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { listTaskFiles } from "../../db/repo.js";
import { listOutputFiles } from "../../storage/files.js";
import type { ToolContext } from "../types.js";

export function makeListTaskFiles(ctx: ToolContext) {
  return betaZodTool({
    name: "list_task_files",
    description:
      "แสดงไฟล์ที่ผู้ใช้แนบมากับงานนี้ พร้อมชนิดและขนาดไฟล์ " +
      "และไฟล์ผลงานที่ขั้นก่อนหน้าของงานชิ้นเดียวกันสร้างไว้",
    inputSchema: z.object({}),
    run: async () => {
      ctx.onToolCall("list_task_files", "ดูรายการไฟล์แนบ");

      const [files, outputs] = await Promise.all([
        listTaskFiles(ctx.task.id),
        // ผลงานเก็บที่เดียวต่อ "งานหนึ่งชิ้น" ขั้นถัดไปจึงหยิบของขั้นก่อนได้
        listOutputFiles(ctx.task.rootTaskId ?? ctx.task.id),
      ]);

      if (files.length === 0 && outputs.length === 0) {
        return "งานนี้ไม่มีไฟล์แนบ";
      }

      const parts: string[] = [];
      if (files.length > 0) {
        parts.push(
          "ไฟล์ที่แนบมากับงาน:\n" +
            files
              .map(
                (file) =>
                  `- ${file.filename} (${file.mimeType}, ${file.sizeBytes} bytes)`,
              )
              .join("\n"),
        );
      }
      if (outputs.length > 0) {
        parts.push(
          "ไฟล์ผลงานของงานชิ้นนี้ (ขั้นก่อนหน้าสร้างไว้ อ่านด้วย read_task_file ได้):\n" +
            outputs
              .map((file) => `- ${file.filename} (${file.sizeBytes} bytes)`)
              .join("\n"),
        );
      }
      return parts.join("\n\n");
    },
  });
}
