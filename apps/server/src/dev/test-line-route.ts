/**
 * ตรวจ route /webhook/line โดยไม่ต้องมีฐานข้อมูล ไม่ต้องมีบัญชี LINE และไม่ต้อง deploy
 *
 * ใช้ app.inject ของ Fastify ยิงเข้า route ตรง ๆ จึงได้ทดสอบทั้งการตรวจลายเซ็นจริง
 * และพิสูจน์ว่า content-type parser ของ LINE ไม่ไปพัง POST /api/tasks
 *
 *   LINE_CHANNEL_SECRET=testsecret LINE_CHANNEL_ACCESS_TOKEN=testtoken \
 *     pnpm --filter @ai-office/server exec tsx src/dev/test-line-route.ts
 */
import { createHmac } from "node:crypto";

import multipart from "@fastify/multipart";
import Fastify from "fastify";

import { registerTaskRoutes } from "../api/tasks.js";
import { config } from "../config.js";
import { registerLineRoutes } from "../line/routes.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];

function expectStatus(name: string, want: number, got: number): void {
  results.push({ name, ok: want === got, detail: `ต้องการ ${want} ได้ ${got}` });
}

async function main(): Promise<void> {
  const secret = config.line.channelSecret;
  if (!secret) {
    console.error(
      "ต้องตั้ง LINE_CHANNEL_SECRET (ใน .env หรือหน้าคำสั่ง) ก่อนรันสคริปต์นี้",
    );
    process.exitCode = 1;
    return;
  }

  const app = Fastify({ logger: false });
  // ลงทะเบียนแบบเดียวกับ buildServer เพื่อให้เงื่อนไขเหมือนของจริง
  await app.register(multipart, {
    limits: { fileSize: 25 * 1024 * 1024, files: 10 },
  });
  await registerTaskRoutes(app);
  await registerLineRoutes(app);

  const sign = (raw: Buffer): string =>
    createHmac("sha256", secret).update(raw).digest("base64");

  const post = async (
    payload: unknown,
    signature?: string,
  ): Promise<{ statusCode: number; body: string }> => {
    const raw = Buffer.from(JSON.stringify(payload), "utf8");
    return app.inject({
      method: "POST",
      url: "/webhook/line",
      headers: {
        "content-type": "application/json",
        "x-line-signature": signature ?? sign(raw),
      },
      payload: raw,
    });
  };

  // ปุ่ม Verify ในหน้า console ส่ง events ว่างมาพร้อมลายเซ็นถูกต้อง
  expectStatus("Verify ping (events ว่าง)", 200, (await post({ events: [] })).statusCode);

  const event = {
    type: "message",
    replyToken: "a".repeat(32),
    source: { type: "user", userId: "Udev01" },
    timestamp: Date.now(),
    deliveryContext: { isRedelivery: false },
    message: { id: "1", type: "text", text: "สวัสดี" },
  };
  expectStatus("ข้อความปกติ", 200, (await post({ events: [event] })).statusCode);
  expectStatus("ลายเซ็นผิด", 401, (await post({ events: [event] }, "ZmFrZQ==")).statusCode);

  {
    const raw = Buffer.from(JSON.stringify({ events: [] }), "utf8");
    const r = await app.inject({
      method: "POST",
      url: "/webhook/line",
      headers: { "content-type": "application/json" },
      payload: raw,
    });
    expectStatus("ไม่มีหัว x-line-signature", 401, r.statusCode);
  }

  {
    const raw = Buffer.from("{ไม่ใช่ json", "utf8");
    const r = await app.inject({
      method: "POST",
      url: "/webhook/line",
      headers: {
        "content-type": "application/json",
        "x-line-signature": sign(raw),
      },
      payload: raw,
    });
    expectStatus("JSON เสีย (ลายเซ็นถูก)", 400, r.statusCode);
  }

  expectStatus(
    "GET /webhook/line ไม่มี",
    404,
    (await app.inject({ method: "GET", url: "/webhook/line" })).statusCode,
  );

  // ข้อสำคัญที่สุด — parser ของ LINE ต้องอยู่แค่ใน scope ของตัวเอง
  {
    const r = await app.inject({
      method: "POST",
      url: "/api/tasks",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ input: "" }), // input ว่าง = ต้องโดน zod ตีกลับ 400
    });
    results.push({
      name: "POST /api/tasks ยัง parse JSON ได้",
      ok: r.statusCode === 400 && r.body.includes("ข้อมูลไม่ถูกต้อง"),
      detail: `ได้ ${r.statusCode}: ${r.body.slice(0, 60)}`,
    });
  }

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;

  await app.close();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
