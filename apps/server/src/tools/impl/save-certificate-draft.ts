import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

import { RECORD_TYPE_IDS, RECORD_TYPES } from "../../db/record-types.js";
import { listTaskFiles } from "../../db/repo.js";
import {
  findRecordKind,
  listRecordKinds,
  saveDraft,
  staffDisplayName,
} from "../../db/records.js";
import { matchStaffByThaiName } from "../../db/staff.js";
import { getTemplate } from "../../db/templates.js";
import { setComposedReply } from "../../line/composed-replies.js";
import { reportLineActivity } from "../../discord/notify.js";
import { confirmDraftForTeacher } from "../../records/confirm.js";
import { checkCertificateDate } from "../../records/date-check.js";
import { isImageMime } from "../../storage/files.js";
import type { ToolContext } from "../types.js";
import { requireSubmitter } from "./_staff-context.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * รายชื่อชนิดกิจกรรมที่ใช้ได้จริง ณ ตอนนี้ — ประกอบเข้าในคำอธิบายของ tool
 *
 * เดิมชื่อชนิดถูกฝังไว้ใน skill (ไฟล์ markdown) แต่เจ้าของระบบเปลี่ยนชื่อและยุบรวม
 * ได้จากหน้า dashboard สองที่จึงหลุดจากกันได้ พอหลุดแล้วโมเดลส่งชื่อที่ไม่มีอยู่จริง
 * ทุกครั้ง บันทึกไม่ได้ทั้งระบบ วิธีเดียวที่กันได้ถาวรคืออ่านจากฐานข้อมูลตอนใช้งาน
 */
async function kindMenu(): Promise<string> {
  const rows = await listRecordKinds();
  /**
   * ไล่จาก RECORD_TYPES ไม่ใช่เขียนรายหมวดไว้ตายตัว — เพิ่มหมวดใหม่ในไฟล์เดียว
   * แล้วน้องมุดสังเห็นเองทันทีในรอบถัดไป ไม่ต้องมาแก้ tool ตาม
   */
  const groups = RECORD_TYPES.map((type) => {
    const names = rows
      .filter((row) => row.recordType === type.id)
      .map((row) => row.name)
      .join(" | ");
    return `\n• ${type.id} (${type.short} — ${type.hint}): ${names || "(ยังไม่มีชนิดในหมวดนี้)"}`;
  }).join("");

  return "\n\nชนิดกิจกรรมที่เลือกได้ตอนนี้ (ต้องพิมพ์ให้ตรงตัว):" + groups;
}

