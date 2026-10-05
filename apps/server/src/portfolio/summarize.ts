import Anthropic from "@anthropic-ai/sdk";

import { MAX_INLINE_BYTES, toImageMediaType } from "../agents/runtime.js";
import {
  pendingPortfolioSummaries,
  savePortfolioFileSummary,
} from "../db/portfolio.js";
import { syncPortfolioUploads } from "../integrations/drive/portfolio.js";
import { requestVaultSync } from "../vault/sync.js";
import { extractTokens, getClient, hasApiKey, logUsage, supportsRefusalFallback } from "../model/router.js";
import { fileExists, isPdfMime, readStoredFile } from "../storage/files.js";
import { shrinkForReading } from "../storage/images.js";

/**
 * ดัชนีของไฟล์ในพอร์ตงาน — อ่านเนื้อไฟล์จริงแล้วเขียนสั้น ๆ ว่าไฟล์นี้คืออะไร เกี่ยวกับอะไร
 *
 * เจ้าของระบบอยากให้โฟ้ดโฟ้ด "รู้ว่าไฟล์เกี่ยวกับอะไร" ไว้เป็นดัชนี แต่โฟ้ดโฟ้ดไม่อ่านไฟล์ตอนคุย
 * (attachFiles: false) เพราะทุกไฟล์ที่โยนเข้า #office จะเสียค่าอ่านทันที แม้เป็นแค่ของส่งมาเก็บ
 * จึงแยกมาอ่าน **เฉพาะไฟล์ที่ถูกจดเข้าพอร์ตแล้ว ครั้งเดียวต่อไฟล์ เบื้องหลัง** — ไม่มีใครต้องรอ
 * และดัชนีที่ได้ค้นเจอด้วย search_portfolio ตลอดไปโดยไม่ต้องอ่านไฟล์ซ้ำ
 *
 * ใช้ Opus 5.5 effort ต่ำ — ราคาต่อโทเคนถูกกว่า opus-5 ที่เอเจ้นท์ใช้อยู่ งานนี้ตอบสั้น
 * เงินอยู่ที่ค่าอ่านไฟล์ (ตามจำนวนหน้า/ขนาดรูป) ไม่ใช่ที่คำตอบ รูปจึงย่อก่อนส่ง
 */
const SUMMARY_MODEL = "claude-opus-5-5";

/** ต่อรอบ — จดทีละรายการ ไฟล์ค้างไม่ควรมีเยอะ ถ้ามีก็ทยอยไปรอบหน้า */
const FILES_PER_RUN = 10;

const INSTRUCTION =
  "นี่คือไฟล์หลักฐานในพอร์ตผลงานของครู เขียนดัชนีสั้น ๆ ว่าไฟล์นี้คืออะไร เพื่อใช้ค้นหาและเลือกหลักฐาน" +
  "ตอนเขียนรายงาน วPA ภายหลัง\n\n" +
  "เขียนภาษาไทย ๑–๓ บรรทัด ไม่ขึ้นหัวข้อ ไม่ใช้ markdown ระบุเท่าที่เห็นในไฟล์จริง:\n" +
  "ชนิด (เช่น คำสั่ง เกียรติบัตร หนังสือเชิญ บันทึกข้อความ รูปกิจกรรม) · เรื่อง · หน่วยงาน · วันที่ · " +
  "เลขที่หนังสือ/คำสั่ง · ชื่อคนหรือกิจกรรมที่สำคัญ\n" +
  "สิ่งที่ไม่เห็นในไฟล์ห้ามเดา — ถ้าอ่านไม่ออกให้ตอบว่า อ่านไม่ออก";

async function fileBlock(file: {
  mimeType: string;
  storagePath: string;
  filename: string;
}): Promise<Anthropic.Beta.BetaContentBlockParam | undefined> {
  const data = await readStoredFile(file.storagePath);

  if (isPdfMime(file.mimeType)) {
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: data.toString("base64") },
      title: file.filename,
    };
  }

  // ย่อรูปก่อน — รูปจากมือถือหลายเมกะพิกเซลคิดโทเคนตามขนาด ดัชนีไม่ต้องการความละเอียดขนาดนั้น
  // ย่อไม่ได้ (heic ฯลฯ) และชนิดนั้นส่งตรงไม่ได้ด้วย = อ่านไม่ได้
  try {
    const small = await shrinkForReading(data);
    return {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: small.toString("base64") },
    };
  } catch {
    const mediaType = toImageMediaType(file.mimeType);
    return mediaType
      ? { type: "image", source: { type: "base64", media_type: mediaType, data: data.toString("base64") } }
      : undefined;
  }
}

