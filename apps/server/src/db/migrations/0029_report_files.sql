-- ไฟล์รายงาน .docx ที่สร้างตามคำขอ — เก็บชั่วคราวแล้วลบทิ้ง
--
-- ต้องมีตารางจริง ไม่ใช่แค่ไฟล์บนดิสก์ เพราะลิงก์ต้องเดาไม่ได้และหมดอายุได้
-- ถ้าอ้างด้วยชื่อไฟล์ตรง ๆ คนที่เคยได้ลิงก์หนึ่งครั้งจะเดาของคนอื่นได้ทันที
CREATE TABLE IF NOT EXISTS report_files (
  token text PRIMARY KEY,
  filename text NOT NULL,
  storage_path text NOT NULL,
  size_bytes integer NOT NULL DEFAULT 0,
  requested_by_staff_id integer REFERENCES staff(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS report_files_expires_idx ON report_files (expires_at);
