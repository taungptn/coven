import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { currentPeriod } from "../db/admin.js";
import { listStaffForPicker, listSubjectGroups } from "../db/reports.js";
import { runReport } from "../reports/run.js";

import { config } from "../config.js";
import { RECORD_TYPES } from "../db/record-types.js";
import { createRecord, recordForUpload, setRecordImage, suggest } from "../db/admin.js";
import {
  fiscalYear,
  listRecordKinds,
  setRecordDriveFile,
  staffDisplayName,
} from "../db/records.js";
import { findOrder, recordOfOrderForStaff } from "../db/travel-orders.js";
import {
  getMyRecord,
  getRecordAnyOwner,
  listActiveStaff,
  listMyRecords,
  listRecordEdits,
  logEdit,
  myFiscalYears,
  summarizeMine,
  updateMyRecord,
} from "../db/teacher.js";
import { notifyAlert } from "../discord/notify.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import { syncRecordFolder } from "../records/folder-sync.js";
import { discardLocalCopy, removeRecordWithFile } from "../records/remove.js";
import { reportTravelOrder, resolveStaffNames } from "../records/travel-report.js";
import {
  guessMimeType,
  imageRejectMessage,
  isImageMime,
  storeRecordFile,
} from "../storage/files.js";
import {
  isTeacherAdmin,
  requireTeacher,
  setTeacherCookie,
  signInWithIdToken,
} from "./session.js";

/**
 * ครูคนไหนที่กำลังดูอยู่
 *
 * ปกติคือตัวเอง ผู้ดูแลเท่านั้นที่ส่ง ?as=<staff id> มาดูของคนอื่นได้
 * — ถ้าไม่ใช่ผู้ดูแล พารามิเตอร์นี้ถูกเมินทั้งดุ้น ไม่ใช่ตอบ error
 * เพราะการเดา id คนอื่นแล้วได้ 403 ก็ยังบอกเป็นนัยว่ามีคนนั้นอยู่จริง
 */
function viewingStaffId(request: { query?: unknown }, sessionStaffId: number): number {
  if (!isTeacherAdmin(sessionStaffId)) return sessionStaffId;
  const asked = Number((request.query as { as?: string } | undefined)?.as);
  return Number.isInteger(asked) && asked > 0 ? asked : sessionStaffId;
}

/** ปีงบประมาณของวันนี้ — ปีเดียวที่แก้ไขได้ ปีก่อนหน้าเปิดดูได้อย่างเดียว */
function currentFiscalYear(): number {
  return fiscalYear(new Date().toISOString().slice(0, 10));
}

/**
 * วันที่ที่ครูพิมพ์ — รับทั้ง วว/ดด/ปปปป และ ปปปป-ดด-วว, ทั้ง พ.ศ. และ ค.ศ.
 *
 * ตรรกะเดียวกับหน้า dashboard: ปีเกิน 2400 ถือว่าเป็น พ.ศ. แล้วลบ 543
 * แปลงที่ขอบทางเข้าเสมอ ฐานข้อมูลเก็บ ค.ศ. อย่างเดียวตลอดทาง
 */
function parseThaiDate(input: string): string | undefined {
  const value = input.trim();
  if (value === "") return undefined;

  let year: number, month: number, day: number;

  const slash = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

  if (slash) {
    day = Number(slash[1]);
    month = Number(slash[2]);
    year = Number(slash[3]);
  } else if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    return undefined;
  }

  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const dateField = z
  .string()
  .transform((value) => parseThaiDate(value))
  .refine((value) => value !== undefined, { message: "รูปแบบวันที่ไม่ถูกต้อง" });

const editBody = z.object({
  kindId: z.coerce.number().int().positive().optional(),
  title: z.string().trim().min(1).max(500).optional(),
  organizer: z.string().trim().max(300).nullish(),
  venue: z.string().trim().max(300).nullish(),
  startDate: dateField.optional(),
  endDate: z.union([dateField, z.literal("")]).nullish(),
  hours: z.union([z.coerce.number().int().min(0).max(999), z.literal("")]).nullish(),
});

