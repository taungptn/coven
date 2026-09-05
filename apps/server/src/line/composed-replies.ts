/**
 * ข้อความที่โค้ดประกอบไว้แล้ว รอส่งตอนงานเสร็จ
 *
 * ทำไมต้องมี: ปกติข้อความที่ครูได้รับคือสิ่งที่โมเดลเขียน ซึ่งเปลี่ยนถ้อยคำได้ทุกครั้ง
 * แม้จะกำกับใน skill ไว้แค่ไหนก็ตาม พอเจ้าของระบบแก้เทมเพลตในหน้า dashboard
 * ก็จะไม่มีผลกับข้อความส่วนนี้เลย
 *
 * ตัว tool จึงประกอบข้อความจากเทมเพลตด้วยข้อมูลที่บันทึกจริง แล้วฝากไว้ที่นี่
 * ฝั่ง notify หยิบไปส่งแทนคำตอบของโมเดล — เทมเพลตจึงบังคับใช้ ๑๐๐%
 *
 * เก็บใน memory ได้เพราะ tool กับ notify อยู่ในโปรเซสเดียวกัน (index.ts รันทั้งคู่)
 * ถ้าวันหลังแยก worker ออกไป ตัวนี้จะคืน undefined แล้วระบบตกไปใช้คำตอบของโมเดลแทน
 * — เสื่อมสภาพอย่างถูกต้องโดยไม่ต้องแก้โค้ด
 */
const replies = new Map<string, string>();

export function setComposedReply(taskId: string, text: string): void {
  replies.set(taskId, text);
}

export function takeComposedReply(taskId: string): string | undefined {
  const text = replies.get(taskId);
  replies.delete(taskId);
  return text;
}

/** มีข้อความที่โค้ดประกอบไว้แล้วหรือยัง — ใช้ตัดสินว่ายังต้องให้โมเดลพูดปิดท้ายไหม */
export function hasComposedReply(taskId: string): boolean {
  return replies.has(taskId);
}
