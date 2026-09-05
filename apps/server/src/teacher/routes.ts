import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FastifyInstance } from "fastify";

import { config } from "../config.js";
import { registerTeacherApi } from "./api.js";
import { teacherHtml } from "./page.js";

/**
 * หน้าครูที่ /liff/development — เปิดจากปุ่ม "ตรวจสอบแก้ไขรายงาน" บนเมนูลัดของ LINE
 *
 * ไม่ตั้ง LIFF_ID/LINE_LOGIN_CHANNEL_ID = ไม่ลงทะเบียน route เลย ไม่ใช่แค่ซ่อน
 * (ยกเว้นตั้ง TEACHER_DEV_STAFF_ID ไว้ทดสอบบนเครื่องตัวเอง)
 */
export async function registerTeacherRoutes(app: FastifyInstance): Promise<void> {
  const devLogin = config.teacher.devStaffId !== undefined;

  if (!config.teacher.enabled && !devLogin) {
    console.log("[teacher] ปิดหน้าครูอยู่ (ยังไม่ได้ตั้ง LIFF_ID / LINE_LOGIN_CHANNEL_ID)");
    return;
  }

  if (devLogin) {
    console.warn(
      `[teacher] ⚠ เปิดทางเข้าแบบ dev อยู่ — ใครเปิดหน้าครูก็กลายเป็น staff ${config.teacher.devStaffId} ทันที\n` +
        "          ห้ามตั้ง TEACHER_DEV_STAFF_ID บนเซิร์ฟเวอร์จริง",
    );
  }

  await registerTeacherApi(app);

  /**
   * หน้าน้องมุดสังบนหัวหน้าเว็บ — ใช้ไฟล์เดียวกับที่หน้า dashboard ใช้
   * เสิร์ฟเองที่นี่แทนการชี้ไป /admin/avatar/* เพราะหน้าครูต้องไม่พังตามเมื่อปิดหน้า dashboard
   */
  const avatar = await readFile(
    join(dirname(fileURLToPath(import.meta.url)), "../admin/avatars/moodsan.png"),
  );
  app.get("/liff/moodsan.png", async (_request, reply) =>
    reply
      .type("image/png")
      .header("cache-control", "public, max-age=86400")
      .send(avatar),
  );

  const page = teacherHtml();

  /**
   * ที่อยู่ของหน้านี้ต้องตรงกับ Endpoint URL ที่ตั้งไว้ในหน้า console ของ LIFF app
   * โค้ดเปลี่ยนฝั่งนั้นให้เองไม่ได้ — ย้าย path เมื่อไหร่ ต้องไปแก้ใน console ด้วยเสมอ
   * ไม่งั้นครูทั้งโรงเรียนกดปุ่มบนเมนูแล้วเจอ 404
   */
  const PAGE_PATHS = ["/liff/development"];

  for (const path of PAGE_PATHS) {
    /**
     * noindex — หน้านี้เปิดสาธารณะเพราะ LIFF ต้องโหลดได้ก่อนยืนยันตัวตน
     * ไม่มีข้อมูลครูอยู่ในหน้า (ข้อมูลมาจาก /api/me/* ซึ่งต้องมีคุกกี้) แต่ไม่มีเหตุผลให้
     * โผล่ในผลค้นหาของใครเลย และเมื่อโผล่แล้วเอาออกจาก index ยากกว่าการกันไว้แต่แรกมาก
     */
    app.get(path, async (_request, reply) =>
      reply
        .type("text/html; charset=utf-8")
        .header("x-robots-tag", "noindex, nofollow")
        .send(page),
    );
  }

  console.log(`[teacher] เปิดหน้าครูที่ ${PAGE_PATHS.join(" และ ")}`);
}