/**
 * ช่องที่เปิดให้พิมพ์แล้วขึ้นตัวเลือก
 *
 * staff อยู่ในรายการนี้เพื่อช่อง "พร้อมด้วย" ของการรายงานไปราชการเท่านั้น —
 * **ไม่ได้แปลว่าครูเปลี่ยนเจ้าของผลงานได้** เจ้าของมาจากเซสชันเสมอ ไม่เคยมาจากฟอร์ม
 *
 * การค้นนี้แตะแค่ทะเบียนชื่อ ไม่แตะผลงานของใคร (คนละอย่างกับ search_records
 * ที่ห้ามข้ามคนเด็ดขาด) และครูที่ไปราชการด้วยกันก็รู้อยู่แล้วว่าไปกับใคร
 */
const SUGGESTABLE = ["title", "organizer", "venue", "event", "staff"] as const;

/**
 * ฟอร์มรายงานด้วยภาพกิจกรรม — ครูกรอกเองเมื่อไม่มีเกียรติบัตร
 *
 * ไม่มีช่องเจ้าของผลงาน โดยตั้งใจ ดูเหตุผลที่จุดสร้างรายการ
 */
/**
 * ช่องที่เว้นว่างต้องเป็น null ไม่ใช่สตริงเปล่า
 *
 * ฐานข้อมูลแยกสองอย่างนี้ออกจากกัน การค้นหน่วยงานและการนับในรายงานเทียบกับ null
 * สตริงเปล่าจึงกลายเป็น "มีหน่วยงานชื่อว่างเปล่า" ซึ่งไม่ตรงกับที่ครูตั้งใจ
 */
const blank = (value: string | undefined): string | null =>
  value === undefined || value.trim() === "" ? null : value;

const createBody = z.object({
  kindId: z.coerce.number().int().positive(),
  title: z.string().trim().min(1).max(500),
  organizer: z.string().trim().max(300).optional(),
  venue: z.string().trim().max(300).optional(),
  startDate: dateField,
  endDate: z.union([dateField, z.literal("")]).optional(),
  hours: z.union([z.coerce.number().int().min(0).max(999), z.literal("")]).optional(),
  orderNo: z.string().trim().max(50).optional(),
  orderYear: z.union([z.coerce.number().int().min(2400).max(2700), z.literal("")]).optional(),
  /** ชื่อครูคนอื่นที่ไปด้วยตามคำสั่ง — ใช้เฉพาะหมวดไปราชการ */
  withNames: z.array(z.string().trim().min(1)).max(60).default([]),
});

/** หารายการหนึ่งใบ — ครูได้เฉพาะของตัวเอง ผู้ดูแลได้ทุกใบ */
async function findRecord(sessionStaffId: number, id: string) {
  return isTeacherAdmin(sessionStaffId)
    ? getRecordAnyOwner(id)
    : getMyRecord(sessionStaffId, id);
}

