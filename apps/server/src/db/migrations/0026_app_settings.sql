-- ค่าที่ระบบค้นเจอเองแล้วไม่เปลี่ยนอีก — เก็บไว้เพื่อไม่ต้องไปถามปลายทางซ้ำ
--
-- ตัวแรกที่ใช้คือ id ของโฟลเดอร์คลังภาพบน Drive ซึ่งตายตัวตั้งแต่วันที่สร้าง
-- แต่เดิมต้องค้นจากชื่อทุกครั้งที่ระบบบูตใหม่ (~6 วินาที) ครูที่กดปุ่มในช่วงนั้น
-- จึงรอทั้งชุด นานพอที่ replyToken ของ LINE จะหมดอายุได้
CREATE TABLE IF NOT EXISTS app_settings (
  key         text PRIMARY KEY,
  value       text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
