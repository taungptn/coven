import { createReadStream } from "node:fs";

import type { FastifyInstance } from "fastify";

import { findReport, sweepExpiredReports } from "./store.js";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** กวาดไฟล์หมดอายุทุกหกชั่วโมง — ถี่พอที่ดิสก์จะไม่บวม ห่างพอที่จะไม่กวนอะไร */
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * ทางดาวน์โหลดรายงาน — **เปิดสาธารณะโดยตั้งใจ**
 *
 * ครูกดจากลิงก์ในแชท LINE แล้วเปิดในเบราว์เซอร์ของเครื่อง ซึ่งไม่มีคุกกี้ของ
 * หน้าครูติดไปด้วย และจุดประสงค์คือให้เปิดจากคอมหรือส่งต่อให้หัวหน้ากลุ่มสาระได้
 * ความปลอดภัยจึงอยู่ที่โทเคนสุ่มที่เดาไม่ได้ กับอายุ ๒๔ ชั่วโมง ไม่ใช่การล็อกอิน
 */
export async function registerReportRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { token: string } }>("/report/:token", async (request, reply) => {
    const token = request.params.token;
    // จำกัดรูปแบบก่อนแตะฐานข้อมูล — โทเคนของเราเป็น base64url ยาวคงที่
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
      return reply.code(404).type("text/plain; charset=utf-8").send("ไม่พบไฟล์นี้");
    }

    const found = await findReport(token);
    if (!found) {
      return reply
        .code(404)
        .type("text/plain; charset=utf-8")
        .header("x-robots-tag", "noindex, nofollow")
        .send("ลิงก์นี้หมดอายุแล้ว หรือไม่มีไฟล์นี้ในระบบ\nกดสร้างรายงานใหม่ได้จากเมนูในไลน์");
    }

    /**
     * ชื่อไฟล์ภาษาไทยต้องส่งด้วย filename* (RFC 5987) ไม่ใช่ filename เฉย ๆ
     * เบราว์เซอร์ที่เจอตัวอักษรนอก ASCII ในช่อง filename จะทิ้งชื่อทั้งชื่อ
     * แล้วตั้งชื่อไฟล์ตาม URL แทน ซึ่งกลายเป็นโทเคนสุ่มที่ไม่มีความหมาย
     */
    const encoded = encodeURIComponent(found.filename);
    return reply
      .type(DOCX_MIME)
      .header("content-disposition", `attachment; filename*=UTF-8''${encoded}`)
      .header("x-robots-tag", "noindex, nofollow")
      .send(createReadStream(found.storagePath));
  });

  /**
   * กวาดของหมดอายุเป็นระยะ ไม่ใช่ตอนมีคนกดขอ
   *
   * ผูกกับการกดขอเมื่อไหร่ ไฟล์จะค้างตลอดช่วงที่ไม่มีใครใช้ระบบ ซึ่งคือช่วงปิดเทอม
   * ที่ยาวที่สุดพอดี — unref เพื่อไม่ให้ตัวจับเวลาค้างตอนปิดเซิร์ฟเวอร์
   */
  const timer = setInterval(() => {
    void sweepExpiredReports()
      .then((removed) => {
        if (removed > 0) console.log(`[report] ลบรายงานหมดอายุ ${removed} ไฟล์`);
      })
      .catch((error: unknown) => console.error("[report] กวาดรายงานหมดอายุไม่สำเร็จ:", error));
  }, SWEEP_EVERY_MS);
  timer.unref();

  app.addHook("onClose", async () => clearInterval(timer));
}
