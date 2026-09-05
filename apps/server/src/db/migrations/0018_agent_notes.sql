-- ความจำรายตัวของเอเจ้นท์ — ความรู้งาน ไม่ใช่ข้อมูลจริง
--
-- แยกความจำสามชนิดให้ขาด (โครงการ AI ส่วนใหญ่พังตรงนี้):
--   ๑ ความรู้งาน (สำนวน รูปแบบ ความชอบของผู้บริหาร) → ตารางนี้
--   ๒ ข้อมูลจริง (ใครมีผลงานอะไร ตัวชี้วัดรหัสอะไร) → **ฐานข้อมูลเท่านั้น**
--     ถ้าให้เอเจ้นท์จำเอง วันหนึ่งจะมีความจริงสองชุดที่ขัดกันโดยไม่มีใครรู้ว่าอันไหนถูก
--   ๓ บทสนทนา → history_limit ที่มีอยู่แล้ว
--
-- ความไม่สมมาตรที่เป็นหัวใจ: กระดานงานเขียนได้อิสระเพราะเดี๋ยวก็ปิดพร้อมงาน
-- ส่วนแถวในตารางนี้ติดตัวเอเจ้นท์ไปตลอด จึงต้องผ่านมือเจ้าของระบบก่อนถูกใช้จริง
CREATE TABLE IF NOT EXISTS agent_notes (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- เจ้าของโน้ต — อ่านได้เฉพาะของตัวเอง บังคับในโค้ด ไม่ใช่ในพรอมป์
  agent_id       text        NOT NULL,
  -- pending = เอเจ้นท์จดไว้ รออนุมัติ · approved = แนบเข้างานจริง
  -- archived = เลิกใช้แล้ว แต่ไม่ลบ (เก็บถูกมาก แนบต่างหากที่มีราคา)
  status         text        NOT NULL DEFAULT 'pending',
  title          text        NOT NULL,
  body           text        NOT NULL,
  -- ปักหมุด = ได้แนบก่อนเสมอเมื่อชนเพดานโทเค็น
  pinned         boolean     NOT NULL DEFAULT false,
  -- โน้ตนี้ตั้งใจเขียนแทนโน้ตเก่าข้อไหน (ยุบของซ้ำให้เหลือข้อเดียวที่เขียนดี)
  replaces_id    uuid        REFERENCES agent_notes (id) ON DELETE SET NULL,
  -- งานที่เป็นต้นเรื่อง — วันที่ผลลัพธ์ออกมาแปลก จะได้ย้อนดูได้ว่าจดมาจากไหน
  source_task_id uuid        REFERENCES tasks (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  approved_at    timestamptz
);

CREATE INDEX IF NOT EXISTS agent_notes_agent_idx
  ON agent_notes (agent_id, status, pinned, created_at);
