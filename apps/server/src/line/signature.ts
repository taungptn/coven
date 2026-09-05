import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * ตรวจลายเซ็นของ LINE — กันคนอื่นยิง webhook ปลอมเข้ามาสั่งงานระบบ
 *
 * ต้องคำนวณจาก body ดิบไบต์ต่อไบต์ ถ้าเอา JSON ที่ parse แล้วมา stringify ใหม่
 * ลำดับคีย์กับช่องว่างจะเปลี่ยน ลายเซ็นไม่มีทางตรง
 *
 * ใช้ timingSafeEqual ไม่ใช่ === เพราะการเทียบสตริงแบบปกติหยุดทันทีที่เจอไบต์ต่าง
 * เวลาที่ใช้จึงบอกใบ้ว่าเดาถูกไปกี่ไบต์แล้ว
 */
export function verifyLineSignature(
  rawBody: Buffer,
  signature: string | undefined,
  channelSecret: string,
): boolean {
  if (!signature) return false;

  const expected = createHmac("sha256", channelSecret).update(rawBody).digest();
  const received = Buffer.from(signature, "base64");

  // timingSafeEqual โยน error เมื่อความยาวไม่เท่ากัน ต้องกันไว้ก่อน
  if (expected.length !== received.length) return false;

  return timingSafeEqual(expected, received);
}
