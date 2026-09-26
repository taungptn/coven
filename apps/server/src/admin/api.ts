import type { FastifyInstance } from "fastify";
import { z } from "zod";

import {
  getAgentChatter,
  getIntegrationHealth,
  getRecentActivity,
  getSpendByDay,
  getTeamStatus,
  getTroubleTasks,
} from "../db/team.js";
import { deleteTask, requeueTask } from "../db/repo.js";
import { enqueueTask } from "../queue/index.js";
import { rm } from "node:fs/promises";
import { taskStorageDir } from "../storage/files.js";
import { matchStaffByThaiName } from "../db/staff.js";
import { RECORD_TYPE_IDS, RECORD_TYPES } from "../db/record-types.js";
import { ensureOrder } from "../db/travel-orders.js";
import { registerTravelOrderApi } from "./travel-orders-api.js";
import { registerAgentAdminApi } from "./agents-api.js";
import { setRecordDriveFile } from "../db/records.js";
import { notifyAlert } from "../discord/notify.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import {
  guessMimeType,
  imageRejectMessage,
  isImageMime,
  storeRecordFile,
} from "../storage/files.js";

import {
  availableFiscalYears,
  createRecord,
  duplicateRecordsInEvent,
  renameRecordTitles,
  currentPeriod,
  listKinds,
  listRecords,
  createStaff,
  freePin,
  listStaffWithLine,
  updateStaff,
  listTitles,
  periodRange,
  recordForUpload,
  renameTitle,
  setRecordImage,
  suggest,
  SUGGEST_FIELDS,
  summarizeRecords,
  summary,
  updateRecord,
} from "../db/admin.js";
import { unlinkStaffAccount } from "../db/staff.js";
import { syncEventFolder, syncRecordFolder } from "../records/folder-sync.js";
import { discardLocalCopy, removeRecordWithFile } from "../records/remove.js";
import {
  createKind,
  deleteEvent,
  deleteKind,
  deleteOrganizer,
  deleteTag,
  listEvents,
  listKindsWithUse,
  listOrganizers,
  listOrphanRecords,
  listTags,
  renameEvent,
  renameKind,
  ensureEvent,
  ensureTags,
  renameOrganizer,
  renameTag,
  setEventTags,
  setRecordEvent,
  setRecordTags,
} from "../db/taxonomy.js";
import {
  isTemplateKey,
  listTemplates,
  resetTemplate,
  canDisableTemplate,
  setTemplate,
  setTemplateEnabled,
} from "../db/templates.js";
import { checkPassword, clearSessionCookie, requireAdmin, setSessionCookie } from "./auth.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const staffBody = z.object({
  prefix: z.string().trim().max(40).nullish(),
  firstName: z.string().trim().min(1, "ต้องกรอกชื่อ").max(120),
  lastName: z.string().trim().min(1, "ต้องกรอกนามสกุล").max(120),
  jobTitle: z.string().trim().max(160).nullish(),
  /**
   * ลำดับผู้รักษาการแทน ผอ. — ส่งค่าว่างมาแปลว่าถอดออกจากลำดับ
   * จำกัดไม่เกิน ๙๙ เพราะเป็นลำดับคน ไม่ใช่รหัส เลขเกินนี้คือพิมพ์ผิดแน่ ๆ
   */
  actingOrder: z
    .union([z.coerce.number().int().min(1).max(99), z.literal("")])
    .nullish(),
  /** รหัส ๖ หลัก — ส่งค่าว่างมาแปลว่าลบรหัสทิ้ง */
  pin: z
    .union([z.string().trim().regex(/^\d{6}$/, "รหัสต้องเป็นตัวเลข 6 หลัก"), z.literal("")])
    .nullish(),
  phone: z.string().trim().max(40).nullish(),
  email: z.string().trim().max(160).nullish(),
});

/** ช่องที่เว้นว่างต้องเก็บเป็นค่าว่างจริง ไม่ใช่สตริงเปล่า — ตัวกรองและรายงานเช็ค "ไม่มีค่า" */
function cleanStaff<T extends Record<string, unknown>>(data: T) {
  const blank = (v: unknown) => (v === "" || v === undefined ? null : (v as string | null));
  const num = (v: unknown) =>
    v === "" || v === undefined || v === null ? null : Number(v);
  return {
    ...data,
    prefix: blank(data.prefix),
    jobTitle: blank(data.jobTitle),
    actingOrder: num(data.actingOrder),
    pin: blank(data.pin),
    phone: blank(data.phone),
    email: blank(data.email),
  } as T & { prefix: string | null; jobTitle: string | null; actingOrder: number | null; pin: string | null; phone: string | null; email: string | null };
}

