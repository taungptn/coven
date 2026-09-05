import { findLinkedStaff } from "../../db/staff.js";
import type { TaskRow } from "../../db/schema.js";

const LINE_PREFIX = "line:";

export interface SubmitterContext {
  staffId: number;
  fullName: string;
  sourceRef: string;
}

/**
 * หาว่าใครเป็นคนส่งเรื่องเข้ามา — จาก task.sourceRef เท่านั้น
 *
 * ToolContext เปิดให้เห็นแค่แถว task ไม่มีทางที่โมเดลจะยัด staffId เข้ามาเองได้
 * นี่คือจุดที่บังคับเรื่องสิทธิ์ทั้งหมด — **ห้ามมี staffId ใน inputSchema ของ tool ใดทั้งสิ้น**
 *
 * หมายเหตุ: คนส่ง ≠ เจ้าของผลงานเสมอไป ครูส่งเกียรติบัตรแทนเพื่อนได้
 * เจ้าของผลงานมาจากชื่อบนใบ ส่วนฟังก์ชันนี้บอกแค่ว่าใครเป็นคนกรอกเข้ามา
 */
export async function requireSubmitter(
  task: TaskRow,
): Promise<SubmitterContext> {
  if (!task.sourceRef?.startsWith(LINE_PREFIX)) {
    throw new Error(
      "tool นี้ใช้ได้เฉพาะงานที่มาจาก LINE เท่านั้น (ไม่พบบัญชีผู้ส่ง)",
    );
  }

  const linked = await findLinkedStaff(task.sourceRef.slice(LINE_PREFIX.length));
  if (!linked) {
    throw new Error("บัญชี LINE นี้ยังไม่ได้ผูกกับทะเบียนบุคลากร");
  }

  return {
    staffId: linked.staffId,
    fullName: linked.fullName,
    sourceRef: task.sourceRef,
  };
}
