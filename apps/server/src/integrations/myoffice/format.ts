import type { MonitoredDocumentRow } from "../../db/schema.js";

const SOURCE_LABELS: Record<string, string> = {
  tkk2: "หนังสือราชการ",
  tkk3: "หนังสือเวียน",
};

/**
 * สรุปรายการหนังสือเป็นข้อความ ใช้เก็บเป็น context ของ thread
 * ให้โฟ้ดโฟ้ดรู้ว่ากำลังพูดถึงหนังสือฉบับไหนเมื่อผู้ใช้ถามต่อ
 */
export function buildDocumentSummary(
  docs: MonitoredDocumentRow[],
): string {
  const lines = docs.map((doc, index) => {
    const kind = SOURCE_LABELS[doc.source] ?? doc.source;
    const parts = [`${index + 1}. [${kind}] ${doc.title}`];
    if (doc.regNumber) parts.push(`   เลขทะเบียน: ${doc.regNumber}`);
    if (doc.receiptNo) parts.push(`   เลขรับ: ${doc.receiptNo}`);
    if (doc.sender) parts.push(`   ผู้ส่ง: ${doc.sender}`);
    if (doc.sentAtText) parts.push(`   วันที่: ${doc.sentAtText}`);
    parts.push(`   ลิงก์: ${doc.detailUrl}`);
    return parts.join("\n");
  });

  return [
    `พบหนังสือใหม่ใน MyOffice ${docs.length} ฉบับ`,
    "",
    ...lines,
    "",
    "หมายเหตุ: ระบบเห็นเฉพาะรายการข้างต้น ยังไม่ได้เปิดอ่านไฟล์จริง",
  ].join("\n");
}
