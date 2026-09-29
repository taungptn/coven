-- ห้องแต่ละห้องใช้ทำอะไร — ห้องคุย (chat) หรือห้องแจ้งหนังสือใหม่จาก MyOffice (notices)
--
-- เดิมห้องแจ้งหนังสือมาจาก DISCORD_CHANNEL_WEB_MONITOR ใน .env อย่างเดียว เจ้าของระบบ
-- ลบห้องใน Discord ทิ้งแล้วต้องไปแก้ .env บน VPS ซึ่งมีกับดัก inode (ดู CLAUDE.md ข้อ 0)
-- ให้เลือกจากหน้า /admin/agents ได้เหมือนห้องอื่น ๆ จึงต้องรู้ว่าแถวไหนคือห้องแจ้งหนังสือ
--
-- ค่าเริ่มต้น chat = แถวเดิมทุกแถวทำงานเหมือนเดิมทุกอย่าง
ALTER TABLE agent_routes ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'chat';
