import Anthropic from "@anthropic-ai/sdk";

import { MAX_INLINE_BYTES, toImageMediaType } from "../agents/runtime.js";
import {
  pendingPortfolioLabels,
  pendingPortfolioSummaries,
  savePortfolioFileLabel,
  savePortfolioFileSummary,
} from "../db/portfolio.js";
import {
  adoptSharedCopies,
  discardPortfolioLocalCopies,
  loadPortfolioFile,
  syncPortfolioNames,
  syncPortfolioUploads,
} from "../integrations/drive/portfolio.js";
import { requestVaultSync } from "../vault/sync.js";
import { extractTokens, getClient, hasApiKey, logUsage, supportsRefusalFallback } from "../model/router.js";
import { isPdfMime } from "../storage/files.js";
import { shrinkForReading } from "../storage/images.js";
import { labelFromReply, parseIndexReply } from "./naming.js";

/**
 * ดัชนีของไฟล์ในพอร์ตงาน — อ่านเนื้อไฟล์จริงแล้วเขียนสั้น ๆ ว่าไฟล์นี้คืออะไร เกี่ยวกับอะไร
 *
 * เจ้าของระบบอยากให้โฟ้ดโฟ้ด "รู้ว่าไฟล์เกี่ยวกับอะไร" ไว้เป็นดัชนี แต่โฟ้ดโฟ้ดไม่อ่านไฟล์ตอนคุย
 * (attachFiles: false) เพราะทุกไฟล์ที่โยนเข้า #office จะเสียค่าอ่านทันที แม้เป็นแค่ของส่งมาเก็บ
 * จึงแยกมาอ่าน **เฉพาะไฟล์ที่ถูกจดเข้าพอร์ตแล้ว ครั้งเดียวต่อไฟล์ เบื้องหลัง** — ไม่มีใครต้องรอ
 * และดัชนีที่ได้ค้นเจอด้วย search_portfolio ตลอดไปโดยไม่ต้องอ่านไฟล์ซ้ำ
 *
 * คำขอเดียวกันได้ชื่อไฟล์สั้นมาด้วย ไว้ตั้งชื่อบน Drive (portfolio/naming.ts)
 *
 * ใช้ Opus 5.5 effort ต่ำ — ราคาต่อโทเคนถูกกว่า opus-5 ที่เอเจ้นท์ใช้อยู่ งานนี้ตอบสั้น
 * เงินอยู่ที่ค่าอ่านไฟล์ (ตามจำนวนหน้า/ขนาดรูป) ไม่ใช่ที่คำตอบ รูปจึงย่อก่อนส่ง
 */
export const READER_MODEL = "claude-opus-5-5";

/** ต่อรอบ — จดทีละรายการ ไฟล์ค้างไม่ควรมีเยอะ ถ้ามีก็ทยอยไปรอบหน้า */
const FILES_PER_RUN = 10;

const NAME_RULE =
  "ไม่เกิน ๔๐ ตัวอักษร บอกว่าไฟล์นี้คืออะไร ใช้ - คั่นคำแทนเว้นวรรค ไม่ใส่วันที่และนามสกุลไฟล์ " +
  "เช่น ปพ5-จ32201-ภาษาจีน3-ม5-3 · คำสั่ง-กรรมการสอบปลายภาค · เกียรติบัตร-วิทยากร-PLC";

const INSTRUCTION =
  "นี่คือไฟล์หลักฐานในพอร์ตผลงานของครู เขียนดัชนีสั้น ๆ ว่าไฟล์นี้คืออะไร เพื่อใช้ค้นหาและเลือกหลักฐาน" +
  "ตอนเขียนรายงาน วPA ภายหลัง\n\n" +
  `บรรทัดแรกเขียนว่า ชื่อไฟล์: ตามด้วยชื่อสั้นสำหรับตั้งชื่อไฟล์ ${NAME_RULE}\n` +
  "บรรทัดต่อไปเขียนดัชนีภาษาไทย ๑–๓ บรรทัด ไม่ขึ้นหัวข้อ ไม่ใช้ markdown ระบุเท่าที่เห็นในไฟล์จริง:\n" +
  "ชนิด (เช่น คำสั่ง เกียรติบัตร หนังสือเชิญ บันทึกข้อความ รูปกิจกรรม รายงานผลการเรียน) · เรื่อง · หน่วยงาน · วันที่ · " +
  "เลขที่หนังสือ/คำสั่ง · ชื่อคนหรือกิจกรรมที่สำคัญ · " +
  // คำถามที่ถามบ่อยตอบได้จากดัชนีเลย ไม่ต้องเปิดไฟล์ซ้ำ (เปิดไฟล์มีค่าอ่านทุกครั้ง)
  "ตัวเลขสรุปที่มีในไฟล์ เช่น จำนวนนักเรียน การกระจายผลการเรียน จำนวนที่ได้ 0 ร มส\n" +
  "สิ่งที่ไม่เห็นในไฟล์ห้ามเดา — ถ้าอ่านไม่ออกให้ตอบว่า อ่านไม่ออก";

