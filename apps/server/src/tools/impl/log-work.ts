import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import {
  addEntry,
  attachTaskFiles,
  checkIndicators,
  findEntryByPrefix,
  getEntry,
  isIsoDate,
  todayIso,
  updateEntry,
  vpaIndicators,
} from "../../db/portfolio.js";
import { listTaskFiles } from "../../db/repo.js";
import { processPortfolioFiles } from "../../portfolio/summarize.js";
import { requestVaultSync } from "../../vault/sync.js";
import type { ToolContext } from "../types.js";

/**
 * จดผลงานของเจ้าของระบบลงพอร์ตงาน — หรือแก้รายการเดิมด้วย entryId
 *
 * **ไฟล์ของข้อความนี้ถูกผูกให้เอง** โมเดลไม่ต้องส่งรายชื่อไฟล์มา — โฟ้ดโฟ้ดไม่เห็นเนื้อรูปอยู่แล้ว
 * (attachFiles: false) ถ้าให้มันเลือกเองจะเลือกจากชื่อไฟล์ IMG_1234.jpg ซึ่งไม่มีความหมาย
 * และเปิดให้ดูรูปคือจ่ายค่า image token ทุกข้อความที่มีรูปใน #office
 *
 * ขึ้น Drive แบบไม่รอ — ตอบผู้ใช้ได้ทันที ไฟล์ต้นฉบับอยู่บนดิสก์แล้ว (ดู integrations/drive/portfolio.ts)
 */
