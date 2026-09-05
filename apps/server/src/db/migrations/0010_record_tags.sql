-- ติดแฮชแท็กรายบรรทัดได้ ไม่ใช่เฉพาะงานใหญ่
--
-- 0009 ให้ติดแท็กได้เฉพาะ "งาน" ซึ่งครอบไม่ถึงของจริง — ผลงานส่วนใหญ่
-- (อบรมออนไลน์ หลักสูตรเดี่ยว ๆ) ไม่ได้อยู่ใต้งานใหญ่อะไรเลย จึงติดแท็กไม่ได้
-- ใช้ตาราง tags ชุดเดิม ไม่สร้างชุดคำใหม่ — แท็ก "ภาษา" ต้องเป็นตัวเดียวกัน
-- ไม่ว่าจะติดกับงานหรือกับผลงาน ไม่งั้นรายงานจะได้มาไม่ครบ
CREATE TABLE IF NOT EXISTS record_tags (
  record_id uuid    NOT NULL REFERENCES teacher_records (id) ON DELETE CASCADE,
  tag_id    integer NOT NULL REFERENCES tags (id)            ON DELETE CASCADE,
  PRIMARY KEY (record_id, tag_id)
);

CREATE INDEX IF NOT EXISTS record_tags_tag_idx ON record_tags (tag_id);

-- ── view ทำรายงาน: tags = แท็กของผลงาน + แท็กที่ตกทอดจากงานที่สังกัด ──
--
-- รวมสองทางไว้ในคอลัมน์เดียวเพราะตอนทำรายงานคำถามคือ "รายการนี้อยู่กลุ่มไหน"
-- ไม่ใช่ "แท็กนี้มาจากไหน" — ติดแท็กให้งานครั้งเดียวแล้วทุกรายการในงานนั้น
-- ถูกดึงออกมาด้วย โดยไม่ต้องไล่ติดทีละรายการ
DROP VIEW IF EXISTS v_self_development;
DROP VIEW IF EXISTS v_honors;

CREATE VIEW v_self_development AS
  SELECT r.*, k.name AS activity_kind, s.prefix, s.first_name, s.last_name,
         e.name AS event_name,
         (SELECT array_agg(o.name ORDER BY o.name)
            FROM record_organizers ro JOIN organizers o ON o.id = ro.organizer_id
           WHERE ro.record_id = r.id) AS organizers,
         (SELECT array_agg(DISTINCT t.name ORDER BY t.name) FROM tags t
           WHERE t.id IN (SELECT rt.tag_id FROM record_tags rt WHERE rt.record_id = r.id
                          UNION
                          SELECT et.tag_id FROM event_tags et WHERE et.event_id = r.event_id)
         ) AS tags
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
         (SELECT array_agg(DISTINCT t.name ORDER BY t.name) FROM tags t
           WHERE t.id IN (SELECT rt.tag_id FROM record_tags rt WHERE rt.record_id = r.id
                          UNION
                          SELECT et.tag_id FROM event_tags et WHERE et.event_id = r.event_id)
         ) AS tags
  FROM teacher_records r
  JOIN record_kinds k ON k.id = r.kind_id
  JOIN staff s ON s.id = r.staff_id
  LEFT JOIN events e ON e.id = r.event_id
  WHERE k.record_type = 'honor';
