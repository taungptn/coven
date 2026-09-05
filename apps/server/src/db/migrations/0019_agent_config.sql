-- ตั้งค่าเอเจ้นท์จากหน้าเว็บ — ทำแบบเดียวกับ "ข้อความตอบกลับ"
--
-- ค่าเริ่มต้นอยู่ในโค้ด (agents/definitions/*.ts และ skills/*.md)
-- ตารางนี้เก็บเฉพาะสิ่งที่ถูกแก้ · "คืนค่าเดิม" = ลบแถวทิ้ง
-- เพิ่มเอเจ้นท์หรือสกิลใหม่จึงไม่ต้องเขียน migration ตาม
CREATE TABLE IF NOT EXISTS agent_overrides (
  agent_id   text        PRIMARY KEY,
  -- เฉพาะฟิลด์ที่ถูกแก้ ฟิลด์ที่ไม่มีในนี้ใช้ค่าจากโค้ด
  fields     jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ประวัติทุกครั้งที่กดบันทึก
--
-- ต้องมีตั้งแต่วันแรก: แก้ system prompt ผิดบรรทัดเดียวแล้วเพี้ยนทั้งระบบ
-- **โดยไม่มี error ให้เห็น** — ของแบบนี้รู้ตัวตอนผลลัพธ์แปลกไปหลายวันแล้ว
-- ถ้าไม่มีที่ให้ย้อนกลับ จะไม่มีทางรู้ด้วยซ้ำว่าเมื่อวานมันเขียนว่าอะไร
CREATE TABLE IF NOT EXISTS agent_versions (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id   text        NOT NULL,
  -- ค่าที่แก้ไว้ ณ เวลานั้น ({} = กลับไปใช้ค่าจากโค้ดทั้งหมด)
  fields     jsonb       NOT NULL,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_versions_agent_idx
  ON agent_versions (agent_id, created_at DESC);

-- เนื้อไฟล์สกิลที่ถูกแก้จากหน้าเว็บ — ค่าเดิมยังอยู่ในไฟล์ .md ในโค้ดเสมอ
--
-- สกิลคือกฎหมายของเอเจ้นท์ เจ้าของระบบแก้ได้ แต่เอเจ้นท์แก้ของตัวเองไม่ได้
-- (ไม่มี tool ไหนเขียนตารางนี้ มีแต่หน้า dashboard)
CREATE TABLE IF NOT EXISTS skill_overrides (
  name       text        PRIMARY KEY,
  body       text        NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
