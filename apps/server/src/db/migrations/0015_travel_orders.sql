-- คำสั่งไปราชการ — เอกสารต้นเรื่องของการไปราชการหนึ่งครั้ง
--
-- **นี่คือแหล่งความจริงของรายละเอียดงาน** สำหรับรายการที่ผูกกับคำสั่ง
-- ครูสิบคนที่ไปคำสั่งเดียวกันได้รายการคนละแถวก็จริง แต่ชื่อเรื่อง สถานที่ และวันที่
-- อ่านจากแถวนี้แถวเดียว แก้ที่นี่ทีเดียวจึงเปลี่ยนของทุกคนพร้อมกันโดยไม่ต้องไล่อัปเดต
--
-- order_no เป็น text ไม่ใช่ integer เพราะเลขคำสั่งจริงมีทั้งเลขศูนย์นำหน้าและตัวอักษรปน
CREATE TABLE IF NOT EXISTS travel_orders (
  id           serial      PRIMARY KEY,
  order_no     text        NOT NULL,
  -- ปี พ.ศ. ตามที่พิมพ์บนคำสั่ง (เลขคำสั่งซ้ำได้ข้ามปี จึงต้องมีปีคู่กันเสมอ)
  order_year   integer     NOT NULL,
  title        text,
  venue        text,
  organizer    text,
  start_date   date,
  end_date     date,
  note         text,
  -- true = ครูกรอกเลขที่ยังไม่มีในระบบ ระบบสร้างค้างไว้ให้ รอผู้ดูแลมาเติมและตรวจ
  is_draft     boolean     NOT NULL DEFAULT false,
  created_by_staff_id integer REFERENCES staff (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_no, order_year)
);

-- บุคลากรที่มีชื่อในคำสั่ง — ผู้ดูแลบันทึกล่วงหน้าได้ และเพิ่มได้ตอนกรอกรายงาน
CREATE TABLE IF NOT EXISTS travel_order_staff (
  order_id  integer NOT NULL REFERENCES travel_orders (id) ON DELETE CASCADE,
  staff_id  integer NOT NULL REFERENCES staff (id)         ON DELETE CASCADE,
  PRIMARY KEY (order_id, staff_id)
);

ALTER TABLE teacher_records
  -- ผูกกับคำสั่ง = รายละเอียดงานอ่านจากคำสั่ง ไม่ใช่จากคอลัมน์ของแถวตัวเอง
  ADD COLUMN IF NOT EXISTS travel_order_id integer REFERENCES travel_orders (id) ON DELETE SET NULL,
  -- ภาพเสริมอีกหนึ่งภาพ คนละปุ่มกับภาพหลัก (เช่น ภาพคำสั่ง + ภาพกิจกรรม)
  ADD COLUMN IF NOT EXISTS extra_image_filename     text,
  ADD COLUMN IF NOT EXISTS extra_image_storage_path text,
  ADD COLUMN IF NOT EXISTS extra_image_sha256       text,
  ADD COLUMN IF NOT EXISTS extra_drive_file_id      text,
  ADD COLUMN IF NOT EXISTS extra_drive_view_url     text;

CREATE INDEX IF NOT EXISTS teacher_records_order_idx ON teacher_records (travel_order_id);

-- ชื่อชนิดให้ตรงความหมาย: อันนี้คือควบคุมนักเรียนไปร่วมกิจกรรม (เข้าค่าย ทัศนศึกษา)
-- ส่วน "ผู้ฝึกซ้อม/ควบคุมนักเรียนแข่งขัน" ที่ได้รางวัล ยังอยู่ใต้หมวดรางวัลเหมือนเดิม
UPDATE record_kinds SET name = 'ควบคุมนักเรียนร่วมกิจกรรม'
WHERE record_type = 'other' AND name = 'ควบคุมนักเรียน';
