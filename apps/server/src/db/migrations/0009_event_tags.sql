-- แฮชแท็กของงาน — ใช้ดึงรายงานเฉพาะบางกลุ่ม เช่น #ภาษา #เทคโนโลยี
--
-- เก็บเป็นตารางของตัวเองแทนคอลัมน์ text[] ด้วยเหตุผลเดียวกับ organizers:
--   ๑. แก้ชื่อแท็กครั้งเดียวแล้วเปลี่ยนทุกงานที่ติดอยู่ ไม่ต้องไล่แก้ทีละแถว
--   ๒. นับได้ว่าแท็กหนึ่งมีกี่งาน และ join ทำรายงานได้ตรง ๆ
--   ๓. รายชื่อแท็กที่เคยใช้กลายเป็นชุดคำที่เลือกซ้ำได้ ลดการพิมพ์เพี้ยน
CREATE TABLE IF NOT EXISTS tags (
  id         serial PRIMARY KEY,
  -- เก็บโดยไม่มี # นำหน้า — # เป็นเรื่องของการแสดงผล ไม่ใช่ส่วนหนึ่งของชื่อ
  name       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- กัน "AI" กับ "ai" กลายเป็นสองแท็กที่ดูเหมือนกันในรายงาน
CREATE UNIQUE INDEX IF NOT EXISTS tags_name_lower_idx ON tags (lower(name));

-- งานหนึ่งติดได้หลายแท็ก และแท็กหนึ่งใช้ได้หลายงาน
CREATE TABLE IF NOT EXISTS event_tags (
  event_id integer NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  tag_id   integer NOT NULL REFERENCES tags (id)   ON DELETE CASCADE,
  PRIMARY KEY (event_id, tag_id)
);

CREATE INDEX IF NOT EXISTS event_tags_tag_idx ON event_tags (tag_id);

-- ── สร้าง view ทำรายงานใหม่ทั้งสองตัว ─────────────────────────
--
-- ของเดิมสร้างไว้ตั้งแต่ 0006 ด้วย `r.*` ซึ่ง Postgres คลี่เป็นรายชื่อคอลัมน์
-- ตั้งแต่ตอนสร้าง — คอลัมน์ event_id ที่เพิ่มใน 0008 จึงไม่เคยโผล่ใน view เลย
-- ต้อง DROP แล้วสร้างใหม่ CREATE OR REPLACE ทำไม่ได้เพราะลำดับคอลัมน์เปลี่ยน
--
-- เพิ่มท้าย view: ชื่องาน · หน่วยงาน · แท็ก — ครบพอที่จะ export รายงานจาก
-- view เดียวโดยไม่ต้อง join เอง และกรองด้วย `WHERE 'ภาษา' = ANY(tags)` ได้ตรง ๆ
DROP VIEW IF EXISTS v_self_development;
DROP VIEW IF EXISTS v_honors;

CREATE VIEW v_self_development AS
  SELECT r.*, k.name AS activity_kind, s.prefix, s.first_name, s.last_name,
         e.name AS event_name,
         (SELECT array_agg(o.name ORDER BY o.name)
            FROM record_organizers ro JOIN organizers o ON o.id = ro.organizer_id
           WHERE ro.record_id = r.id) AS organizers,
         (SELECT array_agg(t.name ORDER BY t.name)
            FROM event_tags et JOIN tags t ON t.id = et.tag_id
           WHERE et.event_id = r.event_id) AS tags
  FROM teacher_records r
  JOIN record_kinds k ON k.id = r.kind_id
  JOIN staff s ON s.id = r.staff_id
  LEFT JOIN events e ON e.id = r.event_id
  WHERE k.record_type = 'development';

CREATE VIEW v_honors AS
  SELECT r.*, k.name AS activity_kind, s.prefix, s.first_name, s.last_name,
         e.name AS event_name,
         (SELECT array_agg(o.name ORDER BY o.name)
            FROM record_organizers ro JOIN organizers o ON o.id = ro.organizer_id
           WHERE ro.record_id = r.id) AS organizers,
         (SELECT array_agg(t.name ORDER BY t.name)
            FROM event_tags et JOIN tags t ON t.id = et.tag_id
           WHERE et.event_id = r.event_id) AS tags
  FROM teacher_records r
  JOIN record_kinds k ON k.id = r.kind_id
  JOIN staff s ON s.id = r.staff_id
  LEFT JOIN events e ON e.id = r.event_id
  WHERE k.record_type = 'honor';
