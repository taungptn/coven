-- ผลงานของครู: การพัฒนาตนเอง และ รางวัล/การยกย่องเชิดชูเกียรติ
--
-- ทั้งสองเรื่องมีช่องเหมือนกันทุกช่อง ต่างกันแค่ชนิดกิจกรรม จึงเก็บตารางเดียว
-- แล้วแยกเป็นสองมุมมองด้วย view ท้ายไฟล์ — เพิ่มชนิดใหม่ทีหลังได้ด้วย INSERT
-- ไม่ต้องเขียน migration (แนวเดียวกับตารางรหัสใน 0004_staff.sql)

CREATE TABLE IF NOT EXISTS record_kinds (
  id           serial PRIMARY KEY,
  -- development = การพัฒนาตนเอง | honor = รางวัล/ยกย่องเชิดชูเกียรติ
  record_type  text NOT NULL,
  name         text NOT NULL,
  sort         integer NOT NULL DEFAULT 0,
  CONSTRAINT record_kinds_unique UNIQUE (record_type, name)
);

INSERT INTO record_kinds (record_type, name, sort) VALUES
  ('development', 'ผ่านการอบรม',    1),
  ('development', 'ทดสอบ',          2),
  ('development', 'เข้าร่วมประชุม',   3),
  ('development', 'สัมมนา',          4),
  ('development', 'เป็นคณะทำงาน',    5),
  ('development', 'กรรมการ',         6),
  ('development', 'เป็นวิทยากร',      7),
  ('honor',       'ได้รางวัล',        1),
  ('honor',       'ได้รับการยกย่อง',   2),
  ('honor',       'เชิดชูเกียรติ',     3),
  ('honor',       'เป็นผู้ฝึกซ้อม',    4),
  ('honor',       'ควบคุมนักเรียนแข่งขัน', 5)
ON CONFLICT (record_type, name) DO NOTHING;

