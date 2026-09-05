import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FastifyInstance } from "fastify";

import { config } from "../config.js";
import { registerAdminApi } from "./api.js";
import { ADMIN_HTML } from "./page.js";

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  // ไม่ตั้งรหัสผ่าน = ไม่ลงทะเบียน route เลย ไม่ใช่แค่ซ่อน
  if (!config.admin.enabled) {
    console.log("[admin] ปิดหน้า dashboard อยู่ (ยังไม่ได้ตั้ง ADMIN_PASSWORD)");
    return;
  }

  await registerAdminApi(app);

  /**
   * หน้าเดียวจบ ตัวหน้าเว็บเองไม่ต้องล็อกอินก็โหลดได้ (ในนั้นไม่มีข้อมูลอะไร)
   * ข้อมูลทั้งหมดมาจาก /api/admin/* ซึ่งด่านตรวจอยู่ที่นั่น
   *
   * ส่ง HTML ก้อนเดียวกันให้ทุกเส้นทางใต้ /admin เพราะหน้าเว็บเลือกเองว่าจะวาดอะไร
   * จาก path — ทำให้รีเฟรชแล้วอยู่หน้าเดิม ปุ่มย้อนกลับใช้ได้ และคัดลอกลิงก์
   * ของหน้าที่กำลังดูส่งต่อได้ ซึ่งเป็นสามอย่างที่หน้าเดียวแบบไม่มี URL ทำไม่ได้
   */
  const sendPage = async (
    _request: unknown,
    reply: { type: (v: string) => { send: (b: string) => unknown } },
  ): Promise<unknown> =>
    reply.type("text/html; charset=utf-8").send(ADMIN_HTML);

  /**
   * รูปประจำตัวเอเจ้นท์ — ไฟล์นิ่ง ตั้งชื่อตาม id ของเอเจ้นท์
   *
   * ต้องลงทะเบียนก่อน /admin/* ไม่งั้นตัวจับทุกอย่างจะกลืนไปเสิร์ฟ HTML แทน
   * ไม่ต้องล็อกอิน เพราะเป็นรูปการ์ตูน ไม่มีข้อมูลอะไรในนั้น
   */
  const avatarDir = join(dirname(fileURLToPath(import.meta.url)), "avatars");
  app.get<{ Params: { file: string } }>(
    "/admin/avatar/:file",
    async (request, reply) => {
      // กัน path traversal — รับเฉพาะชื่อไฟล์ที่หน้าตาเป็นชื่อ agent จริง ๆ
      if (!/^[a-z0-9-]{1,40}\.png$/.test(request.params.file)) {
        return reply.code(404).send();
      }
      try {
        const body = await readFile(join(avatarDir, request.params.file));
        return reply
          .type("image/png")
          .header("cache-control", "public, max-age=86400")
          .send(body);
      } catch {
        return reply.code(404).send();
      }
    },
  );

  app.get("/admin", sendPage);
  app.get("/admin/*", sendPage);

  console.log("[admin] เปิดหน้า dashboard ที่ /admin");
}
