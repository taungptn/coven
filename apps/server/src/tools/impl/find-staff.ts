import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { matchStaffByThaiName, staffProfiles } from "../../db/staff.js";
import type { ToolContext } from "../types.js";

/**
 * ค้นทะเบียนบุคลากร — **อ่านอย่างเดียว**
 *
 * เดิมมีแต่ `search_records` ซึ่งค้น "ตารางผลงาน" แล้วบังเอิญรับชื่อครูเป็นคำค้นได้
 * ผลคือถามว่า "ครูศุภิสิทธิ์เป็นใคร" แล้วได้คำตอบจากใบเกียรติบัตรของเขา —
 * และถ้าครูคนนั้นยังไม่มีผลงานสักใบ ก็เท่ากับ "ไม่มีคนนี้ในระบบ" ทั้งที่มีอยู่ในทะเบียน
 *
 * สองตารางนี้ตอบคนละคำถาม: ทะเบียนตอบว่า **คนนี้เป็นใคร** (ชื่อเต็ม ตำแหน่ง
 * วิทยฐานะ กลุ่มสาระ) ส่วนตารางผลงานตอบว่า **คนนี้ทำอะไรไว้บ้าง**
 *
 * ชื่อที่พิมพ์มามักสะกดไม่ตรงทะเบียน (ตกวรรณยุกต์ ตกสระ พิมพ์แค่ชื่อต้น)
 * จึงจับคู่แบบยืดหยุ่นด้วยตัวเดียวกับที่ฝั่ง LINE ใช้ผูกบัญชีครู ไม่ใช่ LIKE ตรง ๆ
 *
 * **ห้ามให้น้องมุดสัง** — มันคุยกับครูทุกคนทาง LINE ถ้าค้นทะเบียนได้
 * ครูจะถามข้อมูลของเพื่อนได้ทันที (บังคับที่ allowedTools ไม่ใช่ที่พรอมป์)
 */
export function makeFindStaff(_ctx: ToolContext) {
  return betaZodTool({
    name: "find_staff",
    description:
      "ค้นทะเบียนบุคลากรของโรงเรียน — ชื่อเต็มพร้อมคำนำหน้า ตำแหน่ง วิทยฐานะ " +
      "กลุ่มสาระ และหน่วยงานที่เป็นหัวหน้า\n\n" +
      "**ใช้ทุกครั้งที่มีชื่อคนเข้ามาในงาน** ก่อนจะเอาชื่อนั้นไปเขียนหรือส่งต่อ — " +
      "ชื่อที่ผู้ใช้พิมพ์มักสะกดไม่ตรงทะเบียน แต่ในหนังสือราชการต้องตรงเป๊ะ\n\n" +
      "ต่างจาก `search_records` ที่ค้น *ผลงาน* ของคน — ตัวนี้ค้น *ตัวคน* " +
      "ครูที่ยังไม่มีผลงานสักใบก็เจอ\n\n" +
      "ไม่ใส่ชื่อ = ได้รายชื่อทั้งทะเบียน (ใช้เมื่อจำเป็นจริง ๆ เพราะยาว)",
    inputSchema: z.object({
      name: z
        .string()
        .optional()
        .describe(
          "ชื่อที่จะค้น — ใส่ชื่อต้นอย่างเดียวก็ได้ สะกดใกล้เคียงก็เจอ " +
            "ไม่ต้องใส่คำนำหน้า",
        ),
    }),
    run: async (input) => {
      const query = input.name?.trim();

      if (!query) {
        const all = await staffProfiles();
        return (
          `ทะเบียนบุคลากรที่ยังปฏิบัติหน้าที่ ${all.length} คน\n` +
          all.map((row) => `- ${describe(row)}`).join("\n")
        );
      }

      const hits = await matchStaffByThaiName(query);
      if (hits.length === 0) {
        return (
          `ไม่พบใครชื่อใกล้เคียง "${query}" ในทะเบียนบุคลากร — ` +
          `ถามผู้ใช้ให้สะกดใหม่ อย่าเดาชื่อเอง`
        );
      }

      const found = await staffProfiles(hits.map((hit) => hit.id));
      if (found.length === 1) {
        return `พบ ๑ คน: ${describe(found[0]!)}`;
      }

      /**
       * เจอหลายคนแล้วไม่ตัดให้เหลือคนเดียว
       *
       * ชื่อที่คล้ายกันสองคนคือจุดที่การเดาผิดแล้วเสียหายจริง (หนังสือออกในชื่อคนอื่น)
       * ให้โมเดลถามกลับดีกว่าให้โค้ดเลือกคนที่คะแนนสูงกว่าเล็กน้อยแทนคน
       */
      return (
        `พบ ${found.length} คนที่ชื่อใกล้เคียง "${query}" — ถามผู้ใช้ให้ชี้ว่าคนไหน\n` +
        found.map((row) => `- ${describe(row)}`).join("\n")
      );
    },
  });
}

/** บรรทัดเดียวที่บอกทุกอย่างที่ต้องใช้ตอนเขียนหนังสือ */
function describe(row: Awaited<ReturnType<typeof staffProfiles>>[number]): string {
  const parts = [
    row.position,
    row.standing,
    row.subjectGroup ? `กลุ่มสาระ${row.subjectGroup}` : undefined,
    row.jobTitle,
    row.heads.length > 0 ? `หัวหน้า${row.heads.join(" · หัวหน้า")}` : undefined,
    row.actingOrder ? `รักษาการลำดับ ${row.actingOrder}` : undefined,
    row.isActive ? undefined : "พ้นหน้าที่แล้ว",
  ].filter((part): part is string => Boolean(part));

  return parts.length > 0 ? `${row.name} — ${parts.join(" · ")}` : row.name;
}