-- ผลงานที่ครูยืนยันแล้ว — แถวในนี้คือความจริง ไม่ใช่ร่าง
CREATE TABLE IF NOT EXISTS teacher_records (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- เจ้าของผลงาน = คนที่ชื่อปรากฏบนเกียรติบัตร ไม่ใช่คนที่ส่งเข้ามา
  staff_id              integer NOT NULL REFERENCES staff (id) ON DELETE RESTRICT,
  -- คนที่ส่งเข้ามา — ครูส่งแทนเพื่อนได้ ต้องรู้ว่าใครกรอกข้อมูลให้ใคร
  submitted_by_staff_id integer REFERENCES staff (id) ON DELETE SET NULL,
  -- ชื่อตามที่พิมพ์บนใบจริง เก็บไว้ตรวจว่าจับคู่เข้าทะเบียนถูกคนไหม
  name_on_certificate   text,
  kind_id               integer NOT NULL REFERENCES record_kinds (id),

  title      text NOT NULL,   -- เรื่อง (ชื่อรายการ) ห้ามมีวันที่/ชั่วโมง/สถานที่ปน
  organizer  text,            -- หน่วยงานที่จัด
  venue      text,            -- สถานที่ (จัดออนไลน์ให้เก็บคำว่า "ออนไลน์" ตรง ๆ)

  start_date date NOT NULL,   -- วันที่จัดงาน เป็น ค.ศ. (แปลงจาก พ.ศ. แล้ว)
  end_date   date,            -- ถึงวันที่ เฉพาะงานหลายวัน
  -- ข้อความวันที่ตามที่พิมพ์บนใบจริง เก็บไว้ตรวจย้อนว่าแปลง พ.ศ. ถูกไหม
  date_text  text,
  -- จำนวนชั่วโมงอบรมตามที่ระบุบนใบ ใช้นับรวมชั่วโมงพัฒนาตนเองตอนส่ง ก.ค.ศ.
  -- ว่าง = ใบไม่ได้ระบุ ห้ามเดาจากจำนวนวัน
  hours      integer,
  -- ปีงบประมาณ (พ.ศ.) เริ่ม ๑ ต.ค. — คำนวณตอนบันทึก ไม่คำนวณตอนทำรายงาน
  -- เก็บเป็นคอลัมน์เพื่อให้ index ใช้ได้ และตัวเลขไม่เปลี่ยนย้อนหลัง
  fiscal_year integer NOT NULL,

  -- false = ใช้รูปกิจกรรมแทนเกียรติบัตร ข้อมูลมาจากคำบอกของครู ไม่ได้อ่านจากภาพ
  is_certificate     boolean NOT NULL DEFAULT true,
  image_filename     text,
  image_storage_path text,   -- ต้นฉบับบนดิสก์ เก็บไว้เสมอแม้อัป Drive แล้ว
  image_sha256       text,   -- ใช้ตรวจว่าไฟล์เดียวกันถูกส่งซ้ำไหม
  drive_file_id      text,   -- ว่าง = ยังไม่ได้อัปขึ้น Drive สคริปต์ backfill จะตามเก็บ
  drive_view_url     text,

  source_task_id uuid REFERENCES tasks (id) ON DELETE SET NULL,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teacher_records_date_order CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS teacher_records_staff_idx
  ON teacher_records (staff_id, fiscal_year DESC);
-- ตรวจรายการซ้ำชั้นที่ ๑: ไฟล์เดียวกันเป๊ะ
CREATE INDEX IF NOT EXISTS teacher_records_sha_idx
  ON teacher_records (image_sha256);
-- ตรวจรายการซ้ำชั้นที่ ๒: คนเดียวกัน วันเดียวกัน
CREATE INDEX IF NOT EXISTS teacher_records_dup_idx
  ON teacher_records (staff_id, start_date);
-- สคริปต์อัป Drive ย้อนหลังกวาดเฉพาะแถวที่ยังไม่มีไฟล์บน Drive
CREATE INDEX IF NOT EXISTS teacher_records_drive_pending_idx
  ON teacher_records (drive_file_id) WHERE drive_file_id IS NULL;

-- ร่างที่ยังไม่ยืนยัน
--
-- แยกจาก teacher_records เพราะทุกช่องต้องยอมให้ว่างได้ — ส่งรูปกิจกรรมมาแทน
-- เกียรติบัตรแล้วระบบจะรู้ข้อมูลไม่ครบ ต้องถามครูก่อนถึงจะบันทึกจริงได้
--
-- และที่สำคัญกว่านั้น: เทิร์นยืนยันเป็น task ใหม่ที่ไม่มีไฟล์แนบ ภาพจากเทิร์นก่อน
-- หายไปจากสายตาโมเดลแล้ว ถ้าไม่มีตารางนี้ก็ไม่มีทางผูกภาพเข้ากับผลงานได้
CREATE TABLE IF NOT EXISTS record_drafts (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,   -- รหัสสั้น ๔ ตัว ให้ครูอ้างถึงตอนยืนยัน/แก้/ยกเลิก

  -- เจ้าของผลงาน — ว่างได้ เพราะตอนเพิ่งอ่านใบอาจยังจับคู่ชื่อไม่ได้
  staff_id              integer REFERENCES staff (id) ON DELETE CASCADE,
  -- คนที่ส่งเข้ามา — รู้แน่นอนเสมอ เพราะมาจากบัญชี LINE ที่ผูกไว้แล้ว
  submitted_by_staff_id integer NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  name_on_certificate   text,

  task_id    uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  source_ref text NOT NULL,   -- line:U… ใช้กันการยืนยันร่างข้ามคน

  record_type text NOT NULL,
  kind_id     integer REFERENCES record_kinds (id),
  title text, organizer text, venue text,
  date_text text, start_date date, end_date date, hours integer,
  is_certificate boolean NOT NULL DEFAULT true,
  -- ช่องที่ยังไม่รู้ ใช้สั่งให้ agent ถามครูให้ครบก่อนยืนยัน
  missing_fields text[] NOT NULL DEFAULT '{}',

  image_filename text, image_storage_path text, image_sha256 text,

  status              text NOT NULL DEFAULT 'pending',  -- pending | confirmed | cancelled
  confirmed_record_id uuid REFERENCES teacher_records (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT record_drafts_code_unique UNIQUE (code)
);

CREATE INDEX IF NOT EXISTS record_drafts_pending_idx
  ON record_drafts (submitted_by_staff_id, status);

-- สองมุมมองนี้คือ "สองตาราง" ตามที่ตกลงกันไว้ ใช้ทำรายงานได้ตรง ๆ
CREATE OR REPLACE VIEW v_self_development AS
  SELECT r.*, k.name AS activity_kind, s.prefix, s.first_name, s.last_name
  FROM teacher_records r
  JOIN record_kinds k ON k.id = r.kind_id
  JOIN staff s ON s.id = r.staff_id
  WHERE k.record_type = 'development';

CREATE OR REPLACE VIEW v_honors AS
  SELECT r.*, k.name AS activity_kind, s.prefix, s.first_name, s.last_name
  FROM teacher_records r
  JOIN record_kinds k ON k.id = r.kind_id
  JOIN staff s ON s.id = r.staff_id
  WHERE k.record_type = 'honor';
