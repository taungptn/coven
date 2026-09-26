import { config } from "../config.js";
import { staffDisplayName } from "../db/records.js";
import {
  listSubjectGroups,
  reportRecords,
  SECTION_LABEL,
  type ReportHalf,
  type ReportScope,
  type ReportSection,
} from "../db/reports.js";
import { lineUserIdOfStaff } from "../db/staff.js";
import { getLineClient } from "../line/client.js";
import { buildReportDocx } from "./docx.js";
import { storeReport } from "./store.js";

/**
 * งานสร้างรายงานตั้งแต่ต้นจนส่งลิงก์กลับเข้าแชท
 *
 * **ทำเป็นงานเบื้องหลังเสมอ ไม่ตอบกลับคำขอทันที** — รายงานทั้งโรงเรียนต้อง
 * โหลดรูปจาก Drive ทีละใบเป็นร้อยใบ ซึ่งกินเวลาเป็นนาที นานเกินกว่าที่คำขอ HTTP
 * หรือ reply token ของ LINE จะรออยู่ได้ ครูกดแล้วปิดหน้าไปทำอย่างอื่นได้เลย
 * แล้วลิงก์จะตามไปหาในแชทเอง
 */

export interface ReportRequest {
  fiscalYear: number;
  half: ReportHalf;
  scope: ReportScope;
  sections: ReportSection[];
  /** ครูที่กดสั่ง — ใช้ส่งลิงก์กลับและจดว่าใครเป็นคนขอ */
  requestedByStaffId: number;
}

/** ชื่อที่ขึ้นใต้หัวรายงานและใช้ตั้งชื่อไฟล์ */
async function scopeLabel(scope: ReportScope): Promise<string> {
  if (scope.kind === "school") return "ทั้งโรงเรียน";
  if (scope.kind === "staff" && scope.id !== undefined) {
    return (await staffDisplayName(scope.id)) ?? "ครู";
  }
  if (scope.kind === "subjectGroup" && scope.id !== undefined) {
    const groups = await listSubjectGroups();
    return groups.find((group) => group.id === scope.id)?.name ?? "กลุ่มสาระ";
  }
  return "ทั้งโรงเรียน";
}

/** ชื่อไฟล์ที่ครูเห็นตอนดาวน์โหลด — อ่านออกโดยไม่ต้องเปิดดู */
function fileNameFor(label: string, fiscalYear: number, half: ReportHalf): string {
  const period = half === "h1" ? "ครึ่งแรก" : half === "h2" ? "ครึ่งหลัง" : "ทั้งปี";
  const clean = label.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
  return `รายงานผลงาน-${clean}-${fiscalYear}-${period}.docx`;
}

export async function runReport(request: ReportRequest): Promise<void> {
  const label = await scopeLabel(request.scope);
  try {
    const records = await reportRecords({
      fiscalYear: request.fiscalYear,
      half: request.half,
      scope: request.scope,
      sections: request.sections,
    });

    const data = await buildReportDocx({
      records,
      fiscalYear: request.fiscalYear,
      half: request.half,
      scopeLabel: label,
      // รายคนไม่ต้องขึ้นหัวข้อกลุ่มสาระ เพราะทั้งฉบับเป็นของคนเดียวอยู่แล้ว
      showSubjectGroups: request.scope.kind !== "staff",
    });

    const stored = await storeReport({
      filename: fileNameFor(label, request.fiscalYear, request.half),
      data,
      requestedByStaffId: request.requestedByStaffId,
    });

    const url = `${config.publicBaseUrl}/report/${stored.token}`;
    const sections = request.sections.map((s) => SECTION_LABEL[s]).join(" · ");
    await tellTeacher(
      request.requestedByStaffId,
      `รายงานของ ${label} พร้อมแล้วครับ\n`
        + `${sections} · ${records.length} รายการ\n\n`
        + `${url}\n\n`
        + "ลิงก์ใช้ได้ 24 ชั่วโมง เปิดจากคอมได้ครับ",
    );
  } catch (error) {
    console.error("[report] สร้างรายงานไม่สำเร็จ:", error);
    await tellTeacher(
      request.requestedByStaffId,
      `ขออภัยครับ สร้างรายงานของ ${label} ไม่สำเร็จ รบกวนลองใหม่อีกครั้ง`,
    );
  }
}

/**
 * ส่งข้อความเข้าแชทของครูคนที่สั่ง — ใช้ push ไม่ใช่ reply
 *
 * reply token ผูกกับข้อความที่ครูเพิ่งส่งและหมดอายุใน ๓๐ วินาที ส่วนงานนี้
 * เริ่มจากหน้าเว็บ ไม่มี token ตั้งแต่แรก และอาจใช้เวลาเป็นนาที
 */
async function tellTeacher(staffId: number, text: string): Promise<void> {
  const client = getLineClient();
  if (!client) return;
  const lineUserId = await lineUserIdOfStaff(staffId);
  if (!lineUserId) return; // ยังไม่ได้ผูกบัญชี — หน้าเว็บแสดงลิงก์ให้อยู่แล้ว
  await client.push(lineUserId, [{ type: "text", text }]).catch((error: unknown) => {
    console.error("[report] ส่งลิงก์รายงานเข้าแชทไม่สำเร็จ:", error);
  });
}
