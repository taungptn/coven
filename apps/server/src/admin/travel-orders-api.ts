import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { recordForUpload, setRecordImage } from "../db/admin.js";
import { setRecordDriveFile } from "../db/records.js";
import { matchStaffByThaiName } from "../db/staff.js";
import {
  createGroupRecords,
  deleteOrder,
  ensureOrder,
  findOrder,
  getOrder,
  listOrders,
  recordsOfOrder,
  removeOrderStaff,
  setOrderStaff,
  updateOrder,
} from "../db/travel-orders.js";
import { notifyAlert } from "../discord/notify.js";
import { uploadRecordImage } from "../integrations/drive/folders.js";
import { discardLocalCopy } from "../records/remove.js";
import { guessMimeType, isImageMime, storeRecordFile } from "../storage/files.js";
import { requireAdmin } from "./auth.js";

/**
 * คำสั่งไปราชการ — API ฝั่งผู้ดูแล
 *
 * แยกไฟล์จาก admin/api.ts เพราะเรื่องนี้มีตรรกะของตัวเองครบชุด (คำสั่ง รายชื่อผู้ไป
 * การสร้างรายการให้ทุกคน) และ admin/api.ts ยาวจนหาอะไรไม่เจออยู่แล้ว
 */

/** วันที่จากฟอร์ม: รับทั้ง วว/ดด/ปปปป และ ปปปป-ดด-วว ทั้ง พ.ศ. และ ค.ศ. */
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
  } else return undefined;

  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const dateField = z
  .string()
  .transform((value) => parseThaiDate(value))
  .refine((value) => value !== undefined, { message: "รูปแบบวันที่ไม่ถูกต้อง" });

const orderFields = z.object({
  title: z.string().trim().max(500).nullish(),
  venue: z.string().trim().max(300).nullish(),
  organizer: z.string().trim().max(300).nullish(),
  startDate: z.union([dateField, z.literal("")]).nullish(),
  endDate: z.union([dateField, z.literal("")]).nullish(),
  note: z.string().trim().max(2000).nullish(),
  isDraft: z.boolean().optional(),
});

const blank = (value: string | null | undefined): string | null =>
  value === "" || value === undefined ? null : value;