export async function makeSaveCertificateDraft(ctx: ToolContext) {
  const menu = await kindMenu();
  return betaZodTool({
    name: "save_certificate_draft",
    description:
      "บันทึกสิ่งที่อ่านได้จากเกียรติบัตรลงฐานข้อมูล " +
      "ระบบตรวจรายการซ้ำและความครบถ้วนให้เอง แล้วตอบครูให้เองด้วย " +
      "เรียกครั้งเดียวจบ ไม่ต้องรอคำยืนยันจากครู" +
      menu,
    inputSchema: z.object({
      code: z
        .string()
        .length(4)
        .optional()
        .describe("รหัสร่างเดิม ใส่เมื่อครูขอแก้ไข เว้นว่างถ้าเป็นใบใหม่"),
      nameOnCertificate: z
        .string()
        .optional()
        .describe(
          "ชื่อผู้รับตามที่พิมพ์บนใบ ใส่คำนำหน้าด้วย — ผลงานจะขึ้นชื่อคนนี้ ไม่ใช่คนที่ส่งเข้ามา " +
            "อ่านไม่ออกให้เว้นว่างแล้วถามครู ห้ามใส่ชื่อคนส่งแทน",
        ),
      recordType: z
        .enum(RECORD_TYPE_IDS)
        .describe(
          "หมวดของผลงาน — " +
            RECORD_TYPES.map((type) => `${type.id} = ${type.label}`).join(" | "),
        ),
      activityKind: z
        .string()
        .describe(
          "ชนิดกิจกรรม — ต้องเลือกจากรายการที่มีอยู่จริงในระบบเท่านั้น " +
            "รายการปัจจุบันแนบมาในคำสั่งของ tool นี้แล้ว ห้ามคิดชื่อชนิดขึ้นเอง",
        ),
      title: z
        .string()
        .optional()
        .describe("เรื่อง (ชื่อรายการ) ห้ามมีวันที่ จำนวนชั่วโมง หรือสถานที่ปนอยู่"),
      organizers: z
        .array(z.string())
        .optional()
        .describe(
          "หน่วยงานที่จัดหรือมอบ — **แยกเป็นรายชื่อ** ถ้าจัดร่วมกันหลายหน่วยงาน " +
            'เช่น "สพฐ. ร่วมกับ Canva Education" ให้ส่ง ["สพฐ.", "Canva Education"] ' +
            "ไม่ใช่ข้อความก้อนเดียว",
        ),
      organizerText: z
        .string()
        .optional()
        .describe("ข้อความหน่วยงานตามที่พิมพ์บนใบทั้งก้อน เก็บไว้ตรวจย้อน"),
      eventName: z
        .string()
        .optional()
        .describe(
          "ชื่องานใหญ่ที่รายการนี้อยู่ภายใต้ เช่น งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒ " +
            "ใส่เฉพาะเมื่อใบระบุชัด — งานที่จัดทุกปีให้ใส่ครั้งที่หรือปีไว้ในชื่อด้วย",
        ),
      venue: z.string().optional().describe('สถานที่ จัดออนไลน์ให้ใส่ "ออนไลน์"'),
      dateText: z
        .string()
        .optional()
        .describe("ข้อความวันที่ตามที่พิมพ์บนใบ เช่น ๑๙–๒๑ กรกฎาคม ๒๕๖๙"),
      startDate: z
        .string()
        .optional()
        .describe("วันที่จัดงาน เป็น ค.ศ. รูปแบบ YYYY-MM-DD (แปลงจาก พ.ศ. โดยลบ 543)"),
      endDate: z
        .string()
        .optional()
        .describe("ถึงวันที่ เป็น ค.ศ. รูปแบบ YYYY-MM-DD เฉพาะงานหลายวัน"),
      hours: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("จำนวนชั่วโมงตามที่ระบุบนใบ ไม่ระบุให้เว้นว่าง ห้ามเดาจากจำนวนวัน"),
      corners: z
        .array(z.tuple([z.number(), z.number()]))
        .length(4)
        .optional()
        .describe(
          "สี่มุมของ **ขอบกระดาษ** เกียรติบัตรในภาพ เป็นสัดส่วน 0–1 ของความกว้างและความสูง " +
            "เรียงตาม **ทิศที่คนอ่านตัวหนังสือ** คือ ซ้ายบน → ขวาบน → ขวาล่าง → ซ้ายล่าง " +
            "ของตัวหนังสือ ไม่ใช่ของภาพ — ใบที่วางตะแคงหรือกลับหัว มุมซ้ายบนของตัวหนังสือ " +
            "จะไม่ได้อยู่มุมซ้ายบนของภาพ ระบบใช้ลำดับนี้ตั้งใบให้ตรงเอง " +
            "จับขอบกระดาษ ไม่ใช่ขอบแฟ้ม ขอบโต๊ะ หรือกรอบลายทอง " +
            "ไม่แน่ใจให้เว้นว่าง — เก็บภาพเต็มยังใช้งานได้ ตัดผิดคือใบเสีย",
        ),
      isCertificate: z
        .boolean()
        .default(true)
        .describe(
          "false เมื่อภาพที่ส่งมาเป็นรูปกิจกรรม ไม่ใช่เกียรติบัตร — " +
            "ระบบจะไม่บันทึกให้ และจะบอกครูให้ไปกรอกเอง",
        ),
    }),
    run: async (input) => {
      const submitter = await requireSubmitter(ctx.task);

      /**
       * ภาพกิจกรรมไม่ผ่านทางนี้ — ครูต้องกรอกเอง
       *
       * เพราะรูปคนนั่งในห้องประชุมไม่ได้บอกว่าอบรมเรื่องอะไร จัดโดยใคร วันไหน
       * ให้โมเดลเดาจากภาพแล้วบันทึกลงฐาน คือการใส่ข้อมูลผิดเข้าไปอย่างเงียบ ๆ
       * ซึ่งแก้ยากกว่าการให้ครูกรอกเองตั้งแต่แรกมาก
       */
      if (input.isCertificate === false) {
        const notice = await getTemplate("photo_not_certificate");
        setComposedReply(ctx.task.id, notice);
        ctx.onToolCall("save_certificate_draft", "ปฏิเสธ: ภาพกิจกรรม ไม่ใช่เกียรติบัตร");
        void reportLineActivity(
          `📷 ${submitter.fullName} ส่งภาพกิจกรรม ไม่ใช่เกียรติบัตร — ไม่ได้บันทึก`,
        ).catch(() => undefined);
        return "ภาพนี้ไม่ใช่เกียรติบัตร ระบบแจ้งครูให้กรอกข้อมูลเองแล้ว จบเทิร์นได้เลย";
      }

      // ปีที่ยังเป็น พ.ศ. คือความผิดพลาดที่จะเกิดบ่อยที่สุด บังคับในโค้ดไม่ใช่แค่ใน prompt
      for (const [label, value] of [
        ["startDate", input.startDate],
        ["endDate", input.endDate],
      ] as const) {
        if (!value) continue;
        if (!ISO_DATE.test(value)) {
          ctx.onToolCall("save_certificate_draft", `ปฏิเสธ: ${label} รูปแบบผิด "${value}"`);
          return `${label} ต้องเป็นรูปแบบ YYYY-MM-DD — ที่ส่งมาคือ "${value}"`;
        }
        if (Number(value.slice(0, 4)) > 2200) {
          ctx.onToolCall("save_certificate_draft", `ปฏิเสธ: ${label} ยังเป็น พ.ศ. (${value})`);
          return `${label} ยังเป็น พ.ศ. อยู่ — แปลงเป็น ค.ศ. ก่อน (ลบ 543) แล้วเรียกใหม่`;
        }
      }

      /**
       * ตรวจวันที่ก่อนไปต่อ — กฎอยู่ที่ records/date-check.ts
       *
       * ส่งกลับเป็นข้อความให้โมเดลแก้แล้วเรียกใหม่ ไม่ใช่ตอบครู เพราะครูทำอะไรไม่ได้
       * กับเรื่องนี้ และการอ่านใหม่รอบเดียวถูกกว่าการให้ครูส่งรูปเข้ามาใหม่ทั้งใบ
       */
      let dateWarning: string | null = null;
      if (input.startDate) {
        const verdict = checkCertificateDate({
          dateText: input.dateText,
          startDate: input.startDate,
        });
        if (verdict.retry) {
          ctx.onToolCall("save_certificate_draft", `ปฏิเสธ: วันที่ — ${verdict.retry}`);
          return verdict.retry;
        }
        dateWarning = verdict.warn;
      }

      const kind = await findRecordKind(input.recordType, input.activityKind);
      if (!kind) {
        const available = (await listRecordKinds())
          .filter((row) => row.recordType === input.recordType)
          .map((row) => row.name)
          .join(" · ");
        /**
         * ต้องบันทึกเหตุการณ์ตรงนี้ด้วย ไม่ใช่เฉพาะตอนสำเร็จ
         *
         * ทางที่ return ออกไปก่อนคือทางที่โมเดลวนซ้ำได้ — ถ้าไม่นับไว้
         * ใบที่วน ๑๒ รอบจะขึ้นในระบบว่า "ใช้ tool 0 ครั้ง" แล้วไล่ไม่เจอว่าติดอะไร
         */
        ctx.onToolCall(
          "save_certificate_draft",
          `ปฏิเสธ: ไม่รู้จักชนิด "${input.activityKind}"`,
        );
        return `ไม่รู้จักชนิด "${input.activityKind}" — เลือกจาก: ${available}`;
      }

      // เจ้าของผลงานมาจากชื่อบนใบ ไม่ใช่คนที่ส่งเข้ามา
      let ownerStaffId: number | null = null;
      let ownerNote = "";
      if (input.nameOnCertificate) {
        const candidates = await matchStaffByThaiName(input.nameOnCertificate);
        if (candidates.length === 1 && candidates[0]) {
          const owner = candidates[0];
          ownerStaffId = owner.id;
          ownerNote = `เจ้าของผลงาน: ${owner.prefix ?? ""}${owner.firstName} ${owner.lastName}`;
        } else if (candidates.length > 1) {
          ownerNote =
            `ชื่อ "${input.nameOnCertificate}" ตรงกับหลายคน: ` +
            candidates
              .slice(0, 5)
              .map((row) => `${row.prefix ?? ""}${row.firstName} ${row.lastName}`)
              .join(" · ") +
            " — ถามครูว่าเป็นคนไหน";
        } else {
          ownerNote =
            `ไม่พบชื่อ "${input.nameOnCertificate}" ในทะเบียนบุคลากร — ` +
            "ถามครูว่าสะกดถูกไหม หรือเป็นบุคคลภายนอก";
        }
      }

      // ผูกภาพจากไฟล์แนบของงานนี้ — ร่างต้องจำภาพไว้เอง เพราะเทิร์นยืนยัน
      // เป็น task ใหม่ที่ไม่มีไฟล์แนบแล้ว
      const files = await listTaskFiles(ctx.task.id);
      const image = files.find((file) => isImageMime(file.mimeType));

      const missing: string[] = [];
      if (!ownerStaffId) missing.push("เจ้าของผลงาน (ชื่อบนเกียรติบัตร)");
      if (!input.title) missing.push("เรื่อง");
      if (!input.startDate) missing.push("วันเดือนปีที่ได้");

      // รับได้ทั้งรายชื่อแยกและข้อความก้อนเดียว ตัวที่ใช้ทำรายงานคือรายชื่อแยก
      const organizerNames = input.organizers?.filter((n) => n.trim()) ?? [];
      const organizerText =
        input.organizerText?.trim() || organizerNames.join(" · ") || null;
      if (organizerNames.length === 0 && !organizerText) {
        missing.push("หน่วยงานที่จัด");
      }

      const draft = await saveDraft({
        code: input.code,
        submittedByStaffId: submitter.staffId,
        taskId: ctx.task.id,
        sourceRef: submitter.sourceRef,
        staffId: ownerStaffId,
        nameOnCertificate: input.nameOnCertificate ?? null,
        recordType: input.recordType,
        kindId: kind.id,
        title: input.title ?? null,
        organizer: organizerText,
        venue: input.venue ?? null,
        dateText: input.dateText ?? null,
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        hours: input.hours ?? null,
        isCertificate: input.isCertificate,
        missingFields: missing,
        imageFilename: image?.filename ?? null,
        imageStoragePath: image?.storagePath ?? null,
        imageSha256: image?.sha256 ?? null,
      });

      /**
       * บันทึกจริงทันที ไม่รอครูยืนยัน
       *
       * LINE เป็นช่องทางรับอย่างเดียว การตรวจและแก้ย้ายไปอยู่ที่หน้า dashboard
       * ทั้งหมดแล้ว — ถามยืนยันในแชทจึงไม่ได้อะไรกลับมานอกจากอีกหนึ่งเทิร์น
       */
      const outcome = await confirmDraftForTeacher({
        code: draft.code,
        sourceRef: submitter.sourceRef,
        organizerNames,
        eventName: input.eventName ?? null,
        // ความถูกต้องของสี่มุมตรวจในชั้นภาพ (storage/perspective.ts) ไม่ตรวจซ้ำที่นี่
        corners: input.corners ? { corners: input.corners } : undefined,
      });

      ctx.onToolCall(
        "save_certificate_draft",
        `${draft.code}: ${outcome.status}`,
      );

      /**
       * ประกอบข้อความที่ครูจะได้รับจากเทมเพลตตรงนี้ ไม่ปล่อยให้โมเดลเขียนเอง
       *
       * ฝากไว้ที่ composed-replies แล้ว notify จะหยิบไปส่งแทนคำตอบของโมเดล
       * เจ้าของระบบแก้ถ้อยคำในหน้า dashboard แล้วมีผลกับข้อความนี้ทันที
       */
      const ownerDisplay = ownerStaffId
        ? ((await staffDisplayName(ownerStaffId)) ?? input.nameOnCertificate ?? "")
        : (input.nameOnCertificate ?? "");

      let reply: string;
      switch (outcome.status) {
        case "saved":
          reply = await getTemplate("record_saved", {
            "เรื่อง": input.title ?? "",
            "ชื่อครู": ownerDisplay,
            "ประเภท": kind.name,
            "หน่วยงาน": organizerNames.join(" · ") || organizerText || "",
            "สถานที่": input.venue ?? "",
            "วันที่": input.dateText ?? input.startDate ?? "",
            "ชั่วโมง": input.hours ? String(input.hours) : "",
          });
          break;

        case "duplicate":
          reply = await getTemplate("record_duplicate", {
            "เรื่อง": input.title ?? "",
            "วันที่": input.dateText ?? input.startDate ?? "",
          });
          break;

        case "incomplete":
          reply = await getTemplate("record_incomplete", {
            "ที่ขาด": missing.join(", "),
          });
          break;

        default:
          reply = outcome.text;
      }

      setComposedReply(ctx.task.id, reply);

      /**
       * รายงานผลอ่านเข้าห้องน้องมุดสัง — เจ้าของระบบเห็นทุกใบที่เข้ามา
       * โดยไม่ต้องเปิด dashboard และจับได้เร็วถ้าโมเดลอ่านชื่อหรือวันที่เพี้ยน
       */
      const mark =
        outcome.status === "saved" ? "✅" : outcome.status === "duplicate" ? "🔁" : "⚠️";
      void reportLineActivity(
        `${mark} ${ownerDisplay || "ไม่ทราบชื่อ"} · ${kind.name}\n` +
          `> ${input.title ?? "ไม่มีชื่อเรื่อง"}\n` +
          `> ${input.dateText ?? input.startDate ?? "ไม่มีวันที่"}` +
          (submitter.fullName !== ownerDisplay ? `\n> ส่งโดย ${submitter.fullName}` : "") +
          // ใบที่วันที่น่าสงสัยต้องมีคนเห็น ไม่ใช่ผ่านไปเงียบ ๆ — ครูแก้เองไม่ได้
          // แต่เจ้าของระบบเปิด dashboard แก้ได้ทันทีถ้ารู้ว่าใบไหน
          (dateWarning ? `\n⚠️ ${dateWarning}` : ""),
      ).catch(() => undefined);

      // ข้อความที่คืนให้โมเดลไม่ได้ถูกส่งหาครูแล้ว แค่บอกให้จบเทิร์นเฉย ๆ
      return (
        `${outcome.status === "saved" ? "บันทึกเรียบร้อย" : outcome.text}\n\n` +
        "ระบบตอบครูให้แล้ว จบเทิร์นได้เลย ตอบสั้นที่สุดเท่าที่ทำได้ ไม่ต้องเล่าซ้ำ"
      );
    },
  });
}
