import type { TaskRow } from "../db/schema.js";

/** context ที่ tool ทุกตัวมองเห็น — ผูกกับ task เดียวเท่านั้น */
export interface ToolContext {
  /** task ที่กำลังทำอยู่ — tool ใช้ดูช่องทางต้นทางเพื่อส่งงานต่อได้ */
  task: TaskRow;
  /** เรียกเมื่อ tool ถูกใช้ เพื่อบันทึกลง task_events */
  onToolCall: (toolName: string, summary: string) => void;
}

/** ชื่อ tool ทั้งหมดที่ระบบรู้จัก — agent อ้างชื่อจากลิสต์นี้เท่านั้น */
export const TOOL_NAMES = [
  "list_task_files",
  "read_task_file",
  "save_output",
  "save_docx",
  "delegate",
  "ask_agent",
  "write_board_note",
  "remember",
  "search_records",
  "find_staff",
  "save_certificate_draft",
  "log_work",
  "search_portfolio",
  "forget_work",
  "ask_portfolio_files",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolInfo {
  label: string;
  /**
   * เขียนข้อมูลที่อยู่ต่อหลังงานจบไหม
   *
   * ใช้ติดป้ายเตือนในหน้าจัดการ — ติ๊กสิทธิ์ผิดตัวหนึ่งช่องเท่ากับให้เอเจ้นท์
   * แก้ของจริงได้ ซึ่งต่างจากการให้มันอ่านหรือจดของชั่วคราวคนละเรื่อง
   */
  writes: boolean;
}

/** คำอธิบายสำหรับหน้าจัดการเอเจ้นท์ — ที่เดียวที่บอกว่า tool ไหนทำอะไร */
export const TOOL_INFO: Record<ToolName, ToolInfo> = {
  list_task_files: { label: "ดูรายชื่อไฟล์แนบของงาน", writes: false },
  read_task_file: { label: "อ่านเนื้อไฟล์แนบ", writes: false },
  save_output: { label: "บันทึกไฟล์ผลงานของงานนั้น", writes: true },
  save_docx: {
    label: "ออกไฟล์ Word ของหนังสือราชการ (จัดรูปแบบตามระเบียบให้แล้ว)",
    writes: true,
  },
  delegate: { label: "ส่งงานต่อให้ผู้เชี่ยวชาญ (ไม่รอผล)", writes: false },
  ask_agent: { label: "ถามผู้เชี่ยวชาญแล้วรอคำตอบ (เสียค่าโมเดลเพิ่มทันที)", writes: false },
  write_board_note: { label: "จดลงกระดานงาน (หายพร้อมงาน)", writes: false },
  remember: { label: "ขอจดความจำถาวร (ต้องอนุมัติก่อนใช้จริง)", writes: true },
  search_records: { label: "ค้นฐานข้อมูลผลงาน (อ่านอย่างเดียว)", writes: false },
  find_staff: { label: "ค้นทะเบียนบุคลากร — ตัวคน ไม่ใช่ผลงาน (อ่านอย่างเดียว)", writes: false },
  save_certificate_draft: {
    label: "บันทึกร่างเกียรติบัตรของครู",
    writes: true,
  },
  // สามตัวนี้คือข้อมูลส่วนตัวของเจ้าของระบบ — ห้ามติ๊กให้เอเจ้นท์ที่คุยกับครู (น้องมุดสัง)
  log_work: { label: "จดพอร์ตงานของเจ้าของระบบ (ส่วนตัว — ห้ามให้ตัวที่คุยกับครู)", writes: true },
  search_portfolio: { label: "ค้นพอร์ตงานของเจ้าของระบบ (ส่วนตัว — ห้ามให้ตัวที่คุยกับครู)", writes: false },
  forget_work: { label: "ซ่อนรายการในพอร์ตงาน (คืนได้)", writes: true },
  ask_portfolio_files: {
    label: "เปิดไฟล์ในพอร์ตงานมาตอบคำถาม (ส่วนตัว — ห้ามให้ตัวที่คุยกับครู · มีค่าอ่านไฟล์)",
    writes: false,
  },
};
