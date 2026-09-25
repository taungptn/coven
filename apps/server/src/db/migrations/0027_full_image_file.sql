-- id ของสำเนา "ภาพเต็ม" บน Drive
--
-- ระบบเก็บภาพเต็มไว้คู่กับใบที่ตัดกรอบแล้ว (ดู uploadRecordImage) แต่ไม่เคยจด id
-- ไว้ที่ไหน ตอนลบรายการจึงลบได้แค่ใบที่ตัดแล้ว สำเนาภาพเต็มค้างบน Drive ตลอดไป
-- และเจ้าของระบบลบเองไม่ได้เพราะไฟล์เป็นของ service account
ALTER TABLE teacher_records ADD COLUMN IF NOT EXISTS full_drive_file_id text;