/**
 * ค่าซ้ำกับคนอื่น — แปลง unique violation ของ Postgres ให้อ่านรู้เรื่อง
 *
 * ต้องไล่ดู .cause ด้วย เพราะ Drizzle ห่อ error ของ pg ไว้อีกชั้น
 * ข้อความชั้นนอกเป็นคำสั่ง SQL ทั้งก้อน ซึ่งเอาไปโชว์ให้ผู้ใช้อ่านไม่ได้
 *
 * ตอนนี้ตาราง staff มีสองช่องที่ห้ามซ้ำ (รหัส ๖ หลัก · ลำดับรักษาการ) จึงต้องดู
 * ชื่อ constraint ก่อน ไม่งั้นคนที่ตั้งลำดับชนกันจะได้ข้อความเรื่องรหัสซึ่งไม่เกี่ยวเลย
 */
function saveConflict(error: unknown): string {
  let current: unknown = error;
  while (current instanceof Error) {
    const code = (current as { code?: unknown }).code;
    const constraint = String((current as { constraint?: unknown }).constraint ?? "");
    const text = constraint + " " + current.message;
    if (text.includes("staff_acting_order_unique")) {
      return "ลำดับรักษาการนี้มีคนอยู่แล้ว — ถอดของคนเดิมออกก่อน หรือใช้ลำดับอื่น";
    }
    if (code === "23505" || text.includes("staff_pin_unique")) {
      return "รหัส 6 หลักนี้มีคนใช้แล้ว ใช้เลขอื่นหรือกดสุ่มรหัสใหม่";
    }
    current = current.cause;
  }
  return "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง";
}

const recordBody = z.object({
  staffId: z.coerce.number().int().positive().optional(),
  /** ชื่อเจ้าของตามที่พิมพ์ — ใช้เมื่อไม่รู้รหัส ระบบจับคู่กับทะเบียนให้เอง */
  ownerName: z.string().max(200).optional(),
  kindId: z.coerce.number().int().positive().optional(),
  title: z.string().min(1).optional(),
  organizer: z.string().nullable().optional(),
  venue: z.string().nullable().optional(),
  startDate: z.string().regex(ISO_DATE).optional(),
  endDate: z.string().regex(ISO_DATE).nullable().optional(),
  hours: z.coerce.number().int().positive().nullable().optional(),
  /** แท็กของผลงานเอง — ไม่ส่งมา = ไม่แตะของเดิม, ส่ง [] = ถอดออกทั้งหมด */
  tags: z.array(z.string().max(60)).max(20).optional(),
  /** ชื่องานที่รายการนี้สังกัด — ไม่ส่งมา = ไม่แตะของเดิม, ส่ง "" = ถอดออกจากงาน */
  eventName: z.string().max(300).optional(),
  /**
   * เลขที่คำสั่งไปราชการ — ไม่บังคับ สำหรับหมวดพัฒนาตนเอง/รางวัล
   * ผูกไว้เพื่ออ้างอิงว่ารายการนี้เกิดจากคำสั่งไหน แต่รายละเอียดยังเป็นของรายการเอง
   * (คำสั่งจะทับข้อมูลเฉพาะรายการหมวด "อื่นๆ" — ดู syncOrderToRecords)
   */
  orderNo: z.string().trim().max(50).nullish(),
  orderYear: z.coerce.number().int().min(2400).max(2700).nullish(),
});

/** หา (หรือสร้าง) คำสั่งจากเลขที่ที่กรอกมา — คืน id ไว้ผูกกับรายการ */
async function orderIdFrom(
  orderNo: string | null | undefined,
  orderYear: number | null | undefined,
): Promise<number | null> {
  if (!orderNo || !orderYear) return null;
  const order = await ensureOrder({ orderNo, orderYear, fields: { isDraft: true } });
  return order.id;
}

/**
 * JSON API ของหน้า dashboard
 *
 * แยกจากหน้า HTML โดยตั้งใจ — หน้าตาเปลี่ยนได้ตลอด (วันหน้าอาจเป็น Next.js
 * หรือหน้าสำหรับครูแก้ของตัวเอง) แต่ API ชุดนี้ใช้ต่อได้เลยไม่ต้องเขียนใหม่
 */