export async function registerTeacherApi(app: FastifyInstance): Promise<void> {
  /**
   * แลก ID token จาก LIFF เป็นเซสชัน
   *
   * นี่คือจุดเดียวที่ระบบเชื่อว่า "คนที่เปิดหน้านี้คือใคร" ทุกอย่างหลังจากนี้อ่านจากคุกกี้
   */
  /**
   * หน้าเว็บรายงานว่าเปิดไม่สำเร็จ — ไม่ต้องมีเซสชัน โดยตั้งใจ
   *
   * ความพังที่หายากที่สุดคือความพังก่อนถึงเซิร์ฟเวอร์: LIFF เปิดไม่ขึ้น
   * ขอ ID token ไม่ได้ หรือ LINE ปฏิเสธการล็อกอิน — ทั้งหมดนี้จบที่หน้าจอครู
   * โดยฝั่งเราไม่เห็นอะไรเลยแม้แต่บรรทัดเดียว ต้องรอให้ครูมาเล่าให้ฟัง
   * ซึ่งบางทีก็ติดต่อไม่ได้
   *
   * ไม่ต้องยืนยันตัวตนเพราะจุดที่พังคือ "ยังยืนยันตัวตนไม่ได้" นั่นเอง
   * จำกัดความยาวไว้แทน และไม่สะท้อนอะไรกลับไป
   */
  app.post("/api/me/boot-error", async (request, reply) => {
    const parsed = z
      .object({
        stage: z.string().max(40),
        message: z.string().max(300),
      })
      .safeParse(request.body ?? {});
    if (!parsed.success) return reply.send({ ok: true });

    console.warn(
      `[teacher] หน้าครูเปิดไม่สำเร็จ · ขั้น ${parsed.data.stage} · ${parsed.data.message}`,
    );
    return reply.send({ ok: true });
  });

  app.post("/api/me/session", async (request, reply) => {
    const parsed = z
      .object({ idToken: z.string().min(1) })
      .safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "ไม่มี ID token ส่งมา" });
    }

    const result = await signInWithIdToken(parsed.data.idToken);
    if (!result.ok || result.staffId === undefined) {
      /**
       * ต้องมี log — ครูที่เข้าไม่ได้เห็นแต่ข้อความบนจอ ส่วนเราไม่เห็นอะไรเลย
       * ทำให้แยกไม่ออกว่าติดที่ LINE (ช่องล็อกอินยังไม่เปิดสาธารณะ) หรือติดที่เรา
       * (ยังไม่ผูกบัญชี) ซึ่งสองอย่างนี้แก้คนละทางกันสิ้นเชิง
       */
      console.warn(`[teacher] เข้าหน้าครูไม่สำเร็จ: ${result.error ?? "ไม่ทราบสาเหตุ"}`);
      return reply.code(401).send({ error: result.error });
    }
    console.log(`[teacher] ${result.name ?? "staff " + result.staffId} เปิดหน้าครู`);

    setTeacherCookie(reply, result.staffId);
    return reply.send({ ok: true, name: result.name });
  });

  /**
   * ทางเข้าสำหรับพัฒนาบนเครื่องตัวเอง — เปิดเมื่อตั้ง TEACHER_DEV_STAFF_ID เท่านั้น
   * ไม่ตั้ง = route นี้ตอบ 404 เหมือนไม่มีอยู่จริง
   */
  app.post("/api/me/session/dev", async (_request, reply) => {
    const staffId = config.teacher.devStaffId;
    if (staffId === undefined) {
      return reply.code(404).send({ error: "ไม่พบหน้านี้" });
    }
    setTeacherCookie(reply, staffId);
    return reply.send({ ok: true, name: await staffDisplayName(staffId) });
  });

  app.get("/api/me", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const admin = isTeacherAdmin(staffId);
    const [name, years, kinds, staffList] = await Promise.all([
      staffDisplayName(staffId),
      myFiscalYears(staffId),
      listRecordKinds(),
      admin ? listActiveStaff() : Promise.resolve([]),
    ]);

    const current = currentFiscalYear();
    return reply.send({
      staffId,
      name,
      admin,
      staffList,
      types: RECORD_TYPES,
      currentYear: current,
      // ปีปัจจุบันต้องมีให้เลือกเสมอ แม้ยังไม่มีผลงานสักรายการในปีนี้
      years: years.includes(current) ? years : [current, ...years],
      kinds,
    });
  });

  /**
   * ตัวเลือกของหน้าสร้างรายงาน — ปีงบ · กลุ่มสาระ · รายชื่อครู
   *
   * **รายชื่อครูทั้งโรงเรียนเปิดให้ทุกคนเห็น ตามที่เจ้าของระบบตัดสินใจ**
   * ต่างจากส่วนอื่นของหน้าครูที่เห็นได้เฉพาะของตัวเอง — เหตุผลอยู่ใน CLAUDE.md
   */
  app.get("/api/me/report-options", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const period = currentPeriod();
    const [groups, people] = await Promise.all([listSubjectGroups(), listStaffForPicker()]);
    return reply.send({
      current: period,
      /**
       * ปีที่เลือกได้ = ปีงบปัจจุบัน **−1 ถึง +2** เรียงใหม่ไปเก่า
       *
       * คำนวณจากปีปัจจุบันเสมอ ไม่ไล่เขียนปีไว้ตายตัว — เขียนตายตัวเมื่อไหร่
       * ก็ต้องมีคนจำมาแก้ก่อนปีงบสุดท้ายจะมาถึง ซึ่งไม่มีวันจำได้
       *
       * เผื่อไปข้างหน้าสองปีเพราะใบที่ลงวันที่ล่วงหน้ามีจริง (เช่นเกียรติบัตร
       * ที่ออกให้ล่วงหน้าก่อนงาน) และเพราะช่วงใกล้ขึ้นปีงบใหม่คนจะเริ่มทำรายงาน
       * ของปีถัดไปก่อนวันที่ ๑ ตุลาคมเสมอ
       */
      years: [2, 1, 0, -1].map((offset) => period.fiscalYear + offset),
      subjectGroups: groups,
      staff: people,
      me: staffId,
    });
  });

  /**
   * สั่งสร้างรายงาน — ตอบกลับทันที แล้วไปทำต่อเบื้องหลัง
   *
   * รายงานทั้งโรงเรียนต้องโหลดรูปจาก Drive ทีละใบเป็นร้อยใบ กินเวลาเป็นนาที
   * นานเกินกว่าคำขอ HTTP จะรอไหว ครูกดแล้วปิดหน้าไปได้เลย ลิงก์ตามไปในแชทเอง
   */
  app.post("/api/me/report", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const parsed = z
      .object({
        fiscalYear: z.coerce.number().int().min(2500).max(2700),
        half: z.enum(["all", "h1", "h2"]),
        scopeKind: z.enum(["school", "subjectGroup", "staff"]),
        scopeId: z.coerce.number().int().positive().optional(),
        sections: z.array(z.enum(["development", "honor"])).min(1),
      })
      .safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "ตัวเลือกไม่ครบ กรุณาเลือกให้ครบทุกช่อง" });
    }
    const input = parsed.data;
    if (input.scopeKind !== "school" && input.scopeId === undefined) {
      return reply.code(400).send({ error: "ยังไม่ได้เลือกกลุ่มสาระหรือชื่อครู" });
    }

    /**
     * ไม่ await — ตั้งใจปล่อยให้ทำต่อหลังตอบกลับไปแล้ว
     *
     * ความผิดพลาดทั้งหมดถูกจับไว้ข้างใน runReport แล้วแจ้งครูทางแชท
     * จึงไม่มีทางที่ promise นี้จะ reject ออกมาลอย ๆ
     */
    void runReport({
      fiscalYear: input.fiscalYear,
      half: input.half,
      scope: { kind: input.scopeKind, id: input.scopeId },
      sections: input.sections,
      requestedByStaffId: staffId,
    });

    return reply.send({ ok: true });
  });

  app.get("/api/me/records", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const query = z
      .object({ year: z.coerce.number().int().min(2500).max(2700).optional() })
      .safeParse(request.query ?? {});
    const year = (query.success ? query.data.year : undefined) ?? currentFiscalYear();
    const owner = viewingStaffId(request, staffId);

    const [records, summary, ownerName, years] = await Promise.all([
      listMyRecords(owner, year),
      summarizeMine(owner, year),
      owner === staffId ? Promise.resolve(undefined) : staffDisplayName(owner),
      // ปีที่มีให้เลือกต้องเป็นของ "คนที่กำลังดูอยู่" ไม่ใช่ของคนที่ล็อกอิน
      // ไม่งั้นผู้ดูแลเปิดของครูอีกคนแล้วเลือกปีที่ครูคนนั้นไม่มีผลงานเลย
      myFiscalYears(owner),
    ]);

    const current = currentFiscalYear();

    return reply.send({
      year,
      years: years.includes(current) ? years : [current, ...years],
      editable: year === currentFiscalYear(),
      // ชื่อเจ้าของ เมื่อผู้ดูแลกำลังดูของคนอื่น — หน้าเว็บต้องบอกให้ชัดว่ากำลังดูของใคร
      ownerName,
      ownerId: owner,
      summary,
      records,
    });
  });

  app.get<{ Params: { id: string } }>(
    "/api/me/records/:id",
    async (request, reply) => {
      const staffId = requireTeacher(request, reply);
      if (staffId === undefined) return reply;

      const record = await findRecord(staffId, request.params.id);
      if (!record) return reply.code(404).send({ error: "ไม่พบรายการนี้" });

      return reply.send({
        record,
        editable: record.fiscalYear === currentFiscalYear(),
        edits: await listRecordEdits(record.id),
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/me/records/:id",
    async (request, reply) => {
      const staffId = requireTeacher(request, reply);
      if (staffId === undefined) return reply;

      const parsed = editBody.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง",
        });
      }

      const record = await findRecord(staffId, request.params.id);
      if (!record) return reply.code(404).send({ error: "ไม่พบรายการนี้" });
      if (record.fiscalYear !== currentFiscalYear()) {
        return reply.code(403).send({ error: "ปีงบที่ผ่านไปแล้วแก้ไขไม่ได้" });
      }
      /**
       * รายการที่มาจากคำสั่งไปราชการ: รายละเอียดงานเป็นของคำสั่ง ไม่ใช่ของแถวนี้
       * แก้ที่นี่ได้เมื่อไหร่ ของครูคนอื่นในคำสั่งเดียวกันจะไม่ตรงกันทันที
       */
      if (record.travelOrderId !== null && record.recordType === "other") {
        return reply.code(403).send({
          error: `รายการนี้มาจากคำสั่งไปราชการที่ ${record.orderRef} แก้รายละเอียดได้ที่กลุ่มบริหารงานบุคคล — เปลี่ยนภาพได้ที่นี่`,
        });
      }

      const { endDate, hours, ...rest } = parsed.data;
      const result = await updateMyRecord({
        ownerId: isTeacherAdmin(staffId) ? undefined : staffId,
        actorId: staffId,
        id: record.id,
        fields: {
          ...rest,
          // ช่องที่ล้างค่าได้ ส่งมาเป็นสตริงว่าง แปลงเป็น null ก่อนถึงชั้นฐานข้อมูล
          endDate: endDate === "" ? null : endDate,
          hours: hours === "" ? null : hours,
        },
      });

      if (!result.ok) return reply.code(404).send({ error: "ไม่พบรายการนี้" });

      // ครูแก้หมวด ชื่อ หรือวันที่เองได้ ไฟล์บน Drive จึงต้องตามไปเหมือนฝั่งผู้ดูแล
      await syncRecordFolder(record.id);

      return reply.send({ ok: true, changed: result.changed });
    },
  );

  /**
   * เปลี่ยนภาพหลักฐาน — ทับของเดิมทั้งบนดิสก์และบน Drive
   *
   * ลำดับเดียวกับฝั่งผู้ดูแล: เก็บต้นฉบับให้ได้ก่อน แล้วค่อยอัป Drive
   * Drive ล่มไม่ทำให้การเปลี่ยนภาพล้ม — upload-drive-backlog.ts กวาดตามเก็บทีหลัง
   */
  app.post<{ Params: { id: string } }>(
    "/api/me/records/:id/image",
    async (request, reply) => {
      const staffId = requireTeacher(request, reply);
      if (staffId === undefined) return reply;

      const slot = z
        .object({ slot: z.enum(["main", "extra"]).default("main") })
        .safeParse(request.query ?? {});
      const extra = slot.success && slot.data.slot === "extra";

      const mine = await findRecord(staffId, request.params.id);
      if (!mine) return reply.code(404).send({ error: "ไม่พบรายการนี้" });
      if (mine.fiscalYear !== currentFiscalYear()) {
        return reply.code(403).send({ error: "ปีงบที่ผ่านไปแล้วแก้ไขไม่ได้" });
      }

      const record = await recordForUpload(mine.id);
      if (!record) return reply.code(404).send({ error: "ไม่พบรายการนี้" });

      const upload = await request.file();
      if (!upload) return reply.code(400).send({ error: "ไม่มีไฟล์แนบมา" });

      const mimeType = guessMimeType(upload.filename, upload.mimetype);
      if (!isImageMime(mimeType)) {
        return reply.code(400).send({ error: imageRejectMessage(mimeType) });
      }

      const data = await upload.toBuffer();
      const stored = await storeRecordFile(record.id, upload.filename, data);
      await setRecordImage({
        recordId: record.id,
        imageFilename: stored.filename,
        imageStoragePath: stored.storagePath,
        imageSha256: stored.sha256,
        extra,
      });
      await logEdit({
        recordId: record.id,
        staffId,
        action: "image",
        field: extra ? "ภาพเพิ่มเติม" : "ภาพหลักฐาน",
        oldValue: extra ? mine.extraImageFilename : mine.imageFilename,
        newValue: stored.filename,
      });

      try {
        const sent = await uploadRecordImage({
          fiscalYear: record.fiscalYear,
          recordType: record.recordType,
          staffId: record.staffId,
          firstName: record.firstName,
          lastName: record.lastName,
          eventName: record.eventName,
          startDate: record.startDate,
          title: record.title,
          code: record.id.slice(0, 4).toUpperCase() + (extra ? "-B" : ""),
          originalFilename: stored.filename,
          mimeType,
          data,
        });
        if (sent) {
          await setRecordDriveFile({
            recordId: record.id,
            driveFileId: sent.fileId,
            driveViewUrl: sent.webViewLink,
            imageFilename: sent.filename,
            extra,
          });
          await discardLocalCopy(record.id, stored.storagePath);
          return reply.send({ ok: true, driveViewUrl: sent.webViewLink });
        }
        return reply.send({ ok: true });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await notifyAlert(
          `⚠️ ครูเปลี่ยนภาพแล้วอัปขึ้น Drive ไม่สำเร็จ (record ${record.id.slice(0, 8)}): ${detail}`,
        ).catch(() => undefined);
        // ภาพใหม่อยู่บนเซิร์ฟเวอร์แล้ว ครูไม่ต้องทำอะไรซ้ำ จึงไม่ตอบว่าล้มเหลว
        return reply.send({ ok: true });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/me/records/:id",
    async (request, reply) => {
      const staffId = requireTeacher(request, reply);
      if (staffId === undefined) return reply;

      const record = await findRecord(staffId, request.params.id);
      if (!record) return reply.code(404).send({ error: "ไม่พบรายการนี้" });
      if (record.fiscalYear !== currentFiscalYear()) {
        return reply.code(403).send({ error: "ปีงบที่ผ่านไปแล้วลบไม่ได้" });
      }
      if (record.travelOrderId !== null && record.recordType === "other") {
        return reply.code(403).send({
          error: `รายการนี้มาจากคำสั่งไปราชการที่ ${record.orderRef} ลบได้ที่กลุ่มบริหารงานบุคคลเท่านั้น`,
        });
      }

      const result = await removeRecordWithFile(record.id);
      if (!result.deleted) return reply.code(404).send({ error: "ไม่พบรายการนี้" });

      // บันทึกหลังลบสำเร็จ — ประวัติอยู่คนละตารางและไม่ได้ผูก foreign key ไว้ จึงไม่หายตาม
      await logEdit({
        recordId: record.id,
        staffId,
        action: "delete",
        field: "รายการ",
        oldValue: record.title,
      });

      return reply.send({ ok: true, warning: result.warning });
    },
  );

  /** พิมพ์แล้วขึ้นให้เลือก — ดึงจากของที่มีอยู่แล้วทั้งโรงเรียน ให้สะกดตรงกัน */
  /**
   * ค้นคำสั่งไปราชการจากเลขที่+ปี — ฟอร์มเรียกตอนครูกรอกเลขเสร็จ
   *
   * คืนรายชื่อผู้ไปตามคำสั่งมาด้วย เพื่อเติมช่อง "พร้อมด้วย" ให้อัตโนมัติ
   * ไม่ขัดกฎกันข้อมูลข้ามครู เพราะคำสั่งไปราชการเป็นเอกสารที่เวียนให้ทุกคนอยู่แล้ว
   * และนี่คือรายชื่อผู้ไป ไม่ใช่ผลงานของใคร
   */
  app.get("/api/me/travel-orders/lookup", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const query = z
      .object({ no: z.string().min(1), year: z.coerce.number().int().min(2400).max(2700) })
      .safeParse(request.query ?? {});
    // ไม่พบ = ไม่ใช่ความผิดพลาด ฟอร์มขึ้นเตือนแล้วให้กรอกเอง
    if (!query.success) return reply.send({ found: false, order: null });

    const order = await findOrder(query.data.no, query.data.year);
    return reply.send({ found: Boolean(order), order: order ?? null });
  });

  /**
   * ครูรายงานผลงานเองด้วยภาพกิจกรรม — ทางเดียวที่ครูสร้างรายการใหม่ได้
   *
   * **เจ้าของผลงานมาจากเซสชันเสมอ ไม่เคยมาจากฟอร์ม** ต่างจากฝั่งผู้ดูแลที่พิมพ์ชื่อใครก็ได้
   * เพราะเกียรติบัตรมีชื่อพิมพ์อยู่บนใบเป็นหลักฐานว่าเป็นของใคร แต่ภาพกิจกรรมไม่มีอะไร
   * ยืนยันเลย ถ้าเปิดให้ระบุชื่อคนอื่นได้ ก็คือเปิดให้สร้างผลงานในนามเพื่อนโดยไม่มีร่องรอย
   *
   * ภาพอัปแยกทีหลังผ่าน /records/:id/image เหมือนตอนเปลี่ยนภาพ — ไม่ยัด multipart
   * ปนกับ JSON เพราะจะได้ทางอัปภาพสองทางที่ต้องดูแลคู่กันตลอดไป
   */
  app.post("/api/me/records", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const parsed = createBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ครบ",
      });
    }
    const data = parsed.data;

    const kind = (await listRecordKinds()).find((row) => row.id === data.kindId);
    if (!kind) return reply.code(400).send({ error: "ไม่รู้จักประเภทที่เลือก" });

    /**
     * ปีงบที่ผ่านไปแล้วสร้างใหม่ไม่ได้ ด้วยเหตุผลเดียวกับที่แก้ไม่ได้ —
     * รายงานปีนั้นส่งไปแล้ว ของที่เพิ่มทีหลังจะไม่ตรงกับที่ส่งไปอีกต่อไป
     */
    if (fiscalYear(data.startDate) !== currentFiscalYear()) {
      return reply.code(400).send({
        error: "วันที่อยู่นอกปีงบปัจจุบัน บันทึกได้เฉพาะปีงบนี้ครับ",
      });
    }

    const endDate = data.endDate === "" ? null : (data.endDate ?? null);
    const hours = data.hours === "" ? null : (data.hours ?? null);
    const orderYear = data.orderYear === "" ? undefined : data.orderYear;

    /**
     * หมวดไปราชการเดินคนละทาง — ต้นเรื่องคือ "คำสั่ง" ไม่ใช่รายการของคนเดียว
     * รายละเอียดเป็นของคำสั่ง และทุกคนที่มีชื่อได้รายการคนละใบพร้อมกัน
     * ใช้แกนกลางตัวเดียวกับฝั่งผู้ดูแล (records/travel-report.ts)
     */
    if (kind.recordType === "other") {
      if (!data.orderNo || !orderYear) {
        return reply.code(400).send({
          error: "หมวดไปราชการต้องระบุเลขที่คำสั่งและปีครับ",
        });
      }

      const others = await resolveStaffNames(data.withNames);
      if (!Array.isArray(others)) return reply.code(400).send(others);

      // ตัวเองมาก่อนเสมอ และกันชื่อตัวเองซ้ำเมื่อครูเผลอพิมพ์ตัวเองในช่องพร้อมด้วย
      const staffIds = [staffId, ...others.filter((id) => id !== staffId)];

      const result = await reportTravelOrder({
        orderNo: data.orderNo,
        orderYear,
        kindId: kind.id,
        staffIds,
        createdByStaffId: staffId,
        isCertificate: false,
        // ครูเติมข้อมูลให้คำสั่งได้ แต่ทับของที่มีอยู่แล้วไม่ได้ ดูเหตุผลในไฟล์นั้น
        fillMissingOnly: true,
        fields: {
          title: data.title,
          venue: blank(data.venue),
          organizer: blank(data.organizer),
          startDate: data.startDate,
          endDate,
          note: null,
        },
      });

      return reply.code(201).send({
        // ใบของครูคนนี้โดยเฉพาะ — หน้าเว็บเอาไปแนบภาพต่อทันที
        id: (await recordOfOrderForStaff(result.orderId, staffId)) ?? null,
        orderId: result.orderId,
        created: result.created,
      });
    }

    const id = await createRecord({
      staffId,
      kindId: kind.id,
      title: data.title,
      organizer: blank(data.organizer),
      venue: blank(data.venue),
      startDate: data.startDate,
      endDate,
      hours,
      isCertificate: false,
    });

    return reply.code(201).send({ id });
  });

  app.get("/api/me/suggest", async (request, reply) => {
    const staffId = requireTeacher(request, reply);
    if (staffId === undefined) return reply;

    const query = z
      .object({ field: z.enum(SUGGESTABLE), q: z.string() })
      .safeParse(request.query);
    if (!query.success) return reply.send([]);

    return reply.send(await suggest(query.data.field, query.data.q));
  });
}
