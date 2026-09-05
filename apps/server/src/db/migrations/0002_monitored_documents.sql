-- หนังสือที่ระบบเฝ้าดูจาก MyOffice เพื่อไม่ให้แจ้งซ้ำ
CREATE TABLE IF NOT EXISTS monitored_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- แฟ้มต้นทาง: tkk2 = หนังสือราชการ, tkk3 = หนังสือเวียน
  source        text NOT NULL,
  -- id จากลิงก์ popup ของ MyOffice — คงที่ ต่างจากเลขลำดับที่เลื่อนได้
  external_id   text NOT NULL,
  title         text NOT NULL,
  sender        text,
  reg_number    text,
  receipt_no    text,
  sent_at_text  text,
  detail_url    text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  notified_at   timestamptz,
  CONSTRAINT monitored_documents_unique UNIQUE (source, external_id)
);

CREATE INDEX IF NOT EXISTS monitored_documents_notified_idx
  ON monitored_documents (notified_at);