export async function registerAdminApi(app: FastifyInstance): Promise<void> {
  await registerTravelOrderApi(app);
  await registerAgentAdminApi(app);

  app.post("/api/admin/login", async (request, reply) => {
    const parsed = z
      .object({ password: z.string() })
      .safeParse(request.body ?? {});
    if (!parsed.success || !checkPassword(parsed.data.password)) {
      // หน่วงไว้เล็กน้อย ทำให้ยิงเดารหัสรัว ๆ ช้าลงมาก
      await new Promise((resolve) => setTimeout(resolve, 800));
      return reply.code(401).send({ error: "รหัสผ่านไม่ถูกต้อง" });
    }
    setSessionCookie(reply);
    return reply.send({ ok: true });
  });

  app.post("/api/admin/logout", async (_request, reply) => {
    clearSessionCookie(reply);
    return reply.send({ ok: true });
  });

  /**
   * สถานะทีมเอเจ้นท์ — อ่านจากตารางล้วน ไม่เรียกโมเดล เปิดค้างไว้ก็ไม่เสียเงิน
   */
  app.get("/api/admin/team", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    /**
     * หน้าเดียวดึงหกอย่าง — ถ้าอย่างใดอย่างหนึ่งพัง ต้องไม่ลากทั้งหน้าไปด้วย
     *
     * เคยเกิดมาแล้ว: คำสั่ง SQL ของกราฟค่าใช้จ่ายผิดชนิดคำเดียว
     * แล้วหน้าแรกว่างเปล่าทั้งหน้า ทั้งที่อีกห้าอย่างทำงานได้ปกติ
     */
    const parts = await Promise.allSettled([
      getTeamStatus(),
      getRecentActivity(10),
      getAgentChatter(20),
      getTroubleTasks(20),
      getIntegrationHealth(),
      getSpendByDay(14),
    ]);
    const take = <T>(i: number, fallback: T): T => {
      const part = parts[i];
      if (part?.status === "fulfilled") return part.value as T;
      console.error("[admin] ดึงข้อมูลหน้าทีมไม่สำเร็จ ช่องที่", i, part?.reason);
      return fallback;
    };
    return reply.send({
      agents: take(0, []),
      activity: take(1, []),
      chatter: take(2, []),
      trouble: take(3, []),
      links: take(4, []),
      spend: take(5, []),
    });
  });

  /** หน้าเต็มของฟีดและห้องแชท — 100 รายการ */
  app.get("/api/admin/activity", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const [agents, activity] = await Promise.all([
      getTeamStatus(),
      getRecentActivity(100),
    ]);
    return reply.send({ agents, activity });
  });

  app.get("/api/admin/chatter", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const [agents, chatter] = await Promise.all([
      getTeamStatus(),
      getAgentChatter(100),
    ]);
    return reply.send({ agents, chatter });
  });

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /** สั่งให้งานที่ล้มหรือค้างทำใหม่ */
  app.post<{ Params: { id: string } }>(
    "/api/admin/tasks/:id/requeue",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสงานไม่ถูกต้อง" });
      }
      if (!(await requeueTask(request.params.id))) {
        return reply.code(404).send({ error: "ไม่พบงานนี้" });
      }
      await enqueueTask(request.params.id);
      return reply.send({ ok: true });
    },
  );

  /** ทิ้งงานออกจากคิว — ผลงานที่บันทึกไปแล้วไม่หายตาม */
  app.delete<{ Params: { id: string } }>(
    "/api/admin/tasks/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสงานไม่ถูกต้อง" });
      }
      if (!(await deleteTask(request.params.id))) {
        return reply.code(404).send({ error: "ไม่พบงานนี้" });
      }
      // แถวในฐานข้อมูลหายแบบ cascade แต่ไฟล์บนดิสก์ไม่ได้หายตาม ต้องเก็บกวาดเอง
      await rm(taskStorageDir(request.params.id), { recursive: true, force: true })
        .catch(() => undefined);
      return reply.code(204).send();
    },
  );

  app.get("/api/admin/summary", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send(await summary());
  });

  app.get("/api/admin/kinds", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send(await listKinds());
  });

  /**
   * ตัวกรองชุดเดียวใช้ทั้งรายการและตัวเลขสรุป
   *
   * period + year แปลงเป็นช่วงวันที่ฝั่งเซิร์ฟเวอร์ ไม่ให้หน้าเว็บคำนวณเอง —
   * นิยามรอบครึ่งปีต้องมีที่เดียว ไม่งั้นวันหน้าแก้ที่หนึ่งแล้วลืมอีกที่
   */
  const recordFilter = z.object({
    search: z.string().optional(),
    staffId: z.coerce.number().int().optional(),
    eventId: z.coerce.number().int().optional(),
    recordType: z.enum(RECORD_TYPE_IDS).optional(),
    period: z.enum(["h1", "h2", "fiscal", "calendar"]).optional(),
    year: z.coerce.number().int().min(2400).max(2700).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  });

  const toFilter = (input: z.infer<typeof recordFilter>) => {
    const { period, year, ...rest } = input;
    if (!period || !year) return rest;
    const range = periodRange(period, year);
    return { ...rest, from: range.from, to: range.to };
  };

  /**
   * ผูกรายการเข้ากับงาน — ชื่อที่ไม่ตรงกับงานเดิมถือเป็นงานใหม่
   *
   * ยอมให้พิมพ์ชื่อใหม่ได้ตามที่เจ้าของระบบเลือกไว้ ส่วนการยุบชื่อที่พิมพ์เพี้ยน
   * ทำทีหลังได้ที่หน้าจัดการชื่องาน (แก้ชื่อให้ตรงกันแล้วระบบผสานให้เอง)
   * ส่งค่าว่างมา = ถอดออกจากงาน · ไม่ส่งมาเลย = ไม่แตะของเดิม
   */
  const applyEvent = async (
    recordId: string,
    eventName: string | undefined,
  ): Promise<void> => {
    if (eventName === undefined) return;
    const clean = eventName.trim();
    const eventId = clean ? await ensureEvent(clean) : null;
    await setRecordEvent(recordId, eventId);
  };

  app.get("/api/admin/records", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const query = recordFilter.safeParse(request.query);
    return reply.send(await listRecords(toFilter(query.success ? query.data : {})));
  });

  /** ตัวเลขบนการ์ด — เปลี่ยนตามตัวกรองเดียวกับตาราง */
  app.get("/api/admin/overview", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const query = recordFilter.safeParse(request.query);
    const input = query.success ? query.data : {};
    const now = currentPeriod();
    const period = input.period ?? now.mode;
    const year = input.year ?? now.fiscalYear;
    const range = periodRange(period, year);
    const [totals, years] = await Promise.all([
      summarizeRecords(toFilter({ ...input, period, year })),
      availableFiscalYears(),
    ]);
    return reply.send({
      ...totals,
      range,
      years,
      current: now,
    });
  });

  /** รายชื่อหมวดของผลงาน — หน้าเว็บวาดตัวเลือกและป้ายจากตรงนี้ ไม่ฝังชื่อไว้เอง */
  app.get("/api/admin/record-types", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send(RECORD_TYPES);
  });

  app.get("/api/admin/suggest", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const query = z
      .object({ field: z.enum(SUGGEST_FIELDS), q: z.string() })
      .safeParse(request.query);
    if (!query.success) return reply.send([]);
    return reply.send(await suggest(query.data.field, query.data.q));
  });

  app.get("/api/admin/titles", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const query = z.object({ search: z.string().optional() }).safeParse(request.query);
    return reply.send(await listTitles(query.success ? query.data.search : undefined));
  });

  app.patch("/api/admin/titles", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const parsed = z
      .object({
        from: z.string().min(1),
        to: z.string().min(1).max(500),
        eventId: z.coerce.number().int().nullable().optional(),
      })
      .safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "ข้อมูลไม่ถูกต้อง" });
    const result = await renameTitle(
      parsed.data.from,
      parsed.data.to,
      parsed.data.eventId,
    );
    return result.changed > 0
      ? reply.send({ ok: true, ...result })
      : reply.code(404).send({ error: "ไม่พบรายการชื่อนี้" });
  });

  app.post("/api/admin/records", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const parsed = recordBody
      .required({ kindId: true, title: true, startDate: true })
      .safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "ข้อมูลไม่ครบ", issues: parsed.error.issues });
    }
    const { kindId, title, startDate, organizer, venue, endDate, hours, tags } =
      parsed.data;

    /**
     * เจ้าของผลงานระบุได้สองทาง: รหัสตรง ๆ หรือชื่อที่พิมพ์มา
     *
     * ทางชื่อใช้ตัวจับคู่ชื่อไทยตัวเดียวกับฝั่ง LINE — ทนคำนำหน้าและสะกดเพี้ยนได้
     * และ **ห้ามเดาเมื่อตรงหลายคน** เพราะลงชื่อผิดคนคือความผิดพลาดที่ตรวจย้อนยากที่สุด
     */
    let staffId = parsed.data.staffId;
    if (!staffId) {
      const typed = parsed.data.ownerName?.trim();
      if (!typed) return reply.code(400).send({ error: "ต้องระบุเจ้าของผลงาน" });
      const found = await matchStaffByThaiName(typed);
      if (found.length === 0) {
        return reply.code(400).send({ error: `ไม่พบชื่อ "${typed}" ในทะเบียนครู` });
      }
      if (found.length > 1) {
        return reply.code(400).send({
          error:
            `ชื่อ "${typed}" ตรงกับหลายคน: ` +
            found.slice(0, 5).map((r) => `${r.firstName} ${r.lastName}`).join(" · ") +
            " — พิมพ์ให้ครบกว่านี้",
        });
      }
      staffId = found[0]!.id;
    }

    const id = await createRecord({
      staffId, kindId, title, startDate,
      organizer: organizer ?? null,
      venue: venue ?? null,
      endDate: endDate ?? null,
      hours: hours ?? null,
      travelOrderId: await orderIdFrom(parsed.data.orderNo, parsed.data.orderYear),
    });
    if (tags) await setRecordTags(id, tags);
    await applyEvent(id, parsed.data.eventName);
    return reply.code(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>(
    "/api/admin/records/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const parsed = recordBody.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "ข้อมูลไม่ถูกต้อง", issues: parsed.error.issues });
      }
      // แยก tags ออกก่อน — updateRecord รู้จักเฉพาะคอลัมน์ในตาราง teacher_records
      const { tags, ownerName, orderNo, orderYear, ...fields } = parsed.data;

      // ส่งเลขคำสั่งมาว่าง = ถอดการผูกออก · ส่งมาครบ = ผูกใหม่ (สร้างคำสั่งค้างไว้ถ้ายังไม่มี)
      if (orderNo !== undefined || orderYear !== undefined) {
        (fields as Record<string, unknown>).travelOrderId = await orderIdFrom(orderNo, orderYear);
      }

      // เปลี่ยนเจ้าของด้วยการพิมพ์ชื่อได้เหมือนตอนเพิ่มรายการ ใช้ตัวจับคู่ตัวเดียวกัน
      if (!fields.staffId && ownerName?.trim()) {
        const found = await matchStaffByThaiName(ownerName.trim());
        if (found.length !== 1) {
          return reply.code(400).send({
            error:
              found.length === 0
                ? `ไม่พบชื่อ "${ownerName.trim()}" ในทะเบียนครู`
                : `ชื่อ "${ownerName.trim()}" ตรงกับหลายคน — พิมพ์ให้ครบกว่านี้`,
          });
        }
        fields.staffId = found[0]!.id;
      }

      const ok = await updateRecord(request.params.id, fields);
      if (!ok) return reply.code(404).send({ error: "ไม่พบรายการนี้" });
      if (tags) await setRecordTags(request.params.id, tags);
      await applyEvent(request.params.id, parsed.data.eventName);

      /**
       * เรียกหลังแก้ครบทุกอย่างแล้ว รวมทั้งชื่องาน — โฟลเดอร์ขึ้นกับปีงบ หมวด
       * ชื่องาน และชื่อรายการ ซึ่งแก้ได้หมดจากคำขอเดียวนี้ ตัวมันเช็คเองว่าต้องย้ายไหม
       */
      await syncRecordFolder(request.params.id);
      return reply.send({ ok: true });
    },
  );

  /**
   * แนบภาพเกียรติบัตรให้รายการที่มีอยู่แล้ว
   *
   * ลำดับเดียวกับฝั่ง LINE: เก็บต้นฉบับบนเซิร์ฟเวอร์ให้ได้ก่อน แล้วค่อยอัป Drive
   * Drive ล่มไม่ทำให้การแนบล้ม — สคริปต์ upload-drive-backlog.ts กวาดตามเก็บทีหลัง
   */
  app.post<{ Params: { id: string } }>(
    "/api/admin/records/:id/image",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;

      const record = await recordForUpload(request.params.id);
      if (!record) return reply.code(404).send({ error: "ไม่พบรายการนี้" });

      // slot=extra คือปุ่มภาพเพิ่มเติม (ภาพที่สอง) ไม่ทับภาพหลัก
      const slot = z
        .object({ slot: z.enum(["main", "extra"]).default("main") })
        .safeParse(request.query ?? {});
      const extra = slot.success && slot.data.slot === "extra";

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
          // Drive มีสำเนาแล้ว ไฟล์บนดิสก์หมดหน้าที่
          await discardLocalCopy(record.id, stored.storagePath);
          return reply.send({ ok: true, driveViewUrl: sent.webViewLink });
        }
        return reply.send({ ok: true, warning: "ยังไม่ได้ตั้งค่า Drive — เก็บไว้ที่เซิร์ฟเวอร์" });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await notifyAlert(
          `⚠️ อัปภาพขึ้น Drive ไม่สำเร็จ (record ${record.id.slice(0, 8)}): ${detail}`,
        ).catch(() => undefined);
        return reply.send({ ok: true, warning: "แนบไฟล์แล้ว แต่อัปขึ้น Drive ไม่สำเร็จ" });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/admin/records/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const result = await removeRecordWithFile(request.params.id);
      if (!result.deleted) {
        return reply.code(404).send({ error: "ไม่พบรายการนี้" });
      }
      return reply.send({
        ok: true,
        driveFileRemoved: result.driveFileRemoved,
        warning: result.warning,
      });
    },
  );

  /** รายชื่อแท็กล้วน ๆ — หน้าเว็บใช้เป็นตัวเลือกให้คลิกเพิ่ม ไม่ต้องดึง taxonomy ทั้งก้อน */
  app.get("/api/admin/tags", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send(await listTags());
  });

  /**
   * สร้างแท็กลอย ๆ ไว้ก่อน ยังไม่ผูกกับอะไร
   *
   * ชุดคำต้องตั้งไว้ล่วงหน้าได้ ไม่ใช่เกิดขึ้นตอนพิมพ์ตอนกรอกรายการ —
   * ตอนกรอกจะได้เลือกจากก้อนที่มีอยู่ ไม่ต้องพิมพ์เองแล้วสะกดเพี้ยน
   */
  app.post("/api/admin/tags", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const parsed = z
      .object({ name: z.string().min(1).max(60) })
      .safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "ชื่อแท็กไม่ถูกต้อง" });
    const [id] = await ensureTags([parsed.data.name]);
    return id === undefined
      ? reply.code(400).send({ error: "ชื่อแท็กไม่ถูกต้อง" })
      : reply.code(201).send({ id });
  });

  app.get("/api/admin/staff", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send(await listStaffWithLine());
  });

  /** รหัส ๖ หลักที่ยังว่าง — ปุ่ม "สุ่มรหัส" ในหน้าเว็บเรียกตัวนี้ */
  app.get("/api/admin/staff/pin", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send({ pin: await freePin() });
  });

  app.post("/api/admin/staff", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const parsed = staffBody.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ครบ" });
    }
    try {
      const id = await createStaff(cleanStaff(parsed.data));
      return reply.code(201).send({ id });
    } catch (error) {
      return reply.code(409).send({ error: saveConflict(error) });
    }
  });

  app.patch<{ Params: { id: string } }>(
    "/api/admin/staff/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const parsed = staffBody
        .extend({ isActive: z.boolean().optional() })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง" });
      }

      try {
        const ok = await updateStaff(Number(request.params.id), {
          ...cleanStaff(parsed.data),
          isActive: parsed.data.isActive,
        });
        return ok ? reply.send({ ok: true }) : reply.code(404).send({ error: "ไม่พบบุคลากรคนนี้" });
      } catch (error) {
        return reply.code(409).send({ error: saveConflict(error) });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/admin/staff/:id/line",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const removed = await unlinkStaffAccount(Number(request.params.id));
      return removed > 0
        ? reply.send({ ok: true })
        : reply.code(404).send({ error: "ครูคนนี้ยังไม่ได้ผูกบัญชี LINE" });
    },
  );

  // ── จัดการบัญชีคำ: ชนิดกิจกรรม · หน่วยงาน · ชื่องาน ──────────
  /**
   * เปลี่ยนชื่อรายการทุกใบที่ชื่อเดิมตรงกัน ภายในงานเดียว
   *
   * แยกจาก PATCH /records/:id เพราะเจตนาต่างกัน — อันนั้นแก้ใบเดียว
   * อันนี้คือการทำให้ทั้งงานเรียกชื่อเดียวกัน ซึ่งเป็นงานของหน้าจัดหมวดหมู่
   */
  app.patch<{ Params: { id: string } }>(
    "/api/admin/events/:id/record-titles",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!/^\d+$/.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสไม่ถูกต้อง" });
      }
      const parsed = z
        .object({ from: z.string().min(1), to: z.string().trim().min(1).max(500) })
        .safeParse(request.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: "ชื่อต้องไม่ว่าง" });

      const eventId = Number(request.params.id);
      const changed = await renameRecordTitles({
        eventId,
        from: parsed.data.from,
        to: parsed.data.to,
      });

      /**
       * แก้ชื่อให้ตรงกันแล้วความซ้ำเพิ่งโผล่ — ยุบให้เลยในจังหวะเดียวกัน
       *
       * นี่คือสิ่งที่เจ้าของระบบคาดหวังจากการแก้ชื่อ: สองใบที่ต่างกันแค่จุดเดียว
       * ควรกลายเป็นใบเดียว ไม่ใช่สองใบที่ชื่อเหมือนกัน
       *
       * ลบผ่าน removeRecordWithFile เพื่อให้ไฟล์บน Drive ถูกเก็บตามไปด้วย
       * ลบตรง ๆ ที่ฐานข้อมูลจะทิ้งไฟล์กำพร้าไว้บน Drive ตลอดไป
       */
      let merged = 0;
      for (const id of await duplicateRecordsInEvent(eventId)) {
        const result = await removeRecordWithFile(id);
        if (result.deleted) merged++;
      }

      // ชื่อรายการเป็นชื่อโฟลเดอร์ของใบรางวัลที่ไม่มีงานครอบ ย้ายตามด้วย
      void syncEventFolder(eventId);

      return reply.send({ ok: true, changed, merged });
    },
  );

  app.get("/api/admin/taxonomy", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;

    const query = z
      .object({ q: z.string().max(200).optional() })
      .safeParse(request.query ?? {});
    const search = query.success ? query.data.q : undefined;

    const [kinds, orgs, evts, tagList, orphanRecords] = await Promise.all([
      listKindsWithUse(),
      listOrganizers(),
      listEvents(),
      listTags(),
      /**
       * รายการที่ไม่มีงานครอบ — แสดงต่อท้ายรายชื่องานในแท็บเดียวกัน
       * ชื่อของมันสะกดผิดได้เหมือนกัน แต่เดิมไม่มีที่ไหนให้แก้เลย
       * นอกจากเปิดทีละใบในหน้ารายงาน
       */
      listOrphanRecords({ search, limit: 100 }),
    ]);

    return reply.send({
      kinds,
      organizers: orgs,
      events: evts,
      tags: tagList,
      orphanRecords,
    });
  });

  app.post("/api/admin/kinds", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const parsed = z
      .object({
        recordType: z.enum(RECORD_TYPE_IDS),
        name: z.string().min(1).max(120),
      })
      .safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: "ข้อมูลไม่ถูกต้อง" });
    try {
      const id = await createKind(parsed.data.recordType, parsed.data.name);
      return reply.code(201).send({ id });
    } catch {
      return reply.code(409).send({ error: "มีชนิดชื่อนี้อยู่แล้วในประเภทเดียวกัน" });
    }
  });

  /** แก้ชื่อ/ลบ สำหรับทั้งสามบัญชี — รูปแบบเดียวกันหมด */
  const renamers = {
    kinds: renameKind,
    organizers: renameOrganizer,
    events: renameEvent,
    tags: renameTag,
  } as const;
  const deleters = {
    kinds: deleteKind,
    organizers: deleteOrganizer,
    events: deleteEvent,
    tags: deleteTag,
  } as const;

  app.patch<{ Params: { kind: string; id: string } }>(
    "/api/admin/taxonomy/:kind/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const rename = renamers[request.params.kind as keyof typeof renamers];
      if (!rename) return reply.code(404).send({ error: "ไม่รู้จักบัญชีนี้" });
      if (!/^\d+$/.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสไม่ถูกต้อง" });
      }

      const parsed = z
        .object({
          name: z.string().min(1).max(200),
          // แท็กมีเฉพาะ "ชื่องาน" — ส่งมากับบัญชีอื่นจะถูกเมิน
          tags: z.array(z.string().max(60)).max(20).optional(),
        })
        .safeParse(request.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: "ชื่อต้องไม่ว่าง" });

      const id = Number(request.params.id);
      let result;
      try {
        result = await rename(id, parsed.data.name);
        if (!result.ok) return reply.code(404).send({ error: "ไม่พบรายการ" });
      } catch {
        return reply.code(409).send({ error: "มีชื่อนี้อยู่แล้ว" });
      }

      /**
       * ชื่องานคือชื่อโฟลเดอร์ของหมวดรางวัล เปลี่ยนชื่อครั้งเดียวจึงกระทบไฟล์
       * ของทุกคนในงานนั้นพร้อมกัน — ผสานงานยิ่งชัด เพราะไฟล์ต้องย้ายไปรวมกับ
       * งานปลายทาง ไม่ทำแล้วโฟลเดอร์จะยังเป็นชื่อเก่าอยู่ตลอดไป
       */
      if (request.params.kind === "events" && result.survivorId !== undefined) {
        void syncEventFolder(result.survivorId);
      }

      // ตั้งแท็กหลังเปลี่ยนชื่อสำเร็จแล้วเท่านั้น — ชื่อซ้ำต้องไม่ทิ้งแท็กที่แก้ไว้ครึ่งทาง
      // งานที่เพิ่งถูกผสานหายไปแล้ว จึงไม่ต้องตั้งแท็กให้ id เดิมอีก
      if (request.params.kind === "events" && parsed.data.tags && !result.merged) {
        const saved = await setEventTags(id, parsed.data.tags);
        return reply.send({ ok: true, tags: saved, merged: false, moved: 0 });
      }
      return reply.send({ ok: true, merged: result.merged, moved: result.moved });
    },
  );

  app.delete<{ Params: { kind: string; id: string } }>(
    "/api/admin/taxonomy/:kind/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const remove = deleters[request.params.kind as keyof typeof deleters];
      if (!remove) return reply.code(404).send({ error: "ไม่รู้จักบัญชีนี้" });
      // กันรหัสที่ไม่ใช่ตัวเลขหลุดไปถึง SQL แล้วกลายเป็น NaN → 500
      if (!/^\d+$/.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสไม่ถูกต้อง" });
      }

      const result = await remove(Number(request.params.id));
      return result.ok
        ? reply.send({ ok: true })
        : reply.code(409).send({ error: result.reason });
    },
  );

  app.get("/api/admin/templates", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send(await listTemplates());
  });

  app.patch<{ Params: { key: string } }>(
    "/api/admin/templates/:key",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const { key } = request.params;
      if (!isTemplateKey(key)) {
        return reply.code(404).send({ error: "ไม่รู้จักข้อความนี้" });
      }
      const parsed = z
        .object({
          body: z.string().min(1).max(4000).optional(),
          enabled: z.boolean().optional(),
        })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "ข้อความต้องไม่ว่างและยาวไม่เกิน 4000 ตัวอักษร" });
      }

      if (parsed.data.enabled !== undefined) {
        /**
         * ปิดได้เฉพาะข้อความที่ "ไม่ตอบก็ไม่พัง"
         *
         * ข้อความของการผูกบัญชีหรือผลการอ่านเกียรติบัตร ถ้าเงียบแล้วครูจะไม่รู้
         * ว่าเกิดอะไรขึ้นและไม่มีทางรู้ว่าต้องทำอะไรต่อ — กันไว้ในโค้ด ไม่ใช่
         * แค่ซ่อนปุ่มในหน้าเว็บ เพราะใครก็ยิง API ตรงได้
         */
        if (!canDisableTemplate(key)) {
          return reply.code(400).send({
            error: "ข้อความนี้ปิดไม่ได้ — ครูจะไม่รู้ว่าเกิดอะไรขึ้นและต้องทำอะไรต่อ",
          });
        }
        await setTemplateEnabled(key, parsed.data.enabled, "admin");
      }

      if (parsed.data.body !== undefined) {
        await setTemplate(key, parsed.data.body, "admin");
      }

      return reply.send({ ok: true });
    },
  );

  app.delete<{ Params: { key: string } }>(
    "/api/admin/templates/:key",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const { key } = request.params;
      if (!isTemplateKey(key)) {
        return reply.code(404).send({ error: "ไม่รู้จักข้อความนี้" });
      }
      await resetTemplate(key);
      return reply.send({ ok: true });
    },
  );
}
