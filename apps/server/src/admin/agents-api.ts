import type { FastifyInstance } from "fastify";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getAgent, getBaseAgent, listAgents } from "../agents/registry.js";
import { isEditableSkill, loadSkill, readSkillFile } from "../agents/skills.js";
import { listDiscordChannels } from "../discord/bot.js";
import {
  closeProject,
  deleteProject,
  listProjectNotes,
  listProjects,
  reopenProject,
} from "../db/projects.js";
import { buildSystemPrompt, runAgent } from "../agents/runtime.js";
import {
  checkAgentConfig,
  diffFromBase,
  getOverride,
  getSkillOverride,
  listAgentVersions,
  resetSkillOverride,
  revertAgentVersion,
  saveAgentOverride,
  setSkillOverride,
  type AgentPatch,
} from "../db/agent-config.js";
import { db } from "../db/client.js";
import {
  addNote,
  approveNote,
  attachableNotes,
  countPendingNotes,
  deleteNote,
  listNotes,
  updateNote,
} from "../db/memory.js";
import {
  createTask,
  markTaskDone,
  markTaskFailed,
  markTaskRunning,
} from "../db/repo.js";
import {
  listRoutes,
  resetRoute,
  setRoute,
} from "../db/routes.js";
import { modelUsage, tasks } from "../db/schema.js";
import {
  getWorkGroup,
  listBoardNotes,
  setGroupBudget,
} from "../db/work.js";
import { modelPrice } from "../model/pricing.js";
import { supportsEffort } from "../model/router.js";
import { TOOL_INFO, TOOL_NAMES } from "../tools/types.js";
import { requireAdmin } from "./auth.js";

/**
 * หน้าจัดการเอเจ้นท์ — API
 *
 * หลักการเดียวกับ "ข้อความตอบกลับ": ค่าเริ่มต้นอยู่ในโค้ด · ค่าที่แก้อยู่ในฐานข้อมูล ·
 * หน้าเว็บแก้ทับ · "คืนค่าเดิม" = ลบแถวทิ้ง (ใช้ได้ทั้งไฟล์นิยามเอเจ้นท์และไฟล์สกิล)
 *
 * แยกไฟล์จาก admin/api.ts ตามแบบ travel-orders-api.ts เพราะเรื่องนี้มีตรรกะครบชุด
 * ของตัวเอง (เวอร์ชัน · การเตือนค่าขัดกัน · การทดลองสั่งงาน)
 */

/**
 * โมเดลที่เลือกได้จากหน้าเว็บ — ไม่เปิดให้พิมพ์ชื่อเอง
 *
 * ชื่อโมเดลที่พิมพ์ผิดไม่ฟ้องตอนบันทึก แต่ทำให้งานล้มทุกใบหลังจากนั้น
 * ราคาอ่านจาก model/pricing.ts ที่เดียว จะได้ไม่มีตัวเลขสองชุดที่ไม่ตรงกัน
 */
