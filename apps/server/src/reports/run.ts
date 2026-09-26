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
import { getTemplate } from "../db/templates.js";
import type { LineOutgoingMessage } from "../line/types.js";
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

  /**
   * ตอบรับก่อนเริ่มทำ ไม่ใช่หลังทำเสร็จ
   *
   * หน้า LIFF ปิดตัวเองทันทีที่สั่ง ครูจึงกลับมาอยู่ที่หน้าแชทโดยยังไม่เห็นอะไร
   * ถ้าเงียบไปเป็นนาทีระหว่างรวบรวมรูป ครูจะเปิดเมนูกดสั่งซ้ำ แล้วได้รายงาน
   * ชุดเดียวกันสองฉบับ พร้อมงานโหลดรูปจาก Drive ซ้ำอีกรอบเต็ม ๆ
   */
  await tellTeacher(request.requestedByStaffId, [
    { type: "text", text: await getTemplate("report_queued") },
  ]);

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

    await tellTeacher(request.requestedByStaffId, [
      await readyCard({
        url: `${config.publicBaseUrl}/report/${stored.token}`,
        scopeLabel: label,
        sections: request.sections.map((section) => SECTION_LABEL[section]).join(" · "),
        count: records.length,
        fiscalYear: request.fiscalYear,
        half: request.half,
      }),
    ]);
  } catch (error) {
    console.error("[report] สร้างรายงานไม่สำเร็จ:", error);
    await tellTeacher(request.requestedByStaffId, [
      { type: "text", text: await getTemplate("report_failed", { "ขอบเขต": label }) },
    ]);
  }
}

const HALF_SHORT: Record<ReportHalf, string> = {
  all: "ทั้งปี",
  h1: "ครึ่งปีแรก",
  h2: "ครึ่งปีหลัง",
};

/**
 * การ์ดแจ้งว่ารายงานเสร็จ — **โครงอยู่ในโค้ด ถ้อยคำอยู่ในเทมเพลต**
 *
 * ครูเห็นการ์ดนี้ในรายการแชทด้วย altText จึงต้องบอกได้ว่าคืออะไรโดยไม่ต้องเปิด
 */
async function readyCard(args: {
  url: string;
  scopeLabel: string;
  sections: string;
  count: number;
  fiscalYear: number;
  half: ReportHalf;
}): Promise<LineOutgoingMessage> {
  const [header, note, button] = await Promise.all([
    getTemplate("report_ready_header"),
    getTemplate("report_ready_note"),
    getTemplate("report_ready_button"),
  ]);

  const line = (text: string, size: string, color: string, bold = false) => ({
    type: "text" as const,
    text,
    size,
    color,
    wrap: true,
    ...(bold ? { weight: "bold" as const } : {}),
  });

  return {
    type: "flex",
    altText: header + " — " + args.scopeLabel,
    contents: {
      type: "bubble",
      header: {
        type: "box",
        layout: "vertical",
        paddingAll: "16px",
        backgroundColor: "#C9600F",
        contents: [line(header, "lg", "#FFFFFF", true)],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "16px",
        contents: [
          line(args.scopeLabel, "md", "#33261B", true),
          line(
            "ปีงบประมาณ " + args.fiscalYear + " · " + HALF_SHORT[args.half],
            "sm",
            "#7B6A57",
          ),
          line(args.sections + " · " + args.count + " รายการ", "sm", "#7B6A57"),
          {
            type: "button",
            style: "primary",
            color: "#C9600F",
            height: "sm",
            margin: "md",
            action: { type: "uri", label: button, uri: args.url },
          },
          line(note, "xs", "#A2917D"),
        ],
      },
    },
  };
}

/**
 * ส่งข้อความเข้าแชทของครูคนที่สั่ง — ใช้ push ไม่ใช่ reply
 *
 * reply token ผูกกับข้อความที่ครูเพิ่งส่งและหมดอายุใน ๓๐ วินาที ส่วนงานนี้
 * เริ่มจากหน้าเว็บ ไม่มี token ตั้งแต่แรก และอาจใช้เวลาเป็นนาที
 */
async function tellTeacher(
  staffId: number,
  messages: LineOutgoingMessage[],
): Promise<void> {
  const client = getLineClient();
  if (!client) return;
  const lineUserId = await lineUserIdOfStaff(staffId);
  if (!lineUserId) return; // ยังไม่ได้ผูกบัญชี — ไม่มีทางส่งถึง ไม่ใช่ความผิดพลาด
  await client.push(lineUserId, messages).catch((error: unknown) => {
    console.error("[report] ส่งข้อความรายงานเข้าแชทไม่สำเร็จ:", error);
  });
}

