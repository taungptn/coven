import type { TaskSource } from "@coven/shared";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { listAgents } from "../../agents/registry.js";
import { addTaskEvent, copyTaskFiles, createTask } from "../../db/repo.js";
import { addBoardNote } from "../../db/work.js";
import { ensureProject } from "../../db/projects.js";
import { setRoute } from "../../db/routes.js";
import { startThreadFromMessage } from "../../discord/bot.js";
import {
  agentMention,
  clipForShow,
  speakAs,
  workThreadName,
} from "../../discord/notify.js";
import { enqueueTask } from "../../queue/index.js";
import type { ToolContext } from "../types.js";

/**
 * ส่งงานต่อให้ agent ผู้เชี่ยวชาญ
 *
 * สร้าง task ลูกที่ผูกกับช่องทางเดิม (เช่น thread เดียวกันใน Discord)
 * ผลลัพธ์ของ agent ปลายทางจึงเด้งกลับไปที่เดิมเองโดยอัตโนมัติ
 * ตัวที่ส่งงานไม่ต้องรอผล — งานวิ่งผ่านคิวตามปกติ
 */
export function makeDelegate(ctx: ToolContext) {
  // ไม่ให้ส่งงานกลับหาตัวเอง เพราะจะวนไม่จบ
  // และตัด agent ที่ผูกกับช่องทางเฉพาะออก — งานจากที่อื่นไม่มี context ที่มันต้องใช้
  const targets = listAgents().filter(
    (agent) => agent.id !== ctx.task.agentId && !agent.internalOnly,
  );
  const targetList = targets
    .map((agent) => `- ${agent.id} (${agent.name}): ${agent.description}`)
    .join("\n");

  return betaZodTool({
    name: "delegate",
    description:
      "ส่งงานต่อให้ agent ผู้เชี่ยวชาญเมื่อเป็นงานที่ต้องลงมือทำจริง " +
      "ผลลัพธ์จะถูกส่งกลับไปให้ผู้ใช้ที่ช่องทางเดิมโดยอัตโนมัติ ไม่ต้องรอผลเอง\n\n" +
      `agent ที่ส่งต่อได้:\n${targetList}`,
    inputSchema: z.object({
      agentId: z
        .string()
        .describe(`id ของ agent ปลายทาง เลือกจาก: ${targets.map((a) => a.id).join(", ")}`),
      brief: z
        .string()
        .describe(
          "โจทย์ที่เรียบเรียงให้ agent ปลายทางเข้าใจได้ด้วยตัวเอง " +
            "ใส่รายละเอียดที่ผู้ใช้บอกมาให้ครบ อย่าย่อจนขาดใจความ",
        ),
      stage: z
        .string()
        .optional()
        .describe(
          "ชื่อขั้นของงานนี้สั้น ๆ เช่น \"ร่างหนังสือ\" — ใช้แสดงว่างานเดินถึงไหนแล้ว " +
            "ไม่ใส่ก็ได้ ระบบจะตั้งให้เอง",
        ),
    }),
    run: async (input) => {
      const target = targets.find((agent) => agent.id === input.agentId);
      if (!target) {
        return `ไม่มี agent ชื่อ "${input.agentId}" — เลือกจาก: ${targets.map((a) => a.id).join(", ")}`;
      }

      const stage = input.stage ?? `งานของ${target.name}`;

      /*
       * บรีฟขึ้นให้เห็นในห้อง ในนามคนส่ง — วงที่เล่นหลังม่านไม่ใช่วง
       *
       * เดิมการส่งต่องานเกิดในที่มืดทั้งหมด เจ้าของระบบเห็นแค่ "กำลังดำเนินการให้"
       * แล้วผลก็โผล่มา กุ้บกิ้บจึงดูเหมือนฟังก์ชันหนึ่งของโฟ้ดโฟ้ด ไม่ใช่เพื่อนร่วมทีม
       * บรีฟมีอยู่แล้วทุกครั้ง การโพสต์จึงไม่เรียกโมเดลเพิ่มเลย
       *
       * ตอบใต้ข้อความของเจ้าของระบบ แล้วให้คำตอบของผู้เชี่ยวชาญเกาะใต้บรีฟ —
       * อ่านไล่ลงมาได้เป็นสาย: สั่ง → ส่งต่อ → ผลงาน
       * โพสต์ไม่ได้ก็ไม่เป็นไร คำตอบกลับไปเกาะใต้ข้อความเดิมเหมือนที่เคยเป็น
       */
      const handoffId =
        ctx.task.source === "discord" && ctx.task.sourceRef
          ? await speakAs({
              channelId: ctx.task.sourceRef,
              agentId: ctx.task.agentId,
              // ไม่มีชื่อขั้นก็ไม่ต้องใส่ ชื่อตั้งต้น "งานของกุ้บกิ้บ" อ่านแล้วเป็นเรียกชื่อซ้ำสองรอบ
              content:
                `${agentMention(target.id)} ${input.stage ? `ฝาก${input.stage}` : "ฝากงานนี้หน่อย"}\n` +
                clipForShow(input.brief),
              replyToId: ctx.task.sourceMessageId,
            })
          : undefined;

      /*
       * สั่งจากห้อง = เปิดเธรดจากบรีฟ แล้วให้ผู้เชี่ยวชาญทำงานในเธรดนั้น
       *
       * ถ้าทำในห้องเลย บรีฟ ร่าง และการแก้หลายรอบของงานเอกสารชิ้นหนึ่งจะกองอยู่ในห้องหลัก
       * ปนกับเรื่องอื่น — งานหนึ่งชิ้นตรงกับเธรดพอดี (เหตุผลเดียวกับ `/มอบ`)
       * ห้องหลักเหลือแค่บรีฟบรรทัดเดียวที่เป็นหัวเธรด
       *
       * เธรดเป็นของผู้เชี่ยวชาญ (ตั้งเส้นทางให้) พิมพ์แก้ต่อในเธรดโดยไม่ต้อง @ ก็ถึงตัวที่ทำงาน
       * และเป็นกล่องโปรเจกต์ของงานชิ้นนั้น ปิดด้วย `/ปิด` ได้
       *
       * สั่งจากในเธรดอยู่แล้ว (เช่นเธรดหนังสือ MyOffice) ทำต่อในเธรดนั้น ไม่เปิดซ้อน
       * เปิดไม่ได้ (สิทธิ์ไม่พอ) ก็ทำในที่เดิมแบบเกาะใต้บรีฟ — งานต้องไม่หาย
       */
      const threadName = workThreadName(input.stage, input.brief);
      const workThread =
        ctx.task.sourceRef && handoffId
          ? await startThreadFromMessage(ctx.task.sourceRef, handoffId, threadName)
          : undefined;
      if (workThread) {
        await ensureProject(workThread, threadName);
        await setRoute(workThread, target.id, threadName);
      }

      const child = await createTask({
        source: ctx.task.source as TaskSource,
        sourceRef: workThread ?? ctx.task.sourceRef,
        // ในเธรดใหม่ไม่มีอะไรให้ตอบใต้ — หัวเธรด (บรีฟ) อยู่ในห้องแม่ คนละช่องกับเธรด
        sourceMessageId: workThread ? null : (handoffId ?? ctx.task.sourceMessageId),
        parentTaskId: ctx.task.id,
        agentId: target.id,
        input: input.brief,
        stage,
      });

      // ไฟล์ที่ผู้ใช้แนบมาต้องตามไปกับงานด้วย ไม่งั้นผู้เชี่ยวชาญทำงานไม่ได้
      const copied = await copyTaskFiles(ctx.task.id, child.id);

      /**
       * บรีฟขึ้นกระดานด้วย ไม่ใช่แค่เป็น input ของงานลูก
       *
       * ขั้นที่สามของสายพานจะได้รู้ว่าขั้นที่สองถูกสั่งมาว่าอย่างไร
       * โดยไม่ต้องให้ใครเล่าต่อกันเป็นทอด ๆ ซึ่งเพี้ยนได้ทุกทอด
       */
      await addBoardNote({
        rootTaskId: ctx.task.rootTaskId ?? ctx.task.id,
        taskId: ctx.task.id,
        agentId: ctx.task.agentId,
        kind: "brief",
        title: `สั่งงาน ${target.name}`,
        body: input.brief,
      }).catch(() => undefined);

      await addTaskEvent(child.id, "queued", `รับงานต่อจาก ${ctx.task.agentId}`);
      await enqueueTask(child.id);

      ctx.onToolCall("delegate", `ส่งงานให้ ${target.name}`);

      const fileNote = copied > 0 ? ` พร้อมไฟล์แนบ ${copied} ไฟล์` : "";
      // บรีฟขึ้นให้เห็นแล้ว — ถ้ายังสั่งให้ "บอกว่ากำลังดำเนินการ" จะได้ข้อความซ้ำความกันสองอัน
      const shown = workThread
        ? `เปิดเธรด "${threadName}" ให้ ${target.name} แล้ว งานและการแก้ต่อจะอยู่ในเธรดนั้น ` +
          "บรีฟขึ้นให้ผู้ใช้เห็นแล้ว ไม่ต้องเล่าซ้ำ ตอบสั้นที่สุด บอกเฉพาะข้อมูลที่ยังขาด (ถ้ามี) "
        : handoffId
          ? "บรีฟขึ้นให้ผู้ใช้เห็นในห้องแล้ว ไม่ต้องเล่าซ้ำ ตอบสั้นที่สุด บอกเฉพาะข้อมูลที่ยังขาด (ถ้ามี) "
          : "ตอบผู้ใช้สั้น ๆ ว่ากำลังดำเนินการให้ ";
      return (
        `ส่งงานให้ ${target.name} แล้ว${fileNote} (งาน ${child.id.slice(0, 8)}) ` +
        `ผู้ใช้จะได้รับผลลัพธ์ที่ช่องทางเดิมเมื่อทำเสร็จ ` +
        `${shown}ไม่ต้องทำงานนั้นเอง`
      );
    },
  });
}
