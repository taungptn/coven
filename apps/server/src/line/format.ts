import type { LineOutgoingTextMessage } from "./types.js";

/** LINE จำกัดข้อความละ 5000 ตัวอักษร และตอบได้ครั้งละไม่เกิน 5 ข้อความ */
const MAX_CHARS_PER_MESSAGE = 4800;
const MAX_MESSAGES = 5;

/**
 * ตัด markdown ทิ้ง — LINE ไม่ render markdown เลย
 *
 * `**ตัวหนา**` จะโชว์ดอกจันจริง ๆ ให้ครูเห็น skill ห้ามใช้ไว้แล้ว
 * แต่โมเดลเผลอใส่มาได้เสมอ จึงกันอีกชั้นตรงนี้
 */
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 $2")
    .trim();
}

/** แปลงคำตอบของ agent เป็นข้อความ LINE — ตัดเป็นก้อนตามลิมิต */
export function toLineTextMessages(text: string): LineOutgoingTextMessage[] {
  const clean = stripMarkdown(text);
  if (clean.length === 0) {
    return [{ type: "text", text: "(ไม่มีข้อความตอบกลับ)" }];
  }

  const chunks: string[] = [];
  let rest = clean;

  while (rest.length > MAX_CHARS_PER_MESSAGE && chunks.length < MAX_MESSAGES - 1) {
    // ตัดที่ขึ้นบรรทัดใหม่ก่อน ถ้าไม่มีค่อยตัดดิบ ๆ เพื่อไม่ให้ประโยคขาดกลางคัน
    const window = rest.slice(0, MAX_CHARS_PER_MESSAGE);
    const breakAt = window.lastIndexOf("\n");
    const cut = breakAt > MAX_CHARS_PER_MESSAGE / 2 ? breakAt : MAX_CHARS_PER_MESSAGE;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }

  if (rest.length > MAX_CHARS_PER_MESSAGE) {
    rest = `${rest.slice(0, MAX_CHARS_PER_MESSAGE - 20)}\n…(ข้อความยาวเกินไป)`;
  }
  if (rest.length > 0) chunks.push(rest);

  return chunks.map((chunk) => ({ type: "text", text: chunk }));
}