const MODEL_CHOICES = [
  { id: "claude-opus-5", label: "Opus 5", note: "ฉลาดที่สุด ใช้กับงานที่คุณภาพสำคัญ" },
  { id: "claude-sonnet-5", label: "Sonnet 5", note: "กลาง ๆ" },
  { id: "claude-haiku-4-5", label: "Haiku 4.5", note: "เร็วและถูก แต่ไม่รองรับ effort" },
].map((choice) => ({
  ...choice,
  ...modelPrice(choice.id),
  effortSupported: supportsEffort(choice.id),
}));

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const patchSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  description: z.string().min(1).max(400).optional(),
  systemPrompt: z.string().min(1).max(8000).optional(),
  allowedTools: z.array(z.enum(TOOL_NAMES)).max(TOOL_NAMES.length).optional(),
  model: z.string().min(1).optional(),
  effort: z.enum(EFFORTS).nullable().optional(),
  maxTokens: z.number().int().min(256).max(64000).optional(),
  historyLimit: z.number().int().min(0).max(50).nullable().optional(),
  attachFiles: z.boolean().optional(),
  memory: z.boolean().optional(),
});

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerAgentAdminApi(app: FastifyInstance): Promise<void> {
  /** รายชื่อเอเจ้นท์พร้อมสิ่งที่ต้องเห็นตั้งแต่หน้ารายการ */
  app.get("/api/admin/agents", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const pending = new Map(
      (await countPendingNotes()).map((row) => [row.agentId, row.n]),
    );
    return reply.send(
      listAgents().map((agent) => ({
        id: agent.id,
        name: agent.name,
        nameEn: agent.nameEn ?? null,
        description: agent.description,
        model: agent.model,
        effort: agent.effort ?? null,
        tools: agent.allowedTools.length,
        memory: agent.memory === true,
        edited: Boolean(getOverride(agent.id)),
        pendingNotes: pending.get(agent.id) ?? 0,
      })),
    );
  });

  /** ทุกอย่างของเอเจ้นท์ตัวเดียว — หน้าจัดการโหลดครั้งเดียวจบ */
  app.get<{ Params: { id: string } }>(
    "/api/admin/agents/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const agent = getAgent(request.params.id);
      const base = getBaseAgent(request.params.id);
      if (!agent || !base) {
        return reply.code(404).send({ error: "ไม่พบเอเจ้นท์นี้" });
      }

      // หนึ่งเอเจ้นท์หนึ่งสกิล — หน้าจัดการจึงเห็นเฉพาะโฟลเดอร์ของตัวเอง
      const loaded = await loadSkill(agent.skill).catch(() => undefined);
      const skill = {
        name: agent.skill,
        description: loaded?.description ?? "",
        body: loaded?.files[0]?.text ?? "",
        // ของที่แนบท้าย — แก้จากหน้านี้ไม่ได้ (ไฟล์ในโฟลเดอร์แก้ผ่าน git · db:* แก้ที่ต้นทางในฐาน)
        attached: (loaded?.files ?? []).slice(1).map((file) => ({
          path: file.path,
          text: file.text,
          chars: file.text.length,
        })),
        isDefault: getSkillOverride(agent.skill) === undefined,
      };

      const warnings = checkAgentConfig(
        agent,
        (loaded?.files ?? []).map((file) => file.text).join("\n"),
      );

      const [versions, notes, recent, spend] = await Promise.all([
        listAgentVersions(agent.id),
        listNotes(agent.id),
        db
          .select({
            id: tasks.id,
            input: tasks.input,
            status: tasks.status,
            result: tasks.result,
            error: tasks.error,
            createdAt: tasks.createdAt,
          })
          .from(tasks)
          .where(eq(tasks.agentId, agent.id))
          .orderBy(desc(tasks.createdAt))
          .limit(15),
        db
          .select({
            calls: sql<number>`count(*)::int`,
            cost: sql<string>`coalesce(sum(${modelUsage.costUsd}), 0)`,
            inputTokens: sql<number>`coalesce(sum(${modelUsage.inputTokens}), 0)::int`,
            outputTokens: sql<number>`coalesce(sum(${modelUsage.outputTokens}), 0)::int`,
          })
          .from(modelUsage)
          .where(eq(modelUsage.agentId, agent.id)),
      ]);

      const money = spend[0];
      const calls = money?.calls ?? 0;

      return reply.send({
        agent: {
          id: agent.id,
          name: agent.name,
          nameEn: agent.nameEn ?? null,
          description: agent.description,
          systemPrompt: agent.systemPrompt,
          skill: agent.skill,
          allowedTools: agent.allowedTools,
          model: agent.model,
          effort: agent.effort ?? null,
          maxTokens: agent.maxTokens ?? 16000,
          historyLimit: agent.historyLimit ?? null,
          attachFiles: agent.attachFiles !== false,
          memory: agent.memory === true,
          internalOnly: agent.internalOnly === true,
        },
        base: {
          name: base.name,
          description: base.description,
          systemPrompt: base.systemPrompt,
          skill: base.skill,
          allowedTools: base.allowedTools,
          model: base.model,
          effort: base.effort ?? null,
          maxTokens: base.maxTokens ?? 16000,
          historyLimit: base.historyLimit ?? null,
          attachFiles: base.attachFiles !== false,
          memory: base.memory === true,
        },
        edited: Boolean(getOverride(agent.id)),
        skill,
        tools: TOOL_NAMES.map((name) => ({
          name,
          label: TOOL_INFO[name].label,
          writes: TOOL_INFO[name].writes,
          on: agent.allowedTools.includes(name),
        })),
        models: MODEL_CHOICES,
        effortSupported: supportsEffort(agent.model),
        warnings,
        versions: versions.map((row) => ({
          id: row.id,
          note: row.note,
          fields: row.fields,
          createdAt: row.createdAt.toISOString(),
        })),
        notes: notes.map((row) => ({
          id: row.id,
          status: row.status,
          title: row.title,
          body: row.body,
          pinned: row.pinned,
          // มาจากงานจริง = เอเจ้นท์จดเอง · ไม่มี = เจ้าของระบบพิมพ์เข้าไป
          // แยกให้เห็นเพราะสองอย่างนี้ควรอ่านด้วยสายตาคนละแบบตอนตรวจ
          fromWork: row.sourceTaskId !== null,
          createdAt: row.createdAt.toISOString(),
        })),
        attachedNoteCount: agent.memory
          ? (await attachableNotes(agent.id)).length
          : 0,
        recent: recent.map((row) => ({
          ...row,
          createdAt: row.createdAt.toISOString(),
        })),
        usage: {
          calls,
          costUsd: Number(money?.cost ?? 0),
          avgCostUsd: calls > 0 ? Number(money?.cost ?? 0) / calls : 0,
          inputTokens: money?.inputTokens ?? 0,
          outputTokens: money?.outputTokens ?? 0,
        },
      });
    },
  );

  /** บันทึกค่าที่แก้ — เก็บเฉพาะส่วนที่ต่างจากโค้ด และจดเป็นเวอร์ชันทุกครั้ง */
  app.patch<{ Params: { id: string } }>(
    "/api/admin/agents/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const base = getBaseAgent(request.params.id);
      if (!base) return reply.code(404).send({ error: "ไม่พบเอเจ้นท์นี้" });

      const parsed = patchSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: parsed.error.issues[0]?.message ?? "ค่าไม่ถูกต้อง" });
      }

      const patch = parsed.data as AgentPatch;

      /**
       * effort ที่โมเดลไม่รองรับทำให้ทั้งคำขอได้ 400 (เช่น haiku)
       * ตัดทิ้งให้เลยแทนที่จะปล่อยพัง — และบอกให้รู้ว่าตัดไปแล้ว
       */
      const model = patch.model ?? base.model;
      let dropped = false;
      if (!supportsEffort(model) && (patch.effort ?? base.effort)) {
        patch.effort = null;
        dropped = true;
      }

      const fields = diffFromBase(base, {
        ...(getOverride(base.id) ?? {}),
        ...patch,
      });
      await saveAgentOverride(
        base.id,
        fields,
        typeof request.body === "object" && request.body !== null
          ? Object.keys(request.body).join(", ")
          : "แก้จากหน้า dashboard",
      );

      return reply.send({
        ok: true,
        droppedEffort: dropped,
        edited: Object.keys(fields).length > 0,
      });
    },
  );

  /** คืนค่าเดิมทั้งตัว = ลบแถวที่แก้ไว้ทิ้ง (ประวัติยังอยู่ ย้อนกลับมาได้) */
  app.delete<{ Params: { id: string } }>(
    "/api/admin/agents/:id/override",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!getBaseAgent(request.params.id)) {
        return reply.code(404).send({ error: "ไม่พบเอเจ้นท์นี้" });
      }
      await saveAgentOverride(request.params.id, {}, "คืนค่าเดิมทั้งหมด");
      return reply.send({ ok: true });
    },
  );

  /** ย้อนกลับไปเวอร์ชันหนึ่งคลิกเดียว */
  app.post<{ Params: { id: string; versionId: string } }>(
    "/api/admin/agents/:id/revert/:versionId",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.versionId)) {
        return reply.code(400).send({ error: "รหัสเวอร์ชันไม่ถูกต้อง" });
      }
      const ok = await revertAgentVersion(
        request.params.id,
        request.params.versionId,
      );
      if (!ok) return reply.code(404).send({ error: "ไม่พบเวอร์ชันนี้" });
      return reply.send({ ok: true });
    },
  );

  // ── สกิล ────────────────────────────────────────────────────────────

  app.patch<{ Params: { name: string } }>(
    "/api/admin/skills/:name",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const parsed = z
        .object({ body: z.string().min(1).max(60000) })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "เนื้อสกิลว่างไม่ได้" });
      }
      // แก้ได้เฉพาะไฟล์ที่มีเอเจ้นท์ใช้อยู่จริง — กันการสร้างแถวลอยในตาราง
      if (!isEditableSkill(request.params.name)) {
        return reply.code(404).send({ error: "ไม่พบสกิลนี้" });
      }
      await setSkillOverride(request.params.name, parsed.data.body);
      return reply.send({ ok: true });
    },
  );

  /** คืนค่าจากไฟล์ */
  app.delete<{ Params: { name: string } }>(
    "/api/admin/skills/:name",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!isEditableSkill(request.params.name)) {
        return reply.code(404).send({ error: "ไม่พบสกิลนี้" });
      }
      await resetSkillOverride(request.params.name);
      return reply.send({
        ok: true,
        body: await readSkillFile(request.params.name).catch(() => ""),
      });
    },
  );

  // ── ความจำรายตัว ────────────────────────────────────────────────────

  app.post<{ Params: { id: string } }>(
    "/api/admin/agents/:id/notes",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!getBaseAgent(request.params.id)) {
        return reply.code(404).send({ error: "ไม่พบเอเจ้นท์นี้" });
      }
      const parsed = z
        .object({ title: z.string().min(1).max(200), body: z.string().min(1).max(4000) })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "ต้องมีทั้งหัวข้อและเนื้อความ" });
      }
      // เจ้าของระบบเขียนเอง = อนุมัติแล้วในตัว ไม่ต้องรออนุมัติตัวเอง
      const note = await addNote({
        agentId: request.params.id,
        title: parsed.data.title,
        body: parsed.data.body,
        status: "approved",
      });
      return reply.send({ ok: true, id: note.id });
    },
  );

  app.patch<{ Params: { noteId: string } }>(
    "/api/admin/notes/:noteId",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.noteId)) {
        return reply.code(400).send({ error: "รหัสโน้ตไม่ถูกต้อง" });
      }
      const parsed = z
        .object({
          title: z.string().min(1).max(200).optional(),
          body: z.string().min(1).max(4000).optional(),
          pinned: z.boolean().optional(),
          status: z.enum(["pending", "approved", "archived"]).optional(),
        })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "ค่าไม่ถูกต้อง" });
      }
      const row = await updateNote(request.params.noteId, parsed.data);
      if (!row) return reply.code(404).send({ error: "ไม่พบโน้ตนี้" });
      return reply.send({ ok: true });
    },
  );

  app.post<{ Params: { noteId: string } }>(
    "/api/admin/notes/:noteId/approve",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.noteId)) {
        return reply.code(400).send({ error: "รหัสโน้ตไม่ถูกต้อง" });
      }
      const row = await approveNote(request.params.noteId);
      if (!row) return reply.code(404).send({ error: "ไม่พบโน้ตนี้" });
      return reply.send({ ok: true });
    },
  );

  app.delete<{ Params: { noteId: string } }>(
    "/api/admin/notes/:noteId",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.noteId)) {
        return reply.code(400).send({ error: "รหัสโน้ตไม่ถูกต้อง" });
      }
      if (!(await deleteNote(request.params.noteId))) {
        return reply.code(404).send({ error: "ไม่พบโน้ตนี้" });
      }
      return reply.code(204).send();
    },
  );

  // ── ทดลองสั่งงาน แล้วเทียบผลเก่า-ใหม่ ────────────────────────────────

  /**
   * สั่งงานทดลองด้วยค่าปัจจุบัน — **เรียกโมเดลจริงและเสียเงินจริง**
   *
   * รับ taskId ของงานเก่าได้ เพื่อสั่งด้วยโจทย์เดิมแล้วเทียบผลเก่ากับผลใหม่
   * ซึ่งเป็นความหมายจริงของคำว่า optimize — ไม่งั้นการแก้ prompt คือการเดา
   * ว่าดีขึ้นหรือแย่ลง โดยไม่มีอะไรให้เทียบเลย
   *
   * งานทดลองไม่ส่งผลไปช่องทางไหน (sourceRef ว่าง) จึงไม่มีข้อความหลุดไปหาครู
   */
  app.post<{ Params: { id: string } }>(
    "/api/admin/agents/:id/try",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const agent = getAgent(request.params.id);
      if (!agent) return reply.code(404).send({ error: "ไม่พบเอเจ้นท์นี้" });

      const parsed = z
        .object({
          input: z.string().min(1).max(4000).optional(),
          taskId: z.string().optional(),
        })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "ค่าไม่ถูกต้อง" });
      }

      let input = parsed.data.input;
      let previous: { id: string; result: string | null } | undefined;

      if (parsed.data.taskId) {
        if (!UUID.test(parsed.data.taskId)) {
          return reply.code(400).send({ error: "รหัสงานไม่ถูกต้อง" });
        }
        const [old] = await db
          .select({ input: tasks.input, result: tasks.result, id: tasks.id })
          .from(tasks)
          .where(eq(tasks.id, parsed.data.taskId));
        if (!old) return reply.code(404).send({ error: "ไม่พบงานเก่านี้" });
        input = old.input;
        previous = { id: old.id, result: old.result };
      }

      if (!input) {
        return reply.code(400).send({ error: "ต้องมีโจทย์ หรือรหัสงานเก่า" });
      }

      const task = await createTask({
        source: "api",
        agentId: agent.id,
        input,
        stage: "ทดลองจากหน้าจัดการ",
      });

      await markTaskRunning(task.id);
      try {
        const result = await runAgent({ task, files: [], history: [] });
        await markTaskDone(task.id, result.text);
        return reply.send({
          ok: true,
          taskId: task.id,
          input,
          text: result.text,
          model: result.model,
          costUsd: result.costUsd,
          rounds: result.rounds,
          tools: result.toolBreakdown,
          previous,
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        await markTaskFailed(task.id, detail).catch(() => undefined);
        return reply.code(500).send({ error: detail });
      }
    },
  );

  // ── ตารางเส้นทาง ห้อง → เอเจ้นท์ ──────────────────────────────────────

  /*
   * ── กล่องโปรเจกต์ ───────────────────────────────────────────
   *
   * เดิมดูได้ทางเดียวคือพิมพ์ `/กล่อง` ในเธรดนั้น ซึ่งแปลว่ากล่องที่ลืมไว้จะไม่มีใคร
   * เห็นอีกเลย ทั้งที่บันทึกในกล่องยังถูกแนบเข้างานทุกใบในเธรดนั้นต่อไปเรื่อย ๆ
   * และเธรดที่ถูกลบทิ้งจะปิดจาก Discord ไม่ได้แล้วเพราะไม่มีที่ให้พิมพ์
   */
  app.get("/api/admin/projects", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const rows = await listProjects();
    return reply.send(
      rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        closedAt: row.closedAt?.toISOString() ?? null,
      })),
    );
  });

  app.get<{ Params: { ref: string } }>(
    "/api/admin/projects/:ref/notes",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const notes = await listProjectNotes(request.params.ref);
      return reply.send(
        notes.map((note) => ({
          id: note.id,
          agentId: note.agentId,
          title: note.title,
          body: note.body,
          createdAt: note.createdAt.toISOString(),
        })),
      );
    },
  );

  app.patch<{ Params: { ref: string } }>(
    "/api/admin/projects/:ref",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const parsed = z
        .object({ status: z.enum(["open", "closed"]) })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "สถานะต้องเป็น open หรือ closed" });
      }
      /*
       * ปิดจากหน้าเว็บ **ไม่สั่งทบทวนความรู้** ต่างจากพิมพ์ `/ปิด` ใน Discord
       *
       * การทบทวนต้องมีที่รายงานผลกลับ ซึ่งคือเธรดนั้น — ปิดจากหน้าเว็บมักเป็นการ
       * เก็บกวาดกล่องเก่าที่เธรดหายไปแล้ว สั่งทบทวนก็จะจ่ายค่าโมเดลแล้วผลตกหาย
       */
      const row =
        parsed.data.status === "closed"
          ? await closeProject(request.params.ref)
          : await reopenProject(request.params.ref);
      return row
        ? reply.send({ ok: true })
        : reply.code(404).send({ error: "ไม่พบกล่องนี้" });
    },
  );

  app.delete<{ Params: { ref: string } }>(
    "/api/admin/projects/:ref",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const removed = await deleteProject(request.params.ref);
      return removed
        ? reply.send({ ok: true })
        : reply.code(404).send({ error: "ไม่พบกล่องนี้" });
    },
  );

  app.get("/api/admin/routes", async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    return reply.send({
      // ห้องที่บอทเห็นจริง — ให้เลือกจากรายการแทนการคัดลอก id มากรอกเอง
      discordChannels: listDiscordChannels(),
      routes: await listRoutes(),
      agents: listAgents().map((agent) => ({
        id: agent.id,
        name: agent.name,
        internalOnly: agent.internalOnly === true,
      })),
    });
  });

  app.patch<{ Params: { channelId: string } }>(
    "/api/admin/routes/:channelId",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const parsed = z
        .object({
          agentId: z.string().min(1),
          label: z.string().max(100).nullable().optional(),
          // ไม่ส่งมา = คงชนิดเดิม — เปลี่ยนเจ้าของห้องไม่ควรทำให้ห้องแจ้งหนังสือหายไปด้วย
          kind: z.enum(["chat", "notices", "line"]).optional(),
          autoThread: z.boolean().optional(),
        })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "ค่าไม่ถูกต้อง" });
      }
      if (!getAgent(parsed.data.agentId)) {
        return reply.code(400).send({ error: "ไม่มีเอเจ้นท์ตัวนี้" });
      }
      await setRoute(
        request.params.channelId,
        parsed.data.agentId,
        parsed.data.label ?? null,
        parsed.data.kind,
        parsed.data.autoThread,
      );
      return reply.send({ ok: true });
    },
  );

  app.delete<{ Params: { channelId: string } }>(
    "/api/admin/routes/:channelId",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      await resetRoute(request.params.channelId);
      return reply.send({ ok: true });
    },
  );

  // ── งานหนึ่งชิ้น: ขั้นตอน กระดาน และเพดานเงิน ─────────────────────────

  app.get<{ Params: { id: string } }>(
    "/api/admin/work/:id",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสงานไม่ถูกต้อง" });
      }
      // รับ id ของขั้นไหนก็ได้ในกลุ่ม แล้วเด้งไปที่ต้นกลุ่มให้เอง
      const [row] = await db
        .select({ rootTaskId: tasks.rootTaskId, budget: tasks.budgetUsd })
        .from(tasks)
        .where(eq(tasks.id, request.params.id));
      if (!row) return reply.code(404).send({ error: "ไม่พบงานนี้" });

      const rootTaskId = row.rootTaskId ?? request.params.id;
      const [stages, board] = await Promise.all([
        getWorkGroup(rootTaskId),
        listBoardNotes(rootTaskId, 100),
      ]);

      return reply.send({
        rootTaskId,
        budgetUsd: row.budget === null ? null : Number(row.budget),
        totalCostUsd: stages.reduce((sum, stage) => sum + stage.costUsd, 0),
        stages: stages.map((stage) => ({
          ...stage,
          createdAt: stage.createdAt.toISOString(),
          finishedAt: stage.finishedAt?.toISOString() ?? null,
        })),
        board: board.map((note) => ({
          id: note.id,
          agentId: note.agentId,
          kind: note.kind,
          title: note.title,
          body: note.body,
          createdAt: note.createdAt.toISOString(),
        })),
      });
    },
  );

  /** ตั้งเพดานเฉพาะงานชิ้นนี้ — null = กลับไปใช้เพดานกลางจาก .env */
  app.patch<{ Params: { id: string } }>(
    "/api/admin/work/:id/budget",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      if (!UUID.test(request.params.id)) {
        return reply.code(400).send({ error: "รหัสงานไม่ถูกต้อง" });
      }
      const parsed = z
        .object({ budgetUsd: z.number().min(0).max(100).nullable() })
        .safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "เพดานต้องเป็นตัวเลข 0–100" });
      }
      await setGroupBudget(request.params.id, parsed.data.budgetUsd);
      return reply.send({ ok: true });
    },
  );

  /**
   * system prompt ฉบับที่โมเดลได้รับจริง — ประกอบด้วยตัวเดียวกับตอนรันงาน
   *
   * แยกเป็นท่อน ๆ พร้อมป้ายว่าท่อนไหนมาจากไหน เพราะเวลาผลลัพธ์เพี้ยน
   * คำถามแรกคือ "มันอ่านอะไรอยู่" ซึ่งตอบไม่ได้ถ้าเห็นเป็นก้อนเดียวยาว ๆ
   */
  app.get<{ Params: { id: string } }>(
    "/api/admin/agents/:id/prompt",
    async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;
      const agent = getAgent(request.params.id);
      if (!agent) return reply.code(404).send({ error: "ไม่พบเอเจ้นท์นี้" });
      const memory = agent.memory ? await attachableNotes(agent.id) : [];
      const built = await buildSystemPrompt(agent, memory);
      return reply.send({
        text: built.text,
        chars: built.text.length,
        parts: built.parts,
      });
    },
  );
}
