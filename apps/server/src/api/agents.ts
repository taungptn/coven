import type { AgentDTO } from "@ai-office/shared";
import type { FastifyInstance } from "fastify";

import { listAgents } from "../agents/registry.js";

export async function registerAgentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/agents", async (_request, reply) => {
    const agents: AgentDTO[] = listAgents().map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description,
      model: agent.model,
      effort: agent.effort ?? null,
      tools: [...agent.allowedTools],
    }));
    return reply.send(agents);
  });
}
