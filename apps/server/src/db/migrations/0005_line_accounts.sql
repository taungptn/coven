-- ผูกบัญชี LINE ของครูเข้ากับแถวใน staff
--
-- LINE user id ผูกกับ OA ตัวนี้เท่านั้น ถ้าเปลี่ยน OA ในอนาคต id ของทุกคนจะเปลี่ยนตาม
-- จึงไม่ใช่รหัสประจำตัวถาวรของคน — ใช้เป็นแค่ทางเข้าเท่านั้น ตัวจริงคือ staff_id

CREATE TABLE IF NOT EXISTS staff_line_accounts (
  line_user_id  text PRIMARY KEY,
  staff_id      integer NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  -- ชื่อที่ครูตั้งไว้ใน LINE ตอนผูก เก็บไว้สืบย้อนเวลาผูกผิดคน
  display_name  text,
  -- ชื่อที่ครูพิมพ์เข้ามาเอง เก็บดิบ ๆ ไว้ตรวจว่าตัวจับคู่ทำงานถูกไหม
  claimed_name  text,
  linked_at     timestamptz NOT NULL DEFAULT now(),
  is_active     boolean NOT NULL DEFAULT true,
  -- ครูหนึ่งคนมีบัญชี LINE ได้บัญชีเดียว ย้ายเครื่องต้องให้ผู้ดูแลปลดให้ก่อน
  -- ตั้งใจให้ยุ่งยาก เพราะการผูกทับเงียบ ๆ คือสิ่งที่คนสวมรอยจะทำ
  CONSTRAINT staff_line_accounts_staff_unique UNIQUE (staff_id)
);

CREATE INDEX IF NOT EXISTS staff_line_accounts_staff_idx
  ON staff_line_accounts (staff_id);

-- ขั้นที่ครูพิมพ์ชื่อมาแล้ว ระบบจับคู่ได้ กำลังรอครูพิมพ์ "ใช่" ยืนยัน
--
-- แยกจาก staff_line_accounts เพราะยังไม่ใช่การผูกจริง และต้องหมดอายุได้
-- เก็บสถานะไว้ในฐานข้อมูลแทนที่จะจำไว้ใน memory เพื่อให้รีสตาร์ตแล้วครูไม่ต้องเริ่มใหม่
CREATE TABLE IF NOT EXISTS staff_line_pending_links (
  line_user_id  text PRIMARY KEY,
  staff_id      integer NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  claimed_name  text NOT NULL,
  display_name  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