/** ไฟล์เป็นบล็อกที่โมเดลอ่านได้ — undefined = ชนิดที่ส่งไม่ได้ */
export async function fileBlock(
  file: { mimeType: string; filename: string },
  data: Buffer,
): Promise<Anthropic.Beta.BetaContentBlockParam | undefined> {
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

/** เรียกตัวอ่านไฟล์ — ทั้งทำดัชนี ตั้งชื่อ และตอบคำถามจากไฟล์ ใช้ค่าเดียวกัน */
export async function callReader(args: {
  content: Anthropic.Beta.BetaContentBlockParam[];
  effort: "low" | "medium";
  maxTokens: number;
}): Promise<Anthropic.Beta.BetaMessage> {
  return getClient().beta.messages.create({
    model: READER_MODEL,
    max_tokens: args.maxTokens,
    // thinking ปิดไม่ได้บนรุ่นนี้ — คุมด้วย effort แทน
    output_config: { effort: args.effort },
    ...(supportsRefusalFallback(READER_MODEL)
      ? {
          betas: ["server-side-fallback-2026-07-01" as const],
          fallbacks: "default" as const,
        }
      : {}),
    messages: [{ role: "user", content: args.content }],
  });
}

export function replyText(response: Anthropic.Beta.BetaMessage): string {
  if (response.stop_reason === "refusal") return "";
  return response.content
    .filter((part): part is Anthropic.Beta.BetaTextBlock => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

export async function logReaderUsage(
  taskId: string | null,
  response: Anthropic.Beta.BetaMessage,
): Promise<void> {
  await logUsage({
    taskId,
    agentId: "fodfod",
    model: response.model,
    tokens: extractTokens(response.usage),
  }).catch((error: unknown) => console.error("[portfolio] บันทึกค่าใช้จ่ายไม่สำเร็จ:", error));
}

async function summarizeOne(
  file: Awaited<ReturnType<typeof pendingPortfolioSummaries>>[number],
): Promise<void> {
  if (file.sizeBytes > MAX_INLINE_BYTES) {
    await savePortfolioFileSummary(file.id, "");
    return;
  }
  // ปกติยังอยู่บนเครื่อง (สำเนาถูกลบหลังทำดัชนีเสร็จ) — ถอยไป Drive เผื่อแถวที่รับช่วงไฟล์จากแถวอื่น
  const data = await loadPortfolioFile(file);
  const block = data ? await fileBlock(file, data) : undefined;
  if (!block) {
    await savePortfolioFileSummary(file.id, "");
    return;
  }

  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await callReader({
      effort: "low",
      maxTokens: 2000,
      content: [
        block,
        {
          type: "text",
          // ชื่อรายการช่วยให้อ่านบริบทถูก แต่ดัชนีต้องมาจากไฟล์ ไม่ใช่ลอกชื่อรายการ
          text: `${INSTRUCTION}\n\nรายการในพอร์ตที่ไฟล์นี้ผูกอยู่: ${file.title}`,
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

  await logReaderUsage(file.sourceTaskId, response);
  const { label, summary } = parseIndexReply(replyText(response));
  await savePortfolioFileSummary(file.id, summary, label);
}

/**
 * ตั้งชื่อจากข้อความดัชนีที่มีอยู่แล้ว — ไม่อ่านไฟล์ซ้ำ
 *
 * สำหรับไฟล์ที่ทำดัชนีไว้ก่อนมีการตั้งชื่อ (ปพ.5 แปดไฟล์ชุดแรก) และรอบที่โมเดลลืมบรรทัดชื่อ
 * ส่งแค่ข้อความไม่กี่ร้อยโทเคน ราว $0.005 ต่อไฟล์ เทียบกับอ่าน PDF ใหม่ราว $0.05
 */
async function labelOne(file: Awaited<ReturnType<typeof pendingPortfolioLabels>>[number]): Promise<void> {
  const response = await callReader({
    effort: "low",
    maxTokens: 1000,
    content: [
      {
        type: "text",
        text:
          `ตั้งชื่อไฟล์สั้น ๆ ให้ไฟล์ที่มีดัชนีข้างล่าง ${NAME_RULE}\n` +
          "ตอบบรรทัดเดียวว่า ชื่อไฟล์: <ชื่อ>\n\n" +
          `ดัชนี: ${file.summary ?? ""}\nรายการในพอร์ตที่ไฟล์นี้ผูกอยู่: ${file.title}`,
      },
    ],
  });
  await logReaderUsage(file.sourceTaskId, response);
  // ได้ชื่อว่างก็จดว่าง — ใช้ชื่อสำรอง ไม่วนถามซ้ำทุกรอบ
  await savePortfolioFileLabel(file.id, labelFromReply(replyText(response)));
}

let summarizing: Promise<number> | undefined;

/** สรุปไฟล์ที่ยังไม่มีดัชนี แล้วตั้งชื่อให้ไฟล์ที่มีดัชนีแต่ยังไม่มีชื่อ — กันรันซ้อนแบบเดียวกับการอัป Drive */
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
    for (const file of await pendingPortfolioLabels()) {
      try {
        await labelOne(file);
        done += 1;
      } catch (error) {
        console.error(`[portfolio] ตั้งชื่อไฟล์ ${file.id} ไม่สำเร็จ (จะลองรอบหน้า):`, error);
      }
    }
    return done;
  })().finally(() => {
    summarizing = undefined;
  });
  return summarizing;
}

/**
 * งานเบื้องหลังของไฟล์ในพอร์ต — ผู้เรียกไม่รอ ช้าหรือล้มก็ไม่มีอะไรหาย รอบหน้าหยิบต่อเอง
 *
 * ลำดับ: สรุปดัชนีกับอัปขึ้น Drive ไม่ขึ้นต่อกัน รันคู่กัน → เปลี่ยนชื่อบน Drive ตามดัชนี
 * → ลบสำเนาบน VPS (ต้องหลังสองขั้นแรก เพราะทั้งคู่อ่านไฟล์จากดิสก์)
 *
 * เรียกหลังจดทุกครั้ง และทุกครึ่งชั่วโมงพร้อมรอบเขียน Vault (queue/worker.ts) — ของที่ค้างจาก
 * deploy/รีสตาร์ต จึงตามเสร็จเองโดยไม่ต้องรอให้มีคนจดรายการใหม่
 */
export async function processPortfolioFiles(options: { vaultSync?: boolean } = {}): Promise<number> {
  let changed = 0;
  const step = async (name: string, run: () => Promise<number>): Promise<void> => {
    try {
      changed += await run();
    } catch (error) {
      console.error(`[portfolio] ${name}ล้มเหลว:`, error);
    }
  };

  await step("รับไฟล์ร่วม", adoptSharedCopies);
  await Promise.all([step("สรุปดัชนี", summarizePortfolioFiles), step("อัป Drive", syncPortfolioUploads)]);
  await step("เปลี่ยนชื่อบน Drive", syncPortfolioNames);
  await step("ลบสำเนาบนเครื่อง", discardPortfolioLocalCopies);

  // ดัชนี ชื่อ และลิงก์ Drive เพิ่งเปลี่ยน — เขียน Vault อีกรอบให้ ChatGPT/Codex เห็นด้วย
  // ไม่มีอะไรเปลี่ยนก็ไม่ต้องปลุก (รอบตามตารางเรียกที่นี่ทุกครึ่งชั่วโมง)
  if (changed > 0 && options.vaultSync !== false) requestVaultSync();
  return changed;
}
