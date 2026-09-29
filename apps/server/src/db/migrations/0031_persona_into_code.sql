-- ย้ายบุคลิกของโฟ้ดโฟ้ดกับกุ้บกิ้บเข้าไฟล์นิยามในโค้ด — ถอดเฉพาะ systemPrompt ที่แก้ทับไว้ออก
--
-- บุคลิกใหม่เขียนไว้ใน agents/definitions/*.ts แต่ systemPrompt ที่แก้จากหน้าเว็บเมื่อ
-- ๖ ก.ย. ๖๙ ทับอยู่ทั้งสองตัว ถ้าไม่ถอด โค้ดใหม่จะไม่มีผลเลยโดยไม่มีอะไรฟ้อง
--
-- ของที่เจ้าของระบบแก้ไว้ไม่หาย: "เลขาหน้าบ้าน" กับข้อ "ยังไม่เรียกเครื่องมือสร้างเอกสาร
-- จนกว่าจะรวบรวมข้อมูลได้ครบ" ถูกรวมเข้าไปในค่าใหม่ในโค้ดแล้ว และฉบับเดิมยังอยู่ใน
-- agent_versions ย้อนกลับได้คลิกเดียวที่ /admin/agents
--
-- ไม่ใช้ "คืนค่าเดิม" ทั้งตัว เพราะจะลบ effort = high ที่ตั้งให้โฟ้ดโฟ้ดไว้ด้วย
INSERT INTO agent_versions (agent_id, fields, note)
SELECT agent_id, fields - 'systemPrompt', 'ย้ายบุคลิกเข้าไฟล์นิยามในโค้ด (migration 0031)'
FROM agent_overrides
WHERE agent_id IN ('fodfod', 'gubgib') AND fields ? 'systemPrompt';

UPDATE agent_overrides
SET fields = fields - 'systemPrompt', updated_at = now()
WHERE agent_id IN ('fodfod', 'gubgib') AND fields ? 'systemPrompt';

-- แถวที่ไม่เหลืออะไรแก้ทับแล้ว = ใช้ค่าจากโค้ดทั้งตัว (แบบเดียวกับที่ saveAgentOverride ทำ)
DELETE FROM agent_overrides WHERE fields = '{}'::jsonb;

-- สกิลของโฟ้ดโฟ้ดที่แก้จากหน้าเว็บ (๖ ก.ย. ๖๙ 02:30) — **ย้ายออกไปเก็บ ไม่ลบ**
--
-- ฉบับนั้นยังสั่งให้ส่งงานให้ `doc-writer` ซึ่งถูกเปลี่ยนชื่อเป็น gubgib ไปแล้ว
-- (migration 0025 ลืมตารางนี้) โฟ้ดโฟ้ดจึงถูกสอนให้ส่งงานให้ตัวที่ไม่มีอยู่จริง
-- และมันทับไฟล์สกิลในโค้ดทั้งไฟล์ กฎเรื่องทีมที่เห็นกันจะไม่มีผลถ้าไม่ย้ายออก
--
-- ข้อที่มีแต่ในฉบับนั้น (ภาษาไทยเสมอ · ไม่ต้องขอบคุณซ้ำ · markdown เท่าที่จำเป็น ·
-- ชื่อคนในคำสั่งไปราชการคือครูที่เดินทาง) ถูกรวมเข้าไฟล์ในโค้ดแล้ว
--
-- ตารางนี้ไม่มีประวัติเวอร์ชัน จึงเปลี่ยนชื่อแถวแทนการลบ — ระบบอ่านสกิลด้วยชื่อตรงตัว
-- แถวนี้จึงไม่ถูกใช้ แต่ยังคัดลอกกลับมาได้ถ้าต้องการ
UPDATE skill_overrides
SET name = 'fodfod-dispatcher@2026-09-06'
WHERE name = 'fodfod-dispatcher'
  AND NOT EXISTS (SELECT 1 FROM skill_overrides WHERE name = 'fodfod-dispatcher@2026-09-06');
