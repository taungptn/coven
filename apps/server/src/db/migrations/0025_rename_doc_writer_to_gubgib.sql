-- เปลี่ยน id ของกุ้บกิ้บจาก doc-writer เป็น gubgib
--
-- "doc-writer" เป็นชื่อหน้าที่ ไม่ใช่ชื่อตัว — ต่างจากอีกสองตัว (fodfod · moodsan)
-- ที่ใช้ชื่อจริงถอดเป็นอักษรละติน ความไม่เข้าคู่นี้โผล่ทุกที่ที่ id ปรากฏ:
-- ชื่อ env ของโทเคน (DISCORD_TOKEN_DOC_WRITER) ชื่อไฟล์รูป และชื่อห้องใน Discord
--
-- ใช้อักษรละตินตามกฎของรีโป (ชื่อในโค้ดเป็นอังกฤษ ข้อความที่คนอ่านเป็นไทย)
-- ส่วนชื่อที่คนเห็นคือ "กุ้บกิ้บ" ซึ่งอยู่ในไฟล์นิยามอยู่แล้ว ไม่เกี่ยวกับ id
--
-- ⚠ ต้องเปลี่ยนชื่อ DISCORD_TOKEN_DOC_WRITER เป็น DISCORD_TOKEN_GUBGIB ใน .env
--   บน VPS ด้วย ไม่งั้นกุ้บกิ้บจะกลับไปพูดด้วยบอทหลัก

-- แถวที่ชนกันต้องออกไปก่อน — สองตารางนี้มี agent_id เป็นคีย์
DELETE FROM agent_overrides WHERE agent_id = 'gubgib';

UPDATE tasks           SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE board_notes     SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE project_notes   SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE agent_notes     SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE agent_routes    SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE model_usage     SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE agent_overrides SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
UPDATE agent_versions  SET agent_id = 'gubgib' WHERE agent_id = 'doc-writer';
