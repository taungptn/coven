-- แยก "หน่วยงานที่จัด" และ "ชื่องาน" ออกจากช่องข้อความอิสระ
--
-- ปัญหาที่เจอจากข้อมูลจริง:
--   ๑. ใบเดียวมีหลายหน่วยงานร่วมกันจัด ("สพฐ. และ Canva Education")
--      เก็บเป็นข้อความก้อนเดียวแล้วนับสถิติรายหน่วยงานไม่ได้เลย
--   ๒. ชื่องานใหญ่ถูกฝังอยู่ในชื่อเรื่อง เช่น
--      "รางวัลชนะเลิศ ครูผู้มีผลงานนวัตกรรมฯ เนื่องในงานนิทรรศการเฉลิมพระเกียรติ..."
--      ทำให้ดูไม่ออกว่าครูกี่คนไปงานเดียวกัน และงานหนึ่งมีผลงานกี่รายการ

CREATE TABLE IF NOT EXISTS organizers (
  id         serial PRIMARY KEY,
  name       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- หนึ่งผลงานมีได้หลายหน่วยงาน และหน่วยงานหนึ่งจัดได้หลายผลงาน
CREATE TABLE IF NOT EXISTS record_organizers (
  record_id    uuid    NOT NULL REFERENCES teacher_records (id) ON DELETE CASCADE,
  organizer_id integer NOT NULL REFERENCES organizers (id)      ON DELETE CASCADE,
  PRIMARY KEY (record_id, organizer_id)
);

CREATE INDEX IF NOT EXISTS record_organizers_org_idx
  ON record_organizers (organizer_id);

-- งานใหญ่ที่มีหลายรายการย่อยอยู่ข้างใน
-- เช่น "งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒" ที่มีทั้งแข่งพูดภาษาจีนและวาดภาพ
-- ชื่อควรรวมครั้งที่/ปีไว้ในตัว เพราะงานเดียวกันคนละปีคือคนละงานสำหรับการทำรายงาน
CREATE TABLE IF NOT EXISTS events (
  id         serial PRIMARY KEY,
  name       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE teacher_records
  ADD COLUMN IF NOT EXISTS event_id integer REFERENCES events (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS teacher_records_event_idx
  ON teacher_records (event_id);

-- ย้ายข้อมูลเดิมแบบไม่สูญหาย: ข้อความหน่วยงานที่มีอยู่กลายเป็นหน่วยงานหนึ่งรายการ
-- ไม่พยายามแยก "ก และ ข" ให้อัตโนมัติ เพราะเดาผิดแล้วได้หน่วยงานผีขึ้นมาในระบบ
-- ผู้ดูแลแยกเองทีหลังได้ที่หน้า dashboard
INSERT INTO organizers (name)
SELECT DISTINCT trim(organizer)
FROM teacher_records
WHERE organizer IS NOT NULL AND trim(organizer) <> ''
ON CONFLICT (name) DO NOTHING;

INSERT INTO record_organizers (record_id, organizer_id)
SELECT r.id, o.id
FROM teacher_records r
JOIN organizers o ON o.name = trim(r.organizer)
WHERE r.organizer IS NOT NULL AND trim(r.organizer) <> ''
ON CONFLICT DO NOTHING;

-- คอลัมน์ organizer เดิมยังอยู่ เก็บเป็น "ตามที่พิมพ์บนใบ"
-- แนวเดียวกับ date_text ที่คู่กับ start_date — ไว้ตรวจย้อนว่าแยกหน่วยงานถูกไหม
COMMENT ON COLUMN teacher_records.organizer IS
  'ข้อความหน่วยงานตามที่พิมพ์บนใบ (ดิบ) — ตัวที่ใช้ทำรายงานคือ record_organizers';
