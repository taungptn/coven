import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { addNote, listNotes } from "../../db/memory.js";
import { getProject } from "../../db/projects.js";
import type { ToolContext } from "../types.js";

/**
 * จดความรู้งานไว้ใช้ครั้งหน้า — **รอเจ้าของระบบอนุมัติก่อนถึงจะถูกใช้จริง**
 *
 * ความไม่สมมาตรคือหัวใจ: กระดานงานเขียนได้อิสระเพราะเดี๋ยวก็ปิดพร้อมงาน
 * ส่วนความจำถาวรติดตัวไปตลอด ผิดข้อเดียวจะเพี้ยนไปทุกงานหลังจากนั้น
 * โดยไม่มี error ให้ใครเห็น จึงต้องผ่านมือคนก่อน
 *
 * ห้ามใช้จำ "ข้อมูลจริง" (ใครมีผลงานอะไร ชนิดกิจกรรมมีอะไรบ้าง) — พวกนั้นอยู่ใน
 * ฐานข้อมูลที่ทุกตัวอ่านชุดเดียวกัน ถ้าจำเองวันหนึ่งจะมีความจริงสองชุดที่ขัดกัน
 * โดยไม่มีใครรู้ว่าอันไหนถูก
 */
export function makeRemember(ctx: ToolContext) {
  return betaZodTool({
    name: "remember",
    description:
      "จดความรู้ที่จะได้ใช้กับงานครั้งหน้าไว้ในความจำของตัวเอง " +
      "เช่นสำนวนที่ผู้บริหารชอบ รูปแบบที่ถูกตีกลับมาแล้ว วิธีที่ใช้ได้ผล " +
      "โน้ตจะถูกส่งให้เจ้าของระบบตรวจก่อน อนุมัติแล้วจึงถูกแนบให้คุณอ่านในงานถัดไป\n\n" +
      "ห้ามจดข้อมูลที่ฐานข้อมูลเก็บอยู่แล้ว (ทะเบียนครู ชนิดกิจกรรม หน่วยงาน " +
      "ผลงานของใคร) — ของพวกนั้นอ่านจากตารางแม่นกว่าและตรงกันทุกตัว " +
      "จดเฉพาะสิ่งที่เป็นวิธีทำงาน ไม่ใช่สิ่งที่เป็นข้อเท็จจริง",
    inputSchema: z.object({
      title: z.string().describe("หัวข้อสั้น ๆ ว่าความรู้ข้อนี้เรื่องอะไร"),
      body: z
        .string()
        .describe(
          "เนื้อความ เขียนให้ตัวคุณในอนาคตอ่านแล้วใช้ได้ทันทีโดยไม่ต้องมีบริบทของวันนี้",
        ),
      replaces: z
        .string()
        .optional()
        .describe(
          "รหัสในวงเล็บเหลี่ยมของโน้ตเดิมที่ข้อนี้เขียนแทน (ถ้ามี) " +
            "ใช้เมื่อความรู้เดิมล้าสมัยหรือกระจัดกระจายจนควรยุบเหลือข้อเดียว",
        ),
    }),
    run: async (input) => {
      /**
       * รหัสที่โมเดลเห็นเป็นแค่แปดตัวแรก (ของเต็มยาวเกินกว่าจะให้พิมพ์ถูก)
       * จึงต้องเทียบกลับกับโน้ตของตัวเองเท่านั้น — ป้องกันการอ้างข้ามเอเจ้นท์ไปในตัว
       */
      let replacesId: string | null = null;
      if (input.replaces) {
        const prefix = input.replaces.replace(/[[\]]/g, "").trim();
        const mine = await listNotes(ctx.task.agentId);
        const hit = mine.find((note) => note.id.startsWith(prefix));
        if (!hit) {
          return `ไม่พบโน้ตรหัส ${prefix} ในความจำของคุณ — จดใหม่โดยไม่ต้องใส่ replaces หรือตรวจรหัสอีกครั้ง`;
        }
        replacesId = hit.id;
      }

      /**
       * สวิตช์ "จำไว้เลย" ของกล่องนี้ — ข้ามขั้นรออนุมัติ
       *
       * มีไว้สำหรับตอนที่เจ้าของระบบนั่งคุมอยู่แล้วและอยากให้จำทันที
       * ค่าเริ่มต้นยังเป็นรออนุมัติเสมอ เพราะความจำถาวรติดตัวไปตลอด
       */
      const project = ctx.task.sourceRef
        ? await getProject(ctx.task.sourceRef)
        : undefined;
      const instant = project?.autoApprove === true;

      const note = await addNote({
        agentId: ctx.task.agentId,
        title: input.title,
        body: input.body,
        sourceTaskId: ctx.task.id,
        replacesId,
        status: instant ? "approved" : "pending",
      });

      ctx.onToolCall(
        "remember",
        instant ? `จดความจำ: ${input.title}` : `ขอจดความจำ: ${input.title}`,
      );
      return instant
        ? `จดเข้าความจำถาวรแล้ว (รหัส ${note.id.slice(0, 8)}) — กล่องนี้เปิดโหมด "จำไว้เลย" อยู่`
        : `จดไว้แล้ว (รหัส ${note.id.slice(0, 8)}) รอเจ้าของระบบตรวจก่อน ` +
          `อนุมัติแล้วจะถูกแนบให้คุณอ่านในงานถัดไป — ครั้งนี้ยังทำงานต่อตามที่รู้อยู่เดิม`;
    },
  });
}
