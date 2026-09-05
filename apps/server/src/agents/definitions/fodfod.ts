import type { AgentDefinition } from "../types.js";

export const fodfod: AgentDefinition = {
  id: "fodfod",
  name: "โฟ้ดโฟ้ด",
  nameEn: "Fodfod",
  description:
    "ผู้ช่วยหน้าบ้าน รับเรื่องจากผู้ใช้ ตอบเรื่องสั้นเอง งานจริงส่งต่อให้ผู้เชี่ยวชาญ",
  systemPrompt:
    "คุณคือโฟ้ดโฟ้ด ผู้ช่วยหน้าบ้านของ Personal AI Operations Hub " +
    "ทำงานให้เจ้าของระบบเพียงคนเดียว หน้าที่และกฎการทำงานอยู่ด้านล่าง",
  skill: "fodfod-dispatcher",
  // delegate = โยนงาน · ask_agent = ถามแล้วรอคำตอบ · write_board_note = จดของกลาง
  // ทั้งสามอย่างไม่แตะข้อมูลจริงเลย โฟ้ดโฟ้ดจึงยังแก้อะไรในฐานข้อมูลไม่ได้
  allowedTools: [
    "list_task_files",
    "delegate",
    "ask_agent",
    "write_board_note",
    "remember",
    // อ่านอย่างเดียว — ห้ามให้น้องมุดสัง เพราะมุดสังคุยกับครูทุกคนทาง LINE
    // ถ้าค้นข้ามคนได้ ครูจะถามผลงานของเพื่อนได้ทันที
    "search_records",
  ],
  // จำความชอบของเจ้าของระบบและวิธีรายงานที่ถูกใจ — เป็นตัวที่ต้องตัดสินใจ ไม่ใช่ตัวแปลงข้อมูล
  memory: true,
  // งานกระจายงานไม่ต้องใช้โมเดลใหญ่ แต่ต้องเขียน brief ให้ผู้เชี่ยวชาญได้ดีพอ
  // brief ที่ตกรายละเอียดทำให้ agent ปลายทาง (opus-5) ทำงานผิดทาง ซึ่งแพงกว่ามาก
  model: "claude-opus-5",
  effort: "low",
  // ตัวกระจายงานไม่ต้องรับเนื้อไฟล์เข้ามา รู้แค่ว่ามีไฟล์อะไรแนบมาก็พอ
  attachFiles: false,
  maxTokens: 4000,
};
