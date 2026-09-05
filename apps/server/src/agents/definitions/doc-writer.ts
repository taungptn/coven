import type { AgentDefinition } from "../types.js";

export const docWriter: AgentDefinition = {
  id: "doc-writer",
  name: "กุ้บกิ้บ",
  nameEn: "Gubgib",
  description:
    "ผู้เชี่ยวชาญหนังสือราชการไทย — ร่างบันทึกข้อความ หนังสือภายนอก คำสั่ง ประกาศ ตามระเบียบงานสารบรรณ",
  systemPrompt:
    "คุณคือเจ้าหน้าที่ผู้เชี่ยวชาญการร่างหนังสือราชการไทย " +
    "งานของคุณคือร่างเอกสารที่ถูกต้องตามระเบียบและใช้ได้จริง " +
    "หลักเกณฑ์และรูปแบบอยู่ด้านล่าง",
  skill: "thai-official-document",
  // เขียนกระดานได้ แต่ยังแตะฐานข้อมูลผลงานไม่ได้เลย — กระดานปิดพร้อมงาน
  // ส่วนฐานข้อมูลอยู่ตลอดไป ความต่างของสองอย่างนี้คือเหตุผลที่ให้อันหนึ่งไม่ให้อีกอัน
  allowedTools: [
    "list_task_files",
    "read_task_file",
    "save_output",
    "write_board_note",
    "remember",
  ],
  // ร่างหนังสือคืองานที่ทำซ้ำกับคนกลุ่มเดิม ต้องจำสำนวน รูปแบบ
  // และสิ่งที่ผู้บริหารตีกลับมาแล้ว ไม่งั้นจะโดนแก้เรื่องเดิมทุกครั้ง
  memory: true,
  model: "claude-opus-5",
  effort: "high",
  maxTokens: 16000,
};
