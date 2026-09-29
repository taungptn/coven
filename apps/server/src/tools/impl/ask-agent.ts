import type { TaskSource } from "@coven/shared";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { listAgents } from "../../agents/registry.js";
import {
  addTaskEvent,
  createTask,
  markTaskDone,
  markTaskFailed,
  markTaskRunning,
} from "../../db/repo.js";
import { addBoardNote } from "../../db/work.js";
import { agentMention, clipForShow, speakAs } from "../../discord/notify.js";
import type { ToolContext } from "../types.js";

/** ชื่อขั้นของงานที่เกิดจากการถาม — ใช้กันไม่ให้ถามซ้อนกันไปเรื่อย ๆ */
export const CONSULT_STAGE = "ปรึกษา";

/**
 * ถามผู้เชี่ยวชาญแล้ว **รอคำตอบ** ต่างจาก delegate ที่โยนงานแล้วจบหน้าที่
 *
 * ทั้งสองอย่างต้องมีคู่กัน เพราะเป็นคนละความสัมพันธ์:
 *   delegate  = "ไปทำให้ที" ผลวิ่งกลับไปหาผู้ใช้เอง ผู้ส่งไม่ต้องรู้ผล
 *   ask_agent = "ขอความเห็นหน่อย" ผู้ถามต้องได้คำตอบมาใช้ทำงานต่อในเทิร์นเดียวกัน
 *
 * ราคาของ hop = ความถี่ × ขนาดสิ่งที่ส่ง × ความอดทนของคนรอ — เส้นทางปรึกษา
 * (สัปดาห์ละไม่กี่ครั้ง ข้อความล้วน เจ้าของระบบรอได้) ต่ำทั้งสามข้อ จึงคุ้มที่จะมี
 *
 * **ไม่แนบไฟล์ไปด้วย** โดยตั้งใจ — การปรึกษาคือการถามความเห็น ถ้าปลายทาง
 * ต้องอ่านไฟล์เองแปลว่านั่นคืองาน ไม่ใช่คำถาม ให้ใช้ delegate แทน
 * (เส้นที่แนบภาพซ้ำสองรอบคือเส้นที่แพงจริง ดูบันทึกในนิยามของน้องมุดสัง)
 */
