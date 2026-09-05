import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { config } from "../config.js";
import { RECORD_TYPES } from "../db/record-types.js";
import { recordForUpload, setRecordImage, suggest } from "../db/admin.js";
import {
  fiscalYear,
  listRecordKinds,
  setRecordDriveFile,
  staffDisplayName,
} from "../db/records.js";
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
import { discardLocalCopy, removeRecordWithFile } from "../records/remove.js";
import { guessMimeType, isImageMime, storeRecordFile } from "../storage/files.js";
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

/** ช่องที่เปิดให้พิมพ์แล้วขึ้นตัวเลือก — ไม่รวม staff เพราะครูเปลี่ยนเจ้าของไม่ได้ */
const SUGGESTABLE = ["title", "organizer", "venue", "event"] as const;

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
  app.post("/api/me/session", async (request, reply) => {
    const parsed = z
      .object({ idToken: z.string().min(1) })
      .safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "ไม่มี ID token ส่งมา" });
    }

    const result = await signInWithIdToken(parsed.data.idToken);
    if (!result.ok || result.staffId === undefined) {
      return reply.code(401).send({ error: result.error });
    }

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
        return reply.code(400).send({ error: "รับเฉพาะไฟล์ภาพ" });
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
