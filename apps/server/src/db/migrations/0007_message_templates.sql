-- ข้อความตอบกลับที่แก้ได้จากหน้าเว็บ โดยไม่ต้องแก้โค้ดและ deploy ใหม่
--
-- ค่าเริ่มต้นของทุกข้อความอยู่ในโค้ด (db/templates.ts) ตารางนี้เก็บเฉพาะ "ที่ถูกแก้"
-- ไม่มีแถว = ใช้ค่าเริ่มต้น — ทำให้เพิ่มข้อความใหม่ในโค้ดได้โดยไม่ต้องเขียน migration
-- และกดคืนค่าเดิมได้ด้วยการลบแถวทิ้ง
CREATE TABLE IF NOT EXISTS message_templates (
  key        text PRIMARY KEY,
  body       text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
