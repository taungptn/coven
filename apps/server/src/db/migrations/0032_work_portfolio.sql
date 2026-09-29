-- พอร์ตงานของเจ้าของระบบ — สิ่งที่ทำ เข้าร่วม ผลิต ได้รับ ระหว่างปี ไว้เขียนรายงาน วPA
--
-- เก็บเป็นตาราง ไม่ใช่ความจำของเอเจ้นท์ (agent_notes) เพราะนี่คือ "ข้อเท็จจริง"
-- ความจำเอเจ้นท์ออกแบบไว้เก็บวิธีทำงาน ต้องรออนุมัติ และแนบได้จำกัด — ถ้าใช้เก็บผลงานทั้งปี
-- ถึงสิ้นปีจะหายไปครึ่งหนึ่ง และจะมีความจริงสองชุดที่ขัดกัน (ดู docs/ระบบเอเจ้นท์.md ข้อ ๓)
--
-- ข้อมูลส่วนตัวของเจ้าของระบบคนเดียว — ให้เฉพาะเอเจ้นท์ที่คุยกับเจ้าของระบบทาง Discord
-- น้องมุดสังและหน้าครูแตะไม่ได้ (บังคับที่ allowedTools)
CREATE TABLE IF NOT EXISTS portfolio_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- วันที่เกิดเรื่องจริง ไม่ใช่วันที่จด — "เมื่อวานไปอบรม" ต้องลงเมื่อวาน
  happened_on date NOT NULL DEFAULT CURRENT_DATE,
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  -- รหัสตัวชี้วัด วPA (1.1–3.3) — ตรวจกับรายการใน skills/fodfod-dispatcher/context/vpa-indicators.md
  indicators text[] NOT NULL DEFAULT '{}',
  -- แท็กอิสระ สำหรับรายงานอื่นระหว่างปีที่ไม่ได้จัดตาม วPA
  tags text[] NOT NULL DEFAULT '{}',
  source_task_id uuid REFERENCES tasks(id) ON DELETE SET NULL,
  -- ห้อง/เธรดกับข้อความต้นทาง — ย้อนกลับไปดูว่าตอนนั้นคุยอะไรกัน
  source_ref text,
  source_message_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- ลบแบบซ่อน — ของที่จดผิดอาจเป็นของที่ต้องใช้ตอนสิ้นปี กดคืนได้
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS portfolio_entries_happened_idx
  ON portfolio_entries (happened_on) WHERE deleted_at IS NULL;

-- รูปของแต่ละรายการ — ไฟล์ต้นฉบับอยู่ใน task_files บนดิสก์แล้ว ตารางนี้แค่ผูก + จำว่าขึ้น Drive หรือยัง
CREATE TABLE IF NOT EXISTS portfolio_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES portfolio_entries(id) ON DELETE CASCADE,
  task_file_id uuid NOT NULL REFERENCES task_files(id) ON DELETE CASCADE,
  -- ว่าง = ยังไม่ขึ้น Drive (Drive ปิดอยู่ หรืออัปไม่สำเร็จ) รอบหน้าที่จดจะลองใหม่
  drive_file_id text,
  drive_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entry_id, task_file_id)
);
