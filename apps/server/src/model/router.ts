import Anthropic from "@anthropic-ai/sdk";

import { config } from "../config.js";
import { recordUsage } from "../db/repo.js";
import { calcCostUsd, type TokenCounts } from "./pricing.js";

let client: Anthropic | undefined;

/**
 * Model Router — จุดเดียวที่ตัดสินใจว่าจะยิงโมเดลไหน ด้วย effort เท่าไร
 * และเป็นจุดเดียวที่บันทึกค่าใช้จ่ายลง model_usage
 */
export function getClient(): Anthropic {
  if (!client) {
    if (!config.anthropicApiKey) {
      throw new Error(
        "ยังไม่ได้ตั้ง ANTHROPIC_API_KEY ใน .env — ระบบเรียกโมเดลไม่ได้",
      );
    }
    client = new Anthropic({ apiKey: config.anthropicApiKey });
  }
  return client;
}

export function hasApiKey(): boolean {
  return Boolean(config.anthropicApiKey);
}

/**
 * โมเดลที่รองรับ server-side refusal fallbacks
 *
 * ฟีเจอร์นี้ผูกกับ stop_reason "refusal" ซึ่งมีเฉพาะตระกูล Opus 5 ขึ้นไปกับ Fable
 * ส่งพารามิเตอร์ fallbacks ไปให้โมเดลอื่นจะได้ 400 กลับมา
 */
const REFUSAL_FALLBACK_MODELS = new Set([
  "claude-fable-5",
  "claude-mythos-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-opus-4-8",
  "claude-opus-4-7",
]);

export function supportsRefusalFallback(model: string): boolean {
  return REFUSAL_FALLBACK_MODELS.has(model);
}

/**
 * โมเดลรุ่นเล็กที่ไม่รองรับ adaptive thinking และ output_config.effort
 *
 * ส่งพารามิเตอร์พวกนี้ไปจะได้ 400 **ทั้งคำขอ** ไม่ใช่แค่ถูกเมิน จึงต้องคัดออกก่อนส่ง
 * ไม่งั้น agent ที่ตั้งโมเดลเป็น haiku จะพังทุกครั้งโดยหาสาเหตุยาก —
 * ค่าใช้จ่ายเป็นศูนย์ เวลาเป็นศูนย์ ดูเผิน ๆ เหมือนไม่ได้เรียกโมเดลเลย
 */
const LIGHTWEIGHT_MODELS = new Set([
  "claude-haiku-4-5",
  "claude-haiku-4-5-20251001",
]);

export function supportsAdaptiveThinking(model: string): boolean {
  return !LIGHTWEIGHT_MODELS.has(model);
}

export function supportsEffort(model: string): boolean {
  return !LIGHTWEIGHT_MODELS.has(model);
}

/** ดึงตัวเลข token จาก usage ของ response (ฟิลด์ cache อาจไม่มีในบางกรณี) */
export function extractTokens(usage: {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}): TokenCounts {
  return {
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

export interface LogUsageArgs {
  taskId: string | null;
  agentId: string;
  model: string;
  tokens: TokenCounts;
}

/** บันทึก usage + cost ของ API call หนึ่งครั้ง */
export async function logUsage(args: LogUsageArgs): Promise<number> {
  const costUsd = calcCostUsd(args.model, args.tokens);
  await recordUsage({
    taskId: args.taskId,
    agentId: args.agentId,
    model: args.model,
    inputTokens: args.tokens.inputTokens,
    outputTokens: args.tokens.outputTokens,
    cacheReadTokens: args.tokens.cacheReadTokens,
    cacheWriteTokens: args.tokens.cacheWriteTokens,
    costUsd,
  });
  return costUsd;
}
