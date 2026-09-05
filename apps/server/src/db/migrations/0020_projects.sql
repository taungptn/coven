-- โปรเจกต์ = กล่องที่ปิดได้ · หนึ่งเธรดใน Discord = หนึ่งโปรเจกต์
--
-- ชั้นกลางระหว่างกระดานงาน (ของงานชิ้นเดียว หายพร้อมงาน) กับความรู้ถาวร
-- (ติดตัวเอเจ้นท์ตลอดไป ต้องผ่านการอนุมัติ) — โน้ตในกล่องเขียนได้อิสระ
-- เพราะเดี๋ยวกล่องก็ปิด นั่นคือความไม่สมมาตรที่เป็นหัวใจของเรื่องความจำ
--
-- ไม่ต้องกดสร้างอะไรเพิ่ม แถวเกิดเองครั้งแรกที่มีคนเขียนโน้ตหรือตั้งสวิตช์ในเธรดนั้น
CREATE TABLE IF NOT EXISTS projects (
  -- id ของเธรด (tasks.source_ref) — ไม่ต้องมีรหัสโปรเจกต์ของตัวเอง
  source_ref       text        PRIMARY KEY,
  title            text,
  -- open = โน้ตยังถูกแนบ · closed = หยุดแนบ แต่ไม่ได้ลบ
  status           text        NOT NULL DEFAULT 'open',
  -- "อย่าเอาความรู้เดิมมาใช้" — เริ่มใหม่จริง ๆ ไม่แนบความจำถาวรของเอเจ้นท์เลย
  ignore_knowledge boolean     NOT NULL DEFAULT false,
  -- "จำไว้เลย" — สิ่งที่เอเจ้นท์จดในกล่องนี้ข้ามขั้นรออนุมัติ
  auto_approve     boolean     NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz
);

-- โน้ตของโปรเจกต์ — เขียนได้อิสระ ไม่ต้องอนุมัติ เพราะขังอยู่ในกล่อง
CREATE TABLE IF NOT EXISTS project_notes (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text        NOT NULL REFERENCES projects (source_ref) ON DELETE CASCADE,
  agent_id   text        NOT NULL,
  task_id    uuid        REFERENCES tasks (id) ON DELETE SET NULL,
  title      text,
  body       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_notes_ref_idx
  ON project_notes (source_ref, created_at);
