import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";

import { registerAdminRoutes } from "../admin/routes.js";
import { config } from "../config.js";
import { registerLineRoutes } from "../line/routes.js";
import { registerReportRoutes } from "../reports/routes.js";
import { registerTeacherRoutes } from "../teacher/routes.js";
import { hasApiKey } from "../model/router.js";
import { registerAgentRoutes } from "./agents.js";
import { allowEmptyJsonBody } from "./json-body.js";
import { registerTaskRoutes } from "./tasks.js";
import { registerUsageRoutes } from "./usage.js";

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: config.logLevel } });

  await app.register(multipart, {
    limits: {
      fileSize: 25 * 1024 * 1024,
      files: 10,
    },
  });

  allowEmptyJsonBody(app);

  app.get("/health", async (_request, reply) =>
    reply.send({
      ok: true,
      anthropicKey: hasApiKey(),
      discord: config.discord.enabled,
      line: config.line.enabled,
      admin: config.admin.enabled,
    }),
  );

  await registerTaskRoutes(app);
  await registerAgentRoutes(app);
  await registerUsageRoutes(app);
  await registerLineRoutes(app);
  await registerAdminRoutes(app);
  await registerTeacherRoutes(app);
  // ทางดาวน์โหลดรายงานอยู่นอกหน้าครู — เปิดจากคอมที่ไม่มีคุกกี้ของ LIFF ได้
  await registerReportRoutes(app);

  return app;
}
