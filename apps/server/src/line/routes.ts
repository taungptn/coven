import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { config } from "../config.js";
import { handleLineEvents } from "./handlers.js";
import { verifyLineSignature } from "./signature.js";
import type { LineWebhookBody } from "./types.js";

export async function registerLineRoutes(app: FastifyInstance): Promise<void> {
  await app.register(async (scope) => {
    // ต้องได้ body ดิบไบต์ต่อไบต์ เพราะลายเซ็นของ LINE คำนวณจากตัวนี้
    // ถ้าปล่อยให้ Fastify parse ก่อน ไบต์เดิมหายไปแล้ว ตรวจลายเซ็นไม่ได้อีก
    //
    // ครอบด้วย plugin ย่อยเพื่อให้ parser มีผลเฉพาะ route นี้
    // ถ้าใส่ที่ instance หลักจะไปพัง POST /api/tasks ที่ต้องการ JSON ที่ parse แล้ว
    // ถอดตัวแยกที่สืบทอดมาจาก instance แม่ก่อน
    // ตัวแยกมาตรฐานทับได้ แต่ตัวที่ตั้งเองทับไม่ได้ — จะได้ FST_ERR_CTP_ALREADY_PRESENT
    // แล้วแอปทั้งตัวบูตไม่ขึ้น (เคยทำ production ล่มมาแล้วจากจุดนี้)
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_request, body, done) => {
        done(null, body);
      },
    );

    scope.post("/webhook/line", handleWebhook);
  });
}

async function handleWebhook(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const { enabled, channelSecret } = config.line;
  if (!enabled || !channelSecret) {
    return reply.code(503).send("line not configured");
  }

  const raw = request.body;
  if (!Buffer.isBuffer(raw)) {
    return reply.code(400).send("expected raw body");
  }

  const signature = request.headers["x-line-signature"];
  if (
    typeof signature !== "string" ||
    !verifyLineSignature(raw, signature, channelSecret)
  ) {
    // ลายเซ็นไม่ผ่าน = ไม่ใช่ LINE ตัวจริง อย่าประมวลผลอะไรทั้งสิ้น
    request.log.warn("[line] ลายเซ็นไม่ถูกต้อง ปฏิเสธคำขอ");
    return reply.code(401).send("bad signature");
  }

  let body: LineWebhookBody;
  try {
    body = JSON.parse(raw.toString("utf8")) as LineWebhookBody;
  } catch {
    return reply.code(400).send("bad json");
  }

  // ประมวลผลทีหลัง ตอบ 200 ก่อนเสมอ
  // LINE รอแค่ราว ๑ วินาที และจะปิด webhook ให้เองถ้าช้าบ่อย ๆ
  // (ปุ่ม Verify ส่ง events ว่างมา ต้องผ่านตรงนี้ได้ด้วย)
  void handleLineEvents(body.events ?? []).catch((error: unknown) => {
    console.error("[line] จัดการ event ล้มเหลว:", error);
  });

  return reply.code(200).send("OK");
}
