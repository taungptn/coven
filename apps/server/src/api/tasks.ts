import { createTaskInputSchema } from "@ai-office/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { DEFAULT_AGENT_ID, getAgent } from "../agents/registry.js";
import {
  addTaskEvent,
  addTaskFile,
  createTask,
  getTaskDetail,
  listTaskFiles,
  listTasks,
  toTaskDTO,
} from "../db/repo.js";
import { enqueueTask } from "../queue/index.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";

interface PendingFile {
  filename: string;
  data: Buffer;
  mimeType: string;
}

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export async function registerTaskRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/tasks", async (request, reply) => {
    const fields: Record<string, string> = {};
    const pendingFiles: PendingFile[] = [];

    if (request.isMultipart()) {
      for await (const part of request.parts()) {
        if (part.type === "file") {
          const data = await part.toBuffer();
          pendingFiles.push({
            filename: part.filename,
            data,
            mimeType: guessMimeType(part.filename, part.mimetype),
          });
        } else if (typeof part.value === "string") {
          fields[part.fieldname] = part.value;
        }
      }
    } else {
      Object.assign(fields, request.body ?? {});
    }

    const parsed = createTaskInputSchema.safeParse(fields);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "ข้อมูลไม่ถูกต้อง",
        issues: parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    const agentId = parsed.data.agentId ?? DEFAULT_AGENT_ID;
    if (!getAgent(agentId)) {
      return reply.code(400).send({ error: `ไม่รู้จัก agent "${agentId}"` });
    }

    const task = await createTask({
      source: parsed.data.source,
      sourceRef: parsed.data.sourceRef ?? null,
      parentTaskId: parsed.data.parentTaskId ?? null,
      agentId,
      input: parsed.data.input,
    });

    await addTaskEvent(task.id, "queued", `รับงานจาก ${parsed.data.source}`);

    for (const file of pendingFiles) {
      const stored = await storeTaskFile(task.id, file.filename, file.data);
      await addTaskFile({
        taskId: task.id,
        filename: stored.filename,
        storagePath: stored.storagePath,
        mimeType: file.mimeType,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
      });
    }

    await enqueueTask(task.id);

    const files = await listTaskFiles(task.id);
    return reply.code(201).send(toTaskDTO(task, files));
  });

  app.get("/api/tasks", async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "query ไม่ถูกต้อง" });
    }
    return reply.send(await listTasks(parsed.data.limit));
  });

  app.get<{ Params: { id: string } }>(
    "/api/tasks/:id",
    async (request, reply) => {
      const task = await getTaskDetail(request.params.id);
      if (!task) {
        return reply.code(404).send({ error: "ไม่พบงานนี้" });
      }
      return reply.send(task);
    },
  );
}
