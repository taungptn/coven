import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { getUsageSummary } from "../db/repo.js";

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

export async function registerUsageRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/usage", async (request, reply) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "query ไม่ถูกต้อง" });
    }

    const rows = await getUsageSummary(parsed.data.days);
    const totalCostUsd = rows.reduce((sum, row) => sum + row.costUsd, 0);

    return reply.send({
      days: parsed.data.days,
      totalCostUsd: Number(totalCostUsd.toFixed(6)),
      breakdown: rows,
    });
  });
}
