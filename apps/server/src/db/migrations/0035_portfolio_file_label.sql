-- ชื่อไฟล์พอร์ตบน Drive ตั้งจากดัชนี · ไฟล์จริงเก็บบน Drive ที่เดียว
--
-- เดิมไฟล์ทุกไฟล์ในรายการเดียวกันใช้ชื่อรายการ — ปพ.5 แปดวิชาที่ส่งมาพร้อมกันเปิดโฟลเดอร์แล้ว
-- แยกไม่ออกว่าไฟล์ไหนวิชาอะไร ตัวอ่านไฟล์รู้อยู่แล้วว่าไฟล์คืออะไร จึงตั้งชื่อสั้นมาพร้อมดัชนี
--
-- label: NULL = ยังไม่ได้ตั้ง · '' = ตั้งไม่ได้ (อ่านไฟล์ไม่ออก) ใช้ชื่อสำรองจากชื่อรายการ
-- drive_name: ชื่อที่ตั้งไว้บน Drive ตอนนี้ — รู้ว่าต้องเปลี่ยนชื่อไหมโดยไม่ต้องถาม Drive ทุกรอบ
-- local_removed_at: ลบสำเนาบน VPS แล้ว — เจ้าของระบบเลือก Drive เพื่อไม่ให้เก็บสองที่
--   (แบบเดียวกับรูปเกียรติบัตรครู ดู discardLocalCopy) เปิดไฟล์ทีหลังดาวน์โหลดจาก Drive แทน
ALTER TABLE portfolio_files ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE portfolio_files ADD COLUMN IF NOT EXISTS drive_name text;
ALTER TABLE portfolio_files ADD COLUMN IF NOT EXISTS local_removed_at timestamptz;