export async function makeLogWork(ctx: ToolContext) {
  const indicators = await vpaIndicators();
  const today = todayIso();

  return betaZodTool({
    name: "log_work",
    description:
      "จดผลงานของเจ้าของระบบลงพอร์ตงาน — สิ่งที่เขาทำ เข้าร่วม ผลิต หรือได้รับ " +
      "ไว้ใช้เขียนรายงาน วPA และรายงานอื่นตอนสิ้นปี\n\n" +
      "ไฟล์รูปที่แนบมากับข้อความนี้ถูกผูกกับรายการให้เองอัตโนมัติ ไม่ต้องระบุ\n" +
      "ส่ง entryId มา = แก้รายการเดิม (ส่งเฉพาะช่องที่จะแก้) และผูกรูปของข้อความนี้เพิ่มเข้าไป\n\n" +
      `วันนี้คือ ${today} — แปลงวันที่ที่ผู้ใช้พูด ("เมื่อวาน" "10 กย") เป็น ค.ศ. แบบ YYYY-MM-DD\n` +
      `รหัสตัวชี้วัดที่ใช้ได้: ${indicators.map((row) => row.code).join(" ")}`,
    inputSchema: z.object({
      entryId: z
        .string()
        .optional()
        .describe("รหัสรายการเดิม (แปดตัวหน้า) เมื่อต้องการแก้ ไม่ใส่ = จดรายการใหม่"),
      title: z
        .string()
        .optional()
        .describe("ชื่อผลงานสั้น ๆ บรรทัดเดียว เช่น \"พานักเรียนแข่งหุ่นยนต์ระดับเขต ได้เหรียญทอง\" — จำเป็นเมื่อจดใหม่"),
      detail: z
        .string()
        .optional()
        .describe("รายละเอียดตามที่ผู้ใช้เล่า ใคร ที่ไหน ผลเป็นอย่างไร — อย่าแต่งเพิ่มเอง"),
      happenedOn: z
        .string()
        .optional()
        .describe("วันที่เกิดเรื่อง YYYY-MM-DD (ค.ศ.) ไม่ใส่ = วันนี้"),
      indicators: z
        .array(z.string())
        .optional()
        .describe("รหัสตัวชี้วัด วPA เช่น [\"1.3\", \"2.3\"] ใส่เฉพาะที่มั่นใจ ไม่ต้องครบ"),
      tags: z
        .array(z.string())
        .optional()
        .describe("แท็กอิสระสำหรับรายงานอื่น เช่น [\"หุ่นยนต์\", \"ระดับเขต\"]"),
    }),
    run: async (input) => {
      if (input.happenedOn && !isIsoDate(input.happenedOn)) {
        return `วันที่ "${input.happenedOn}" ไม่ใช่รูปแบบ YYYY-MM-DD ที่ถูกต้อง — วันนี้คือ ${today}`;
      }

      let codes: string[] | undefined;
      if (input.indicators) {
        const checked = await checkIndicators(input.indicators);
        if (checked.unknown.length > 0) {
          return (
            `ไม่มีตัวชี้วัด ${checked.unknown.join(", ")} — ใช้ได้เฉพาะ ` +
            indicators.map((row) => row.code).join(" ") +
            " จดใหม่อีกครั้งด้วยรหัสที่ถูก"
          );
        }
        codes = checked.ok;
      }

      const tags = input.tags?.map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean);

      let entryId: string;
      if (input.entryId) {
        const found = await findEntryByPrefix(input.entryId);
        if (!found) {
          return `ไม่พบรายการรหัส ${input.entryId} (หรือรหัสสั้นจนตรงหลายรายการ) — ค้นด้วย search_portfolio ก่อน`;
        }
        await updateEntry(found.id, {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.detail !== undefined ? { detail: input.detail } : {}),
          ...(input.happenedOn !== undefined ? { happenedOn: input.happenedOn } : {}),
          ...(codes !== undefined ? { indicators: codes } : {}),
          ...(tags !== undefined ? { tags } : {}),
        });
        entryId = found.id;
      } else {
        if (!input.title?.trim()) {
          return "จดใหม่ต้องมี title — ถ้าผู้ใช้ส่งแต่รูปมา ให้จดชื่อชั่วคราวว่า \"รูปกิจกรรม\" แล้วถามว่างานอะไร";
        }
        const row = await addEntry({
          title: input.title,
          ...(input.detail !== undefined ? { detail: input.detail } : {}),
          ...(input.happenedOn !== undefined ? { happenedOn: input.happenedOn } : {}),
          ...(codes !== undefined ? { indicators: codes } : {}),
          ...(tags !== undefined ? { tags } : {}),
          sourceTaskId: ctx.task.id,
          sourceRef: ctx.task.sourceRef,
          sourceMessageId: ctx.task.sourceMessageId,
        });
        entryId = row.id;
      }

      const files = await listTaskFiles(ctx.task.id);
      await attachTaskFiles(entryId, files.map((file) => file.id));

      // ไม่รอ — สรุปดัชนีของไฟล์ + อัปขึ้น Drive เบื้องหลัง ของค้างจากรอบก่อนก็ตามไปด้วย
      // ล้มก็ไม่กระทบการจด (ดู portfolio/summarize.ts)
      void processPortfolioFiles();
      // ให้ ChatGPT/Codex เห็นรายการนี้ใน Second Brain ภายในราวหนึ่งนาที ไม่ต้องรอตารางครึ่งชั่วโมง
      requestVaultSync();

      const entry = await getEntry(entryId);
      ctx.onToolCall("log_work", input.entryId ? `แก้พอร์ตงาน ${entryId.slice(0, 8)}` : "จดพอร์ตงาน");

      const summary = entry
        ? [
            entry.title,
            entry.happenedOn,
            ...(entry.indicators.length > 0 ? [entry.indicators.join(" ")] : []),
            ...(entry.files.length > 0 ? [`รูป ${entry.files.length}`] : []),
          ].join(" · ")
        : entryId.slice(0, 8);

      return (
        `${input.entryId ? "แก้" : "จด"}แล้ว (รหัส ${entryId.slice(0, 8)}): ${summary}\n` +
        "ตอบผู้ใช้บรรทัดเดียวรูปแบบนี้เท่านั้น: 📒 จดแล้ว — <ชื่อ> · <วันที่แบบไทย> · <ตัวชี้วัด> · รูป <n> " +
        "(ไม่มีตัวชี้วัดหรือรูปก็ตัดช่องนั้นทิ้ง) ถ้าเป็นรูปที่ยังไม่รู้ว่างานอะไร ถามสั้น ๆ คำถามเดียว\n" +
        "เนื้อในไฟล์ระบบจะอ่านแล้วเก็บเป็นดัชนีให้เองภายหลัง — ตอนนี้คุณยังไม่รู้ว่าในไฟล์เขียนอะไร อย่าเดา"
      );
    },
  });
}