async function summarizeOne(
  file: Awaited<ReturnType<typeof pendingPortfolioSummaries>>[number],
): Promise<void> {
  if (!(await fileExists(file.storagePath)) || file.sizeBytes > MAX_INLINE_BYTES) {
    await savePortfolioFileSummary(file.id, "");
    return;
  }
  const block = await fileBlock(file);
  if (!block) {
    await savePortfolioFileSummary(file.id, "");
    return;
  }

  const client = getClient();
  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await client.beta.messages.create({
      model: SUMMARY_MODEL,
      max_tokens: 2000,
      // thinking ปิดไม่ได้บนรุ่นนี้ — ลด effort แทน งานอ่านแล้วสรุปไม่ต้องคิดลึก
      output_config: { effort: "low" },
      ...(supportsRefusalFallback(SUMMARY_MODEL)
        ? {
            betas: ["server-side-fallback-2026-07-01" as const],
            fallbacks: "default" as const,
          }
        : {}),
      messages: [
        {
          role: "user",
          content: [
            block,
            {
              type: "text",
              // ชื่อรายการช่วยให้อ่านบริบทถูก แต่ดัชนีต้องมาจากไฟล์ ไม่ใช่ลอกชื่อรายการ
              text: `${INSTRUCTION}\n\nรายการในพอร์ตที่ไฟล์นี้ผูกอยู่: ${file.title}`,
            },
          ],
        },
      ],
    });
  } catch (error) {
    // ไฟล์เสีย/ชนิดที่ API ไม่รับ = ลองซ้ำก็ไม่ผ่าน จดว่าอ่านไม่ได้ ส่วนเน็ตล่ม/โควตาเต็มปล่อยให้ลองรอบหน้า
    if (error instanceof Anthropic.BadRequestError) {
      console.warn(`[portfolio] อ่านไฟล์ ${file.filename} ไม่ได้:`, error.message);
      await savePortfolioFileSummary(file.id, "");
      return;
    }
    throw error;
  }

  await logUsage({
    taskId: file.sourceTaskId,
    agentId: "fodfod",
    model: response.model,
    tokens: extractTokens(response.usage),
  }).catch((error: unknown) => console.error("[portfolio] บันทึกค่าใช้จ่ายไม่สำเร็จ:", error));

  const text =
    response.stop_reason === "refusal"
      ? ""
      : response.content
          .filter((part): part is Anthropic.Beta.BetaTextBlock => part.type === "text")
          .map((part) => part.text)
          .join("\n")
          .trim();
  await savePortfolioFileSummary(file.id, text === "อ่านไม่ออก" ? "" : text);
}

let summarizing: Promise<number> | undefined;

/** สรุปไฟล์ที่ยังไม่มีดัชนี — กันรันซ้อนแบบเดียวกับการอัป Drive */
export function summarizePortfolioFiles(): Promise<number> {
  summarizing ??= (async () => {
    if (!hasApiKey()) return 0;
    let done = 0;
    for (const file of await pendingPortfolioSummaries(FILES_PER_RUN)) {
      try {
        await summarizeOne(file);
        done += 1;
      } catch (error) {
        console.error(`[portfolio] สรุปไฟล์ ${file.filename} ไม่สำเร็จ (จะลองรอบหน้า):`, error);
      }
    }
    return done;
  })().finally(() => {
    summarizing = undefined;
  });
  return summarizing;
}

/**
 * งานเบื้องหลังหลังจดพอร์ต — สรุปดัชนีกับอัปขึ้น Drive ไม่ขึ้นต่อกัน จึงรันคู่กัน
 * ผู้เรียกไม่รอ: ไฟล์ต้นฉบับอยู่บนดิสก์แล้ว ช้าหรือล้มก็ไม่มีอะไรหาย รอบหน้าหยิบต่อเอง
 */
export async function processPortfolioFiles(): Promise<void> {
  const results = await Promise.allSettled([summarizePortfolioFiles(), syncPortfolioUploads()]);
  // ดัชนีกับลิงก์ Drive ของไฟล์เพิ่งได้มา — เขียน Second Brain อีกรอบให้ ChatGPT/Codex เห็นด้วย
  requestVaultSync();
  for (const result of results) {
    if (result.status === "rejected") {
      console.error("[portfolio] งานเบื้องหลังล้มเหลว:", result.reason);
    }
  }
}
