import type Anthropic from "@anthropic-ai/sdk";

import { MAX_INLINE_BYTES } from "../agents/runtime.js";
import type { findPortfolioFiles } from "../db/portfolio.js";
import { loadPortfolioFile } from "../integrations/drive/portfolio.js";
import { callReader, fileBlock, logReaderUsage, replyText } from "./summarize.js";

/**
 * เปิดไฟล์จริงในพอร์ตมาตอบคำถาม — สำหรับสิ่งที่ดัชนีไม่มี
 *
 * เจ้าของระบบถาม "ม.4/3 ติด ร วิชาจีนกี่คน" แล้วโฟ้ดโฟ้ดตอบว่าไม่มีข้อมูล ทั้งที่ ปพ.5 อยู่ในพอร์ต —
 * ดัชนีมีแค่สรุป ๑–๓ บรรทัด ตารางรายคนอยู่ในไฟล์ ซึ่งโฟ้ดโฟ้ดไม่เห็น (attachFiles: false)
 *
 * ทางที่ไม่เลือก: ให้โฟ้ดโฟ้ดอ่านไฟล์ทุกไฟล์ที่ส่งมา — ไฟล์ที่แนบในงานถูกส่งซ้ำทุกรอบที่มันคิด
 * และไฟล์ส่วนใหญ่ไม่เคยมีใครถามถึง ที่นี่จึงอ่าน **เฉพาะไฟล์ที่ถูกถาม ครั้งเดียว** แล้วคืนแค่คำตอบ
 * เนื้อไฟล์ไม่ค้างอยู่ในบทสนทนาของโฟ้ดโฟ้ด
 *
 * ไฟล์จริงอยู่บน Drive ที่เดียว (สำเนาบน VPS ถูกลบหลังทำดัชนี) — ดาวน์โหลดตอนถาม ฟรี ช้าขึ้นวินาทีสองวินาที
 */
type FoundFile = Awaited<ReturnType<typeof findPortfolioFiles>>[number];

export async function askPortfolioFiles(args: {
  files: readonly FoundFile[];
  question: string;
  taskId: string;
}): Promise<string> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  const skipped: string[] = [];

  for (const file of args.files) {
    const name = file.driveName ?? file.filename;
    if (file.sizeBytes > MAX_INLINE_BYTES) {
      skipped.push(`${name} (ใหญ่เกินจะอ่าน)`);
      continue;
    }
    const data = await loadPortfolioFile(file);
    const block = data ? await fileBlock(file, data) : undefined;
    if (!block) {
      skipped.push(`${name} (เปิดไม่ได้ — ไม่อยู่บน Drive แล้ว หรือชนิดที่อ่านไม่ได้)`);
      continue;
    }
    // บอกชื่อก่อนแต่ละไฟล์ — คำตอบต้องอ้างได้ว่ามาจากไฟล์ไหน (ห้องเดียวกันมีหลายวิชา)
    content.push({ type: "text", text: `ไฟล์ \`${file.id.slice(0, 8)}\` ${name}` }, block);
  }

  if (content.length === 0) return `เปิดไฟล์ไม่ได้สักไฟล์: ${skipped.join(" · ")}`;

  content.push({
    type: "text",
    text:
      "ตอบคำถามข้างล่างจากไฟล์ข้างบนเท่านั้น ภาษาไทย กระชับ\n" +
      "- นับหรือคัดตัวเลขให้ละเอียดทีละแถว ตัวเลขนี้อาจถูกใช้ในหนังสือราชการ\n" +
      "- บอกว่าคำตอบมาจากไฟล์ไหน (วิชา/ชั้น) ถ้าตอบจากหลายไฟล์ให้แยกรายไฟล์\n" +
      "- ไฟล์ไม่มีคำตอบให้บอกตรง ๆ ห้ามเดา\n\n" +
      `คำถาม: ${args.question}`,
  });

  const response = await callReader({ effort: "medium", maxTokens: 8000, content });
  await logReaderUsage(args.taskId, response);

  const answer = replyText(response) || "ตัวอ่านไฟล์ไม่ตอบ";
  return skipped.length > 0 ? `${answer}\n\n(ข้ามไฟล์: ${skipped.join(" · ")})` : answer;
}
