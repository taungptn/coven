-- ฐานข้อมูลบุคลากร
-- แยกตารางรหัสออกจากตัวคน เพราะตำแหน่ง/วิทยฐานะ/ฝ่ายงาน เปลี่ยนอยู่เสมอ
-- เก็บเฉพาะสถานะปัจจุบัน ไม่เก็บประวัติ (ตามที่ตกลงกันไว้)

CREATE TABLE IF NOT EXISTS staff_categories (
  id    serial PRIMARY KEY,
  name  text NOT NULL UNIQUE          -- ข้าราชการครู, พนักงานราชการ, ลูกจ้างชั่วคราว ...
);

CREATE TABLE IF NOT EXISTS positions (
  id    serial PRIMARY KEY,
  name  text NOT NULL UNIQUE          -- ผู้อำนวยการ, ครู, ครูผู้ช่วย, ครูอัตราจ้าง ...
);

CREATE TABLE IF NOT EXISTS academic_standings (
  id    serial PRIMARY KEY,
  name  text NOT NULL UNIQUE,         -- ชำนาญการ, ชำนาญการพิเศษ ...
  sort  integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS salary_levels (
  id    serial PRIMARY KEY,
  name  text NOT NULL UNIQUE,         -- คศ.1 .. คศ.5
  sort  integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS funding_sources (
  id    serial PRIMARY KEY,
  name  text NOT NULL UNIQUE          -- เงินระดมทุน, เงินงบประมาณ ...
);

CREATE TABLE IF NOT EXISTS subject_groups (
  id            serial PRIMARY KEY,
  name          text NOT NULL UNIQUE, -- 8 กลุ่มสาระตามหลักสูตร
  head_staff_id integer,              -- หัวหน้ากลุ่มสาระ (ผูกทีหลัง)
  sort          integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS departments (
  id            serial PRIMARY KEY,
  name          text NOT NULL UNIQUE, -- กลุ่มบริหารงานวิชาการ, งบประมาณ ...
  head_staff_id integer,              -- หัวหน้ากลุ่มงาน
  sort          integer NOT NULL DEFAULT 0
);

-- ตัวคน: เก็บเฉพาะสิ่งที่ผูกกับตัวบุคคลจริง ๆ
-- ไม่มีช่อง "ฝ่ายงาน" เพราะคนหนึ่งอยู่ได้หลายฝ่าย และไม่จำเป็นต้องระบุ
-- สิ่งที่ต้องรู้คือใครเป็นหัวหน้า ซึ่งเก็บไว้ที่ตารางฝ่ายงานแทน
CREATE TABLE IF NOT EXISTS staff (
  id                serial PRIMARY KEY,
  prefix            text,             -- ครูต่างชาติไม่มีคำนำหน้าไทย จึงยอมให้ว่างได้
  first_name        text NOT NULL,
  last_name         text NOT NULL,
  category_id       integer REFERENCES staff_categories (id),
  position_id       integer REFERENCES positions (id),
  standing_id       integer REFERENCES academic_standings (id),
  salary_level_id   integer REFERENCES salary_levels (id),
  subject_group_id  integer REFERENCES subject_groups (id),
  funding_source_id integer REFERENCES funding_sources (id),
  -- หน้าที่เฉพาะที่ไม่ใช่กลุ่มสาระ เช่น เจ้าหน้าที่การเงิน นักการภารโรง ช่าง
  job_title         text,
  phone             text,
  email             text,
  -- รหัสบุคคลใน MyOffice (category=NN) ไว้เชื่อมข้อมูลข้ามระบบภายหลัง
  myoffice_id       integer,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE subject_groups
  DROP CONSTRAINT IF EXISTS subject_groups_head_fk,
  ADD CONSTRAINT subject_groups_head_fk
  FOREIGN KEY (head_staff_id) REFERENCES staff (id) ON DELETE SET NULL;

ALTER TABLE departments
  DROP CONSTRAINT IF EXISTS departments_head_fk,
  ADD CONSTRAINT departments_head_fk
  FOREIGN KEY (head_staff_id) REFERENCES staff (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS staff_name_idx ON staff (first_name, last_name);
CREATE INDEX IF NOT EXISTS staff_subject_group_idx ON staff (subject_group_id);
CREATE INDEX IF NOT EXISTS staff_active_idx ON staff (is_active);

-- ค่าตั้งต้นของตารางรหัส
INSERT INTO academic_standings (name, sort) VALUES
  ('ชำนาญการ', 1), ('ชำนาญการพิเศษ', 2), ('เชี่ยวชาญ', 3), ('เชี่ยวชาญพิเศษ', 4)
  ON CONFLICT (name) DO NOTHING;

INSERT INTO salary_levels (name, sort) VALUES
  ('คศ.1', 1), ('คศ.2', 2), ('คศ.3', 3), ('คศ.4', 4), ('คศ.5', 5)
  ON CONFLICT (name) DO NOTHING;

INSERT INTO subject_groups (name, sort) VALUES
  ('ภาษาไทย', 1), ('คณิตศาสตร์', 2), ('วิทยาศาสตร์และเทคโนโลยี', 3),
  ('สังคมศึกษา ศาสนาและวัฒนธรรม', 4), ('สุขศึกษาและพลศึกษา', 5),
  ('ศิลปะ', 6), ('การงานอาชีพ', 7), ('ภาษาต่างประเทศ', 8)
  ON CONFLICT (name) DO NOTHING;

INSERT INTO departments (name, sort) VALUES
  ('สำนักอำนวยการ', 1), ('กลุ่มบริหารงานวิชาการ', 2), ('กลุ่มบริหารงานงบประมาณ', 3),
  ('กลุ่มบริหารงานบุคคล', 4), ('กลุ่มบริหารงานทั่วไป', 5), ('กลุ่มบริหารงานกิจการนักเรียน', 6)
  ON CONFLICT (name) DO NOTHING;
