import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { addProjectNote, getProject } from "../../db/projects.js";
import { addBoardNote } from "../../db/work.js";
import type { ToolContext } from "../types.js";

/**
 * เขียนของกลางไว้บนกระดานของงานชิ้นนี้
 *
 * กระดานปิดพร้อมงาน — ของที่เขียนตรงนี้ไม่ไหลเข้าความจำถาวรของใคร
 * จึงเขียนได้อิสระ ไม่ต้องผ่านการอนุมัติ ตรงข้ามกับความรู้ถาวรที่ติดตัวไปตลอด
 *
 * ระบบเขียนบรีฟตอนส่งต่อและผลตอนงานเสร็จให้เองอยู่แล้ว tool นี้จึงมีไว้สำหรับ
 * "ของที่เอเจ้นท์อยากบอกขั้นถัดไป" ซึ่งระบบเดาแทนไม่ได้ เช่นข้อจำกัดที่เพิ่งเจอ
 * หรือทางที่ลองแล้วไม่เวิร์ก
 */
export function makeWriteBoardNote(ctx: ToolContext) {
  return betaZodTool({
    name: "write_board_note",
    description:
      "จดสิ่งที่คนทำงานขั้นถัดไปควรรู้ลงกระดานของงานชิ้นนี้ หรือลงบันทึกของโปรเจกต์ " +
      "ทุกเอเจ้นท์ที่ร่วมงานเดียวกันจะเห็น และจะหยุดถูกใช้เมื่องาน/กล่องนั้นจบ " +
      "อย่าจดข้อมูลที่อยู่ในฐานข้อมูลอยู่แล้ว (เช่นทะเบียนครู ชนิดกิจกรรม) — อ่านจากตารางแม่นกว่า",
    inputSchema: z.object({
      title: z.string().describe("หัวข้อสั้น ๆ ว่าโน้ตนี้เรื่องอะไร"),
      body: z
        .string()
        .describe("เนื้อความ เขียนให้คนที่ไม่เห็นบทสนทนานี้อ่านแล้วเข้าใจ"),
      scope: z
        .enum(["งานนี้", "โปรเจกต์"])
        .optional()
        .describe(
          "\"งานนี้\" (ค่าเริ่มต้น) = หายไปพร้อมงานชิ้นนี้ · " +
            "\"โปรเจกต์\" = อยู่กับเธรดนี้จนกว่าจะปิดกล่อง งานชิ้นถัด ๆ ไปในเธรดเดียวกันจะเห็นด้วย",
        ),
    }),
    run: async (input) => {
      /**
       * ขอบเขตของโน้ตคือขอบเขตของอายุมัน — งานชิ้นนี้ หรือทั้งกล่อง
       * ทั้งสองอย่างไม่แตะความจำถาวร ซึ่งเป็นเหตุผลที่เขียนได้อิสระทั้งคู่
       */
      if (input.scope === "โปรเจกต์") {
        if (!ctx.task.sourceRef) {
          return "งานนี้ไม่ได้อยู่ในเธรดไหน จึงไม่มีโปรเจกต์ให้จด — จดลงกระดานของงานแทนได้";
        }
        const project = await getProject(ctx.task.sourceRef);
        if (project?.status === "closed") {
          return "กล่องของโปรเจกต์นี้ปิดไปแล้ว จดเพิ่มไม่ได้ — ถ้าสำคัญพอควรจำถาวร ให้ใช้ remember";
        }
        await addProjectNote({
          sourceRef: ctx.task.sourceRef,
          agentId: ctx.task.agentId,
          taskId: ctx.task.id,
          title: input.title,
          body: input.body,
        });
        ctx.onToolCall("write_board_note", `จดลงโปรเจกต์: ${input.title}`);
        return "จดลงบันทึกของโปรเจกต์แล้ว งานถัด ๆ ไปในเธรดนี้จะเห็นจนกว่าจะปิดกล่อง";
      }

      await addBoardNote({
        rootTaskId: ctx.task.rootTaskId ?? ctx.task.id,
        taskId: ctx.task.id,
        agentId: ctx.task.agentId,
        kind: "note",
        title: input.title,
        body: input.body,
      });

      ctx.onToolCall("write_board_note", `จดกระดาน: ${input.title}`);
      return "จดลงกระดานงานแล้ว ขั้นถัดไปของงานนี้จะเห็นด้วย";
    },
  });
}
