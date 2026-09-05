-- รากฐานของทีมเอเจ้นท์: กลุ่มงาน · กระดานงาน · ตารางเส้นทางห้อง
--
-- สามอย่างนี้อยู่ในไฟล์เดียวกันเพราะเป็นของชิ้นเดียวกันในทางความคิด —
-- "งานหนึ่งชิ้นที่หลายตัวช่วยกันทำ" ต้องมีที่รวมงาน (root_task_id)
-- มีที่วางของกลาง (board_notes) และมีกติกาว่าใครรับงานจากห้องไหน (agent_routes)

-- ── ๑. กลุ่มงาน: task แม่กับ task ลูกทั้งหมดคือ "งานหนึ่งชิ้น" ──────────
--
-- เดิมความสัมพันธ์มีแค่ parent_task_id ซึ่งบอกได้แค่ "ใครส่งงานให้ใคร"
-- แต่ตอบไม่ได้ในคำสั่งเดียวว่า "งานชิ้นนี้ใช้เงินไปเท่าไหร่แล้ว" หรือ
-- "ตอนนี้ถึงขั้นไหน" เพราะต้องไต่สายพ่อ-ลูกทีละชั้น
-- root_task_id คือคำตอบเดียวกันในราคาที่คงที่ ไม่ว่าสายจะลึกแค่ไหน
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS root_task_id uuid;

-- ชื่อขั้นของงานในสายพาน เช่น "ร่างหนังสือ" · "ปรึกษา" — null = ไม่ได้เป็นสายพาน
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS stage text;

-- ลำดับขั้นในกลุ่ม เริ่มที่ ๑ ที่ตัวแม่ — ใช้เรียงในหน้าจอและบอกว่าล้มที่ขั้นไหน
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS stage_no integer;

-- เพดานค่าใช้จ่ายเฉพาะของงานชิ้นนี้ (ตั้งที่ตัวแม่) null = ใช้เพดานกลางจาก .env
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS budget_usd numeric(12, 6);

-- เติมย้อนหลังให้งานเก่า: ไต่สายพ่อขึ้นไปจนถึงตัวที่ไม่มีพ่อ
WITH RECURSIVE chain AS (
  SELECT id, id AS root_id, parent_task_id
  FROM tasks
  WHERE parent_task_id IS NULL
  UNION ALL
  SELECT t.id, c.root_id, t.parent_task_id
  FROM tasks t
  JOIN chain c ON t.parent_task_id = c.id
)
UPDATE tasks SET root_task_id = chain.root_id
FROM chain
WHERE tasks.id = chain.id AND tasks.root_task_id IS NULL;

CREATE INDEX IF NOT EXISTS tasks_root_task_id_idx ON tasks (root_task_id);

-- ── ๒. กระดานงาน: ของกลางที่ทุกตัวในงานชิ้นเดียวกันเห็นร่วมกัน ─────────
--
-- ผูกกับ "งานหนึ่งชิ้น" ไม่ใช่กับเอเจ้นท์ — จบงานคือกระดานปิด
-- ไม่มีอะไรจากกระดานไหลเข้าความจำถาวรของใครโดยอัตโนมัติ
-- (ความจำถาวรต้องผ่านมือเจ้าของระบบ อยู่คนละตาราง)
--
-- แถวส่วนใหญ่ระบบเขียนให้เอง: บรีฟตอน delegate และผลตอนงานเสร็จ
-- เอเจ้นท์จึงเห็นร่องรอยทั้งสายโดยไม่ต้องเสียเทิร์นเรียก tool อ่าน
CREATE TABLE IF NOT EXISTS board_notes (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- งานชิ้นที่กระดานนี้สังกัด — ลบงานทิ้งแล้วกระดานหายตาม
  root_task_id uuid        NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  -- งานย่อยที่เป็นคนเขียน (null ได้เมื่องานนั้นถูกลบไปแล้ว)
  task_id      uuid        REFERENCES tasks (id) ON DELETE SET NULL,
  agent_id     text        NOT NULL,
  -- brief = โจทย์ที่ส่งต่อ · result = ผลของขั้นนั้น · note = สิ่งที่เอเจ้นท์จดเอง
  kind         text        NOT NULL DEFAULT 'note',
  title        text,
  body         text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS board_notes_root_idx
  ON board_notes (root_task_id, created_at);

-- ── ๓. ตารางเส้นทาง ห้อง → เอเจ้นท์ ───────────────────────────────────
--
-- ทำแบบเดียวกับ "ข้อความตอบกลับ": ค่าเริ่มต้นอยู่ในโค้ด ตารางเก็บเฉพาะที่แก้แล้ว
-- "คืนค่าเดิม" จึงเท่ากับลบแถวทิ้ง ไม่ต้องเขียน migration ตอนเพิ่มห้องใหม่
--
-- ทำตอนมีสามตัวเพราะตอนนี้เป็นการเพิ่มตารางเปล่า ๆ ตอนมีสิบตัวคือการรื้อ
-- ทางเข้าทุกทางที่ตอนนั้นฝัง DEFAULT_AGENT_ID ไว้แล้ว
CREATE TABLE IF NOT EXISTS agent_routes (
  channel_id text        PRIMARY KEY,
  agent_id   text        NOT NULL,
  -- ชื่อห้องไว้ให้คนอ่านออกในหน้า dashboard (id ของ Discord จำไม่ได้)
  label      text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
