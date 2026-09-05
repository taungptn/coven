-- ประวัติการแก้ไขผลงาน — ครูแก้ของตัวเองได้เองแล้ว จึงต้องตอบให้ได้ว่าใครแก้อะไรเมื่อไหร่
--
-- record_id **ไม่ใส่ foreign key โดยตั้งใจ** เพราะแถวประวัติต้องอยู่ต่อหลังรายการถูกลบ
-- ถ้าผูก ON DELETE CASCADE ไว้ ประวัติการลบจะหายไปพร้อมกับสิ่งที่มันบันทึก
-- ซึ่งเป็นเหตุการณ์เดียวที่ต้องการหลักฐานมากที่สุด
--
-- action:  update = แก้ค่าในช่อง · image = เปลี่ยนภาพหลักฐาน
--          delete = ลบรายการ      · not_mine = แจ้งว่าไม่ใช่ผลงานของตัวเอง
CREATE TABLE IF NOT EXISTS record_edits (
  id         bigserial   PRIMARY KEY,
  record_id  uuid        NOT NULL,
  staff_id   integer     NOT NULL REFERENCES staff (id),
  action     text        NOT NULL,
  field      text,
  old_value  text,
  new_value  text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS record_edits_record_idx ON record_edits (record_id, created_at DESC);
CREATE INDEX IF NOT EXISTS record_edits_staff_idx  ON record_edits (staff_id, created_at DESC);
