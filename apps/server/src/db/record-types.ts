/**
 * หมวดของผลงาน — แหล่งความจริงแหล่งเดียวของทั้งระบบ
 *
 * เดิมหมวดถูกเขียนตายตัวเป็น `recordType === "development" ? A : B` กระจายอยู่ ๑๗ ที่
 * (หน้า dashboard, หน้าครู, tool ของน้องมุดสัง, ชื่อโฟลเดอร์บน Drive, zod schema)
 * ซึ่งใช้ได้ตราบใดที่มีสองหมวด แต่พอเพิ่มหมวดที่สามเข้ามา ทุกที่ที่ลืมแก้จะแสดงหมวดใหม่
 * ว่าเป็น "รางวัล" เงียบ ๆ โดยไม่มีอะไรฟ้อง
 *
 * ชนิดกิจกรรม (record_kinds) ยังอยู่ในฐานข้อมูลเหมือนเดิม เจ้าของระบบเพิ่ม/ยุบ/เปลี่ยนชื่อ
 * ได้จากหน้า dashboard — ที่อยู่ในไฟล์นี้คือ "หมวดใหญ่" ซึ่งผูกกับตารางรายงานที่ต้องส่งเขต
 * จึงไม่ควรเพิ่มลบได้จากหน้าเว็บ
 */

/** id ของหมวด — ตรงกับคอลัมน์ record_kinds.record_type */
export const RECORD_TYPE_IDS = ["development", "honor", "other"] as const;

export type RecordType = (typeof RECORD_TYPE_IDS)[number];

export interface RecordTypeInfo {
  id: RecordType;
  /** ชื่อเต็ม ใช้ในตัวเลือกและหัวตาราง */
  label: string;
  /** ชื่อสั้น ใช้ในป้ายและ chip ที่พื้นที่จำกัด */
  short: string;
  /** คำใบ้สำหรับน้องมุดสัง — บอกว่าใบแบบไหนเข้าหมวดนี้ */
  hint: string;
  /** ชื่อโฟลเดอร์บน Drive — ห้ามเปลี่ยนของเดิม ไฟล์ที่อัปไปแล้วอยู่ในโฟลเดอร์ชื่อนั้น */
  folder: string;
  /** นับชั่วโมงรวมในหน้าสรุปไหม — มีแค่สายพัฒนาตนเองที่ชั่วโมงมีความหมาย */
  countsHours: boolean;
}

export const RECORD_TYPES: readonly RecordTypeInfo[] = [
  {
    id: "development",
    label: "การพัฒนาตนเองและวิชาชีพ",
    short: "พัฒนาตนเอง/วิชาชีพ",
    hint: "อบรม ทดสอบ ประชุม สัมมนา เป็นวิทยากร คณะทำงาน กรรมการ",
    folder: "การพัฒนาตนเองและวิชาชีพ",
    countsHours: true,
  },
  {
    id: "honor",
    label: "รางวัล และการได้รับการยกย่องเชิดชูเกียรติ",
    short: "รางวัล",
    hint: "ได้รางวัล ได้รับการยกย่อง เชิดชูเกียรติ เป็นผู้ฝึกซ้อมนักเรียนที่ได้รางวัล",
    // ชื่อโฟลเดอร์ต่างจาก label โดยตั้งใจ — ห้ามเปลี่ยนตาม ไฟล์เก่าอยู่ในชื่อนี้
    folder: "รางวัลและเชิดชูเกียรติ",
    countsHours: false,
  },
  {
    id: "other",
    label: "อื่นๆ (ไปราชการ/ควบคุมนักเรียน)",
    short: "อื่นๆ",
    hint: "ไปราชการตามคำสั่ง ควบคุมนักเรียนไปร่วมกิจกรรม โดยไม่ได้รางวัลและไม่ใช่การอบรม",
    folder: "อื่นๆ",
    countsHours: false,
  },
] as const;

const BY_ID = new Map(RECORD_TYPES.map((type) => [type.id, type]));

export function isRecordType(value: string): value is RecordType {
  return BY_ID.has(value as RecordType);
}

/** ข้อมูลของหมวด — ไม่รู้จักก็คืนหมวดแรก ดีกว่าพังทั้งหน้าเพราะข้อมูลเก่าค้างอยู่ */
export function recordTypeInfo(id: string): RecordTypeInfo {
  return BY_ID.get(id as RecordType) ?? RECORD_TYPES[0]!;
}

export function recordTypeLabel(id: string): string {
  return recordTypeInfo(id).label;
}

export function recordTypeShort(id: string): string {
  return recordTypeInfo(id).short;
}
