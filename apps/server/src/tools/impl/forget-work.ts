import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { findEntryByPrefix, softDeleteEntry } from "../../db/portfolio.js";
import { requestVaultSync } from "../../vault/sync.js";
import type { ToolContext } from "../types.js";

/**
 * เอารายการที่จดผิดออกจากพอร์ตงาน — **ซ่อน ไม่ลบ**
 *
 * ใช้ตอนเจ้าของระบบบอกว่า "อันเมื่อกี้ไม่ต้องจด" ของที่ซ่อนแล้วคืนได้ด้วย `/พอร์ต คืน <รหัส>`
 * เพราะสิ่งที่วันนี้ดูเหมือนจดผิด อาจเป็นหลักฐานที่ต้องใช้ตอนสิ้นปี
 */
export function makeForgetWork(ctx: ToolContext) {
  return betaZodTool({
    name: "forget_work",
    description:
      "เอารายการออกจากพอร์ตงาน เมื่อเจ้าของระบบบอกว่าจดผิดหรือไม่ต้องจด " +
      "(ซ่อนไว้ คืนได้ภายหลัง) — ต้องรู้รหัสรายการ ถ้าไม่รู้ให้ search_portfolio ก่อน",
    inputSchema: z.object({
      entryId: z.string().describe("รหัสรายการ (แปดตัวหน้า)"),
    }),
    run: async (input) => {
      const found = await findEntryByPrefix(input.entryId);
      if (!found) {
        return `ไม่พบรายการรหัส ${input.entryId} (หรือรหัสสั้นจนตรงหลายรายการ) — ค้นด้วย search_portfolio ก่อน`;
      }
      await softDeleteEntry(found.id);
      requestVaultSync();
      ctx.onToolCall("forget_work", `ซ่อนรายการพอร์ตงาน ${found.id.slice(0, 8)}`);
      return (
        `เอา "${found.title}" (${found.id.slice(0, 8)}) ออกจากพอร์ตแล้ว ` +
        `บอกผู้ใช้สั้น ๆ ว่าคืนได้ด้วย /พอร์ต คืน ${found.id.slice(0, 8)}`
      );
    },
  });
}