export async function registerTravelOrderApi(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/travel-orders", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const query = z.object({ q: z.string().optional() }).safeParse(request.query ?? {});
    return reply.send(await listOrders(query.success ? query.data.q : undefined));
  });

  /** ค้นคำสั่งจากเลขที่+ปี — ฟอร์มเรียกตัวนี้ตอนครูกรอกเลขเสร็จ */
  app.get("/api/admin/travel-orders/lookup", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const query = z
      .object({ no: z.string().min(1), year: z.coerce.number().int().min(2400).max(2700) })
      .safeParse(request.query ?? {});
    if (!query.success) return reply.code(400).send({ error: "ต้องระบุเลขที่และปี" });

    const order = await findOrder(query.data.no, query.data.year);
    // ไม่พบ = ไม่ใช่ความผิดพลาด ฟอร์มจะขึ้นเตือนแล้วให้กรอกเอง
    return reply.send({ found: Boolean(order), order: order ?? null });
  });

  /**
   * บันทึกรายงานไปราชการหนึ่งครั้ง — สร้างรายการให้ทุกคนที่มีชื่อ
   *
   * ทั้งก้อนนี้คือสิ่งที่เกิดขึ้นเมื่อผู้ดูแลกด "บันทึก" ในฟอร์มเพิ่มรายการหมวดอื่นๆ
   */
  app.post("/api/admin/travel-orders/report", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;

    const parsed = z
      .object({
        orderNo: z.string().trim().min(1).max(50),
        orderYear: z.coerce.number().int().min(2400).max(2700),
        kindId: z.coerce.number().int().positive(),
        ownerName: z.string().trim().min(1),
        withNames: z.array(z.string().trim().min(1)).default([]),
      })
      .and(orderFields)
      .safeParse(request.body ?? {});

    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ครบ",
      });
    }
    const data = parsed.data;

    if (!blank(data.startDate)) {
      return reply.code(400).send({ error: "ต้องระบุวันที่เริ่มของคำสั่ง" });
    }

    /** แปลงชื่อที่พิมพ์มาเป็นรหัสครู — ห้ามเดาเมื่อตรงหลายคน เหมือนตอนเพิ่มรายการปกติ */
    const toStaffId = async (typed: string): Promise<number | { error: string }> => {
      const found = await matchStaffByThaiName(typed);
      if (found.length === 0) return { error: `ไม่พบชื่อ "${typed}" ในทะเบียนครู` };
      if (found.length > 1) {
        return {
          error:
            `ชื่อ "${typed}" ตรงกับหลายคน: ` +
            found.slice(0, 5).map((r) => `${r.firstName} ${r.lastName}`).join(" · ") +
            " — พิมพ์ให้ครบกว่านี้",
        };
      }
      return found[0]!.id;
    };

    const ids: number[] = [];
    for (const typed of [data.ownerName, ...data.withNames]) {
      const result = await toStaffId(typed);
      if (typeof result !== "number") return reply.code(400).send(result);
      ids.push(result);
    }

    const fields = {
      title: blank(data.title),
      venue: blank(data.venue),
      organizer: blank(data.organizer),
      startDate: blank(data.startDate),
      endDate: blank(data.endDate),
      note: blank(data.note),
    };

    const order = await ensureOrder({
      orderNo: data.orderNo,
      orderYear: data.orderYear,
      fields: { ...fields, isDraft: true },
    });

    /**
     * คำสั่งที่มีอยู่แล้วก็อัปเดตรายละเอียดตามที่กรอกมาด้วย
     * เพราะผู้ดูแลอาจกำลังเติมข้อมูลให้คำสั่งที่ครูสร้างค้างไว้
     */
    await updateOrder(order.id, fields);
    await setOrderStaff(order.id, [...new Set([...order.staff.map((p) => p.id), ...ids])]);

    const created = await createGroupRecords({
      orderId: order.id,
      kindId: data.kindId,
      staffIds: ids,
      submittedByStaffId: ids[0]!,
    });

    const after = await getOrder(order.id);
    return reply.code(201).send({ orderId: order.id, created, order: after });
  });

  app.patch<{ Params: { id: string } }>(
    "/api/admin/travel-orders/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const parsed = orderFields.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message ?? "ข้อมูลไม่ถูกต้อง",
        });
      }

      const fields = Object.fromEntries(
        Object.entries(parsed.data).map(([key, value]) => [
          key,
          typeof value === "string" ? blank(value) : value,
        ]),
      );

      const ok = await updateOrder(Number(request.params.id), fields);
      return ok
        ? reply.send({ ok: true })
        : reply.code(404).send({ error: "ไม่พบคำสั่งนี้" });
    },
  );

  /** ถอดชื่อคนออกจากคำสั่ง — รายการของคนนั้นถูกลบตามไปด้วย */
  app.delete<{ Params: { id: string; staffId: string } }>(
    "/api/admin/travel-orders/:id/staff/:staffId",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const removed = await removeOrderStaff(
        Number(request.params.id),
        Number(request.params.staffId),
      );
      return reply.send({ ok: true, removedRecords: removed.length });
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/admin/travel-orders/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const ok = await deleteOrder(Number(request.params.id));
      return ok
        ? reply.send({ ok: true })
        : reply.code(404).send({ error: "ไม่พบคำสั่งนี้" });
    },
  );

  /**
   * แนบภาพให้ทุกรายการในคำสั่งเดียวกัน
   *
   * ภาพคำสั่งเป็นใบเดียวกันของทุกคน แต่เก็บสำเนาแยกรายแถว เพราะรายงานและการลบ
   * ทำงานที่ระดับรายการ — ถ้าเก็บที่คำสั่งอย่างเดียว ลบรายการของครูคนหนึ่ง
   * แล้วภาพจะยังโผล่ในรายงานของคนอื่นโดยที่ไม่มีใครสั่ง
   *
   * slot=extra คือปุ่มภาพเสริม (ภาพที่สอง) ไม่ทับภาพหลัก
   */
  app.post<{ Params: { id: string } }>(
    "/api/admin/travel-orders/:id/image",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;

      const query = z
        .object({ slot: z.enum(["main", "extra"]).default("main") })
        .safeParse(request.query ?? {});
      const extra = query.success && query.data.slot === "extra";

      const order = await getOrder(Number(request.params.id));
      if (!order) return reply.code(404).send({ error: "ไม่พบคำสั่งนี้" });

      const upload = await request.file();
      if (!upload) return reply.code(400).send({ error: "ไม่มีไฟล์แนบมา" });

      const mimeType = guessMimeType(upload.filename, upload.mimetype);
      if (!isImageMime(mimeType)) {
        return reply.code(400).send({ error: "รับเฉพาะไฟล์ภาพ" });
      }
      const data = await upload.toBuffer();

      const targets = await recordsOfOrder(order.id);
      let warning: string | undefined;

      for (const recordId of targets) {
        const record = await recordForUpload(recordId);
        if (!record) continue;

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
          }
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          warning = "แนบภาพแล้ว แต่อัปขึ้น Drive ไม่สำเร็จบางรายการ";
          await notifyAlert(
            `⚠️ อัปภาพคำสั่งไปราชการขึ้น Drive ไม่สำเร็จ (record ${record.id.slice(0, 8)}): ${detail}`,
          ).catch(() => undefined);
        }
      }

      return reply.send({ ok: true, attached: targets.length, warning });
    },
  );
}