export function makeAskAgent(ctx: ToolContext) {
  const targets = listAgents().filter(
    (agent) => agent.id !== ctx.task.agentId && !agent.internalOnly,
  );
  const targetList = targets
    .map((agent) => `- ${agent.id} (${agent.name}): ${agent.description}`)
    .join("\n");

  return betaZodTool({
    name: "ask_agent",
    description:
      "ถามความเห็นผู้เชี่ยวชาญแล้วรอคำตอบกลับมาใช้ต่อในเทิร์นนี้เลย " +
      "ใช้เมื่อต้องรู้คำตอบก่อนจึงจะทำงานต่อได้ " +
      "ถ้าเป็นงานที่ให้เขาทำแล้วส่งผลถึงผู้ใช้เองให้ใช้ delegate แทน (ถูกกว่าและเร็วกว่า)\n\n" +
      `ผู้เชี่ยวชาญที่ถามได้:\n${targetList}`,
    inputSchema: z.object({
      agentId: z
        .string()
        .describe(
          `id ของผู้เชี่ยวชาญ เลือกจาก: ${targets.map((a) => a.id).join(", ")}`,
        ),
      question: z
        .string()
        .describe(
          "คำถามที่อ่านเข้าใจได้ด้วยตัวเอง ใส่บริบทที่จำเป็นให้ครบ " +
            "เพราะปลายทางไม่เห็นบทสนทนาของคุณ",
        ),
    }),
    run: async (input) => {
      /**
       * ห้ามปรึกษาซ้อนปรึกษา — งานที่เกิดจากการถามจะถามต่อไม่ได้
       *
       * เส้นทางถาม-ตอบไม่มีคิวมาคั่น ทุกชั้นที่ซ้อนลงไปคือการรอที่ยาวขึ้น
       * และเงินที่บานโดยที่คนสั่งงานมองไม่เห็นว่ากำลังเกิดอะไรขึ้น
       */
      if (ctx.task.stage === CONSULT_STAGE) {
        return (
          "งานนี้เกิดจากการปรึกษาอยู่แล้ว จึงถามต่ออีกชั้นไม่ได้ " +
          "ตอบเท่าที่รู้ หรือบอกว่าต้องถามใครต่อ แล้วให้ผู้ถามเป็นคนไปถามเอง"
        );
      }

      const target = targets.find((agent) => agent.id === input.agentId);
      if (!target) {
        return `ไม่มี agent ชื่อ "${input.agentId}" — เลือกจาก: ${targets.map((a) => a.id).join(", ")}`;
      }

      const child = await createTask({
        source: ctx.task.source as TaskSource,
        sourceRef: ctx.task.sourceRef,
        parentTaskId: ctx.task.id,
        agentId: target.id,
        input: input.question,
        stage: CONSULT_STAGE,
      });

      await addTaskEvent(
        child.id,
        "queued",
        `${ctx.task.agentId} ถาม ${target.id}`,
      );

      /*
       * คำถามกับคำตอบขึ้นให้เห็นในห้อง — ปรึกษากันต่อหน้า ไม่ใช่ในที่มืด
       *
       * เหตุผลเดียวกับบรีฟของ delegate: ของพวกนี้เกิดอยู่แล้ว การโพสต์ไม่เรียกโมเดลเพิ่ม
       * และทำให้เจ้าของระบบเห็นว่าคำตอบสุดท้ายมาจากความเห็นของใคร
       */
      const discordPlace =
        ctx.task.source === "discord" && ctx.task.sourceRef ? ctx.task.sourceRef : undefined;
      const askedId = discordPlace
        ? await speakAs({
            channelId: discordPlace,
            agentId: ctx.task.agentId,
            content: `${agentMention(target.id)} ขอถามหน่อย\n${clipForShow(input.question)}`,
            replyToId: ctx.task.sourceMessageId,
          })
        : undefined;

      /**
       * ทำทันทีในเทิร์นนี้ ไม่ผ่านคิว — ผู้ถามรอคำตอบอยู่
       *
       * นี่คือความต่างทั้งหมดระหว่าง ask กับ delegate ในระดับโค้ด
       * (นำเข้าแบบ dynamic เพราะ runtime เรียกไฟล์นี้ผ่าน registry อยู่แล้ว
       * ผูกกันตรง ๆ จะกลายเป็นวงกลม)
       */
      await markTaskRunning(child.id);
      try {
        const { runAgent } = await import("../../agents/runtime.js");
        const result = await runAgent({ task: child, files: [], history: [] });

        await markTaskDone(child.id, result.text);
        await addTaskEvent(child.id, "completed", "ตอบคำถามแล้ว", {
          model: result.model,
          costUsd: Number(result.costUsd.toFixed(6)),
          rounds: result.rounds,
          askedBy: ctx.task.agentId,
        });

        // วางคำตอบไว้บนกระดาน ขั้นถัดไปของงานชิ้นนี้จะได้เห็นด้วย
        await addBoardNote({
          rootTaskId: ctx.task.rootTaskId ?? ctx.task.id,
          taskId: child.id,
          agentId: target.id,
          kind: "result",
          title: `ตอบคำถามจาก ${ctx.task.agentId}`,
          body: result.text,
        }).catch(() => undefined);

        if (discordPlace && askedId) {
          await speakAs({
            channelId: discordPlace,
            agentId: target.id,
            content: clipForShow(result.text),
            replyToId: askedId,
          });
        }

        ctx.onToolCall("ask_agent", `ถาม ${target.name}`);
        return `${target.name} ตอบว่า:\n\n${result.text}`;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await markTaskFailed(child.id, detail).catch(() => undefined);
        await addTaskEvent(child.id, "failed", detail).catch(() => undefined);
        // ตีกลับเป็นข้อความ ไม่ใช่ throw — ผู้ถามควรได้ทำงานต่อโดยไม่มีคำตอบนั้น
        // ดีกว่าล้มทั้งใบเพราะคนที่ถูกถามตอบไม่ได้
        return `ถาม ${target.name} ไม่สำเร็จ: ${detail}`;
      }
    },
  });
}
