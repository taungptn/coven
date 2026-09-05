-- ลำดับผู้รักษาการแทนผู้อำนวยการ
--
-- ข้อมูลนี้เคยอยู่ในไฟล์ skills/thai-official-document/context/school_context.md
-- ซึ่งแก้ได้จากโค้ดเท่านั้น — ชื่อผู้บริหารจึงมีสองชุด (ไฟล์กับทะเบียนบุคลากร)
-- และวันที่เปลี่ยนตัวจะเหลือชุดหนึ่งค้างเป็นของเก่าโดยไม่มีอะไรฟ้อง
-- ย้ายมาไว้ที่ทะเบียนซึ่งเป็นแหล่งความจริงอยู่แล้ว และแก้จากหน้าเว็บได้
ALTER TABLE staff ADD COLUMN IF NOT EXISTS acting_order integer;

-- ลำดับซ้ำกันไม่ได้ — "คนที่ ๒" ต้องมีคนเดียว ไม่งั้นเอเจ้นท์เลือกเองตามใจ
CREATE UNIQUE INDEX IF NOT EXISTS staff_acting_order_unique
  ON staff (acting_order) WHERE acting_order IS NOT NULL;

-- ย้ายลำดับเดิมจากไฟล์เข้ามา — จับด้วยชื่อเพราะ id ต่างกันได้ในแต่ละเครื่อง
-- ฐานที่ยังไม่มีคนเหล่านี้ (เครื่องใหม่ · CI) คำสั่งพวกนี้ไม่ทำอะไรเลย ซึ่งถูกแล้ว
UPDATE staff SET acting_order = 1 WHERE first_name = 'สรัช'      AND last_name = 'พูลสมบัติ';
UPDATE staff SET acting_order = 2 WHERE first_name = 'นารีรัตน์'  AND last_name = 'อ่อนศรีทอง';
UPDATE staff SET acting_order = 3 WHERE first_name = 'ชุติมา'     AND last_name = 'ทองชนะ';
UPDATE staff SET acting_order = 4 WHERE first_name = 'ลัดดาวรรณ'  AND last_name = 'ขวัญพัทลุง';
