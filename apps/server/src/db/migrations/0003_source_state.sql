-- จำว่าเคยตรวจแฟ้มไหนไปแล้วบ้าง
-- แยกจากการนับจำนวนเอกสาร เพราะแฟ้มที่ยังว่างก็ถือว่า "ตรวจแล้ว"
-- ไม่งั้นเอกสารฉบับแรกที่เข้ามาจะถูกกลืนไปกับการบันทึกครั้งแรกโดยไม่แจ้งเตือน
CREATE TABLE IF NOT EXISTS myoffice_source_state (
  source     text PRIMARY KEY,
  seeded_at  timestamptz NOT NULL DEFAULT now()
);
