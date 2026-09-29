/** ราคา USD ต่อ 1 ล้าน token (อ้างอิง ณ 2026-06) */
export interface ModelPrice {
  input: number;
  output: number;
}

const PRICES: Record<string, ModelPrice> = {
  "claude-fable-5": { input: 10, output: 50 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-opus-4-6": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 3, output: 15 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

/** โมเดลที่ไม่รู้จักราคา — ประมาณด้วยเรตของ opus เพื่อไม่ให้ตัวเลขต่ำกว่าจริง */
const FALLBACK_PRICE: ModelPrice = { input: 5, output: 25 };

const CACHE_READ_MULTIPLIER = 0.1;
const CACHE_WRITE_MULTIPLIER = 1.25;

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** ราคาที่ใช้คิดจริงของโมเดลหนึ่ง — หน้า dashboard ใช้ประมาณราคาต่อครั้ง */
export function modelPrice(model: string): ModelPrice {
  return PRICES[model] ?? FALLBACK_PRICE;
}

export function calcCostUsd(model: string, tokens: TokenCounts): number {
  const price = PRICES[model] ?? FALLBACK_PRICE;
  const perToken = price.input / 1_000_000;
  const outPerToken = price.output / 1_000_000;

  return (
    tokens.inputTokens * perToken +
    tokens.outputTokens * outPerToken +
    tokens.cacheReadTokens * perToken * CACHE_READ_MULTIPLIER +
    tokens.cacheWriteTokens * perToken * CACHE_WRITE_MULTIPLIER
  );
}
