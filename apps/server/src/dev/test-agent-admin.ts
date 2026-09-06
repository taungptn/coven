/**
 * ตรวจ API ของหน้าจัดการเอเจ้นท์ — ด่านสิทธิ์ การแก้ค่า และการคืนค่าเดิม
 *
 * สามอย่างที่พังแล้วเจ็บ และไม่มี error ให้เห็นตอนใช้งานจริง:
 *   แก้ค่าจากหน้าเว็บแล้ว getAgent() ยังคืนค่าเก่า (งานจริงไม่เปลี่ยนตาม)
 *   "คืนค่าเดิม" ที่ไม่ได้ลบแถวจริง ทำให้ค่าจากโค้ดไม่มีวันถูกใช้อีก
 *   ถอดสิทธิ์ tool ที่สกิลยังสั่งให้เรียก แล้วไม่มีใครเตือน
 *
 * ไม่เรียกโมเดลเลย (ไม่แตะ /try ที่เสียเงินจริง) และเก็บกวาดของที่สร้างเสมอ
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-agent-admin.ts
 */
import { and, eq, gte } from "drizzle-orm";

import { buildServer } from "../api/server.js";
import { getAgent } from "../agents/registry.js";
import { loadSkill } from "../agents/skills.js";
import {
  loadAgentOverrides,
  loadSkillOverrides,
} from "../db/agent-config.js";
import { config } from "../config.js";
import { closeDb, db } from "../db/client.js";
import {
  addProjectNote,
  ensureProject,
  getProject,
  listProjectNotes,
} from "../db/projects.js";
import { createTask, deleteTask } from "../db/repo.js";
import { agentVersions, staff } from "../db/schema.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: unknown): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 100) });
};

const startedAt = new Date();

async function main(): Promise<void> {
  if (!config.admin.enabled) {
    console.error("ต้องตั้ง ADMIN_PASSWORD ก่อนรันเทสต์นี้");
    process.exitCode = 1;
    return;
  }

  await Promise.all([loadAgentOverrides(), loadSkillOverrides()]);
  const app = await buildServer();

  // ── ด่านตรวจ ────────────────────────────────────────────────────
  const guarded = [
    ["GET", "/api/admin/agents"],
    ["GET", "/api/admin/agents/fodfod"],
    ["PATCH", "/api/admin/agents/fodfod"],
    ["DELETE", "/api/admin/agents/fodfod/override"],
    ["PATCH", "/api/admin/skills/moodsan"],
    ["GET", "/api/admin/projects"],
    ["GET", "/api/admin/routes"],
    ["POST", "/api/admin/agents/fodfod/try"],
  ] as const;
  let leaked = 0;
  for (const [method, url] of guarded) {
    const res = await app.inject({ method, url });
    if (res.statusCode !== 401) leaked += 1;
  }
  expect("ไม่ล็อกอิน → ทุก route ใหม่ตอบ 401", leaked === 0, `รั่ว ${leaked} จาก ${guarded.length}`);

  const login = await app.inject({
    method: "POST",
    url: "/api/admin/login",
    payload: { password: config.admin.password },
  });
  const cookie = login.cookies[0];
  const headers = { cookie: `${cookie?.name}=${cookie?.value}` };
  const call = (method: "GET" | "PATCH" | "POST" | "DELETE", url: string, payload?: unknown) =>
    app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

  // ── รายการและรายละเอียด ─────────────────────────────────────────
  const list = (await call("GET", "/api/admin/agents")).json();
  expect("เห็นเอเจ้นท์ครบทีม", Array.isArray(list) && list.length === 3, `${list.length} ตัว`);

  const before = (await call("GET", "/api/admin/agents/fodfod")).json();
  expect(
    "หน้าจัดการได้ข้อมูลครบทุกแท็บในคำขอเดียว",
    Boolean(
      before.agent &&
        before.skill?.body.length > 0 &&
        before.tools.length > 0 &&
        before.models.length > 0,
    ),
    `สกิล ${before.skill?.name} · tool ${before.tools.length} · โมเดล ${before.models.length}`,
  );
  expect(
    "เห็นเฉพาะสกิลของตัวเอง ไม่ใช่ทุกไฟล์ในระบบ",
    before.skill?.name === "fodfod-dispatcher" && before.skills === undefined,
    `ได้ ${before.skill?.name}`,
  );
  expect("เริ่มต้นยังไม่ถูกแก้", before.edited === false, `edited=${before.edited}`);

  // ── แก้ค่าแล้วต้องมีผลกับของจริงทันที ────────────────────────────
  const original = before.agent.maxTokens;
  await call("PATCH", "/api/admin/agents/fodfod", { maxTokens: 5000 });
  expect(
    "แก้แล้ว getAgent() คืนค่าใหม่ทันที (งานจริงใช้ค่านี้)",
    getAgent("fodfod")?.maxTokens === 5000,
    `maxTokens=${getAgent("fodfod")?.maxTokens}`,
  );

  const edited = (await call("GET", "/api/admin/agents/fodfod")).json();
  expect("หน้าจัดการรู้ว่าถูกแก้แล้ว", edited.edited === true, `edited=${edited.edited}`);
  expect("มีเวอร์ชันเก็บไว้ให้ย้อน", edited.versions.length > 0, `${edited.versions.length} เวอร์ชัน`);

  // ── เตือนเมื่อค่าที่แก้ขัดกันเอง ─────────────────────────────────
  await call("PATCH", "/api/admin/agents/fodfod", {
    allowedTools: ["list_task_files", "delegate"],
  });
  const warned = (await call("GET", "/api/admin/agents/fodfod")).json();
  const aboutSearch = warned.warnings.some((w: { text: string }) =>
    w.text.includes("search_records"),
  );
  expect(
    "ถอดสิทธิ์ tool ที่สกิลยังสั่งให้เรียก → มีคำเตือน",
    aboutSearch,
    warned.warnings.map((w: { text: string }) => w.text).join(" | ") || "ไม่มีคำเตือน",
  );
  const aboutMemory = warned.warnings.some((w: { text: string }) =>
    w.text.includes("remember"),
  );
  expect(
    "เปิดความจำแต่ถอด remember ออก → มีคำเตือน",
    aboutMemory,
    aboutMemory ? "เตือนแล้ว" : "เงียบ",
  );

  // ── โมเดลที่ไม่รองรับ effort ต้องถูกถอดให้ ไม่ปล่อยให้ยิงไปแล้ว 400 ──
  const haiku = (
    await call("PATCH", "/api/admin/agents/fodfod", { model: "claude-haiku-4-5" })
  ).json();
  expect(
    "เปลี่ยนไปโมเดลที่ไม่รองรับ effort → ถอด effort ให้อัตโนมัติ",
    haiku.droppedEffort === true && getAgent("fodfod")?.effort === undefined,
    `dropped=${haiku.droppedEffort} effort=${String(getAgent("fodfod")?.effort)}`,
  );

  // ── ย้อนกลับคลิกเดียว ────────────────────────────────────────────
  const versions = (await call("GET", "/api/admin/agents/fodfod")).json().versions;
  // เวอร์ชันแรกสุดของรอบนี้คือตอนที่แก้แค่ maxTokens
  const target = versions.find(
    (v: { fields: Record<string, unknown> }) =>
      v.fields.maxTokens === 5000 && !v.fields.model,
  );
  const reverted = await call(
    "POST",
    `/api/admin/agents/fodfod/revert/${target.id}`,
  );
  expect(
    "ย้อนกลับไปเวอร์ชันเก่าได้",
    reverted.statusCode === 200 &&
      getAgent("fodfod")?.model === "claude-opus-5" &&
      getAgent("fodfod")?.maxTokens === 5000,
    `model=${getAgent("fodfod")?.model} maxTokens=${getAgent("fodfod")?.maxTokens}`,
  );

  // ── คืนค่าเดิม = ลบแถวทิ้งจริง ───────────────────────────────────
  await call("DELETE", "/api/admin/agents/fodfod/override");
  const restored = (await call("GET", "/api/admin/agents/fodfod")).json();
  expect(
    "คืนค่าเดิมแล้วกลับไปใช้ค่าจากโค้ดทุกฟิลด์",
    restored.edited === false &&
      getAgent("fodfod")?.maxTokens === original &&
      Boolean(getAgent("fodfod")?.allowedTools.includes("search_records")),
    `maxTokens=${getAgent("fodfod")?.maxTokens} tools=${getAgent("fodfod")?.allowedTools.length}`,
  );

  // ── พรอมป์ที่โมเดลได้รับจริง ─────────────────────────────────────
  const promptRes = (await call("GET", "/api/admin/agents/fodfod/prompt")).json();
  const labels = promptRes.parts.map((p: { label: string }) => p.label).join(" | ");
  expect(
    "พรอมป์ที่หน้าจัดการเห็น = ที่โมเดลได้รับจริง (มีรายชื่อทีมกับความจำด้วย)",
    promptRes.text.includes("เพื่อนร่วมทีมของคุณ") &&
      promptRes.chars === promptRes.text.length &&
      promptRes.parts.length >= 3,
    labels,
  );
  const skillOnly = (await call("GET", "/api/admin/agents/moodsan/prompt")).json();
  expect(
    "ตัวที่ผูกช่องทางเดียวไม่ได้รายชื่อทีม และไม่มีความจำ",
    !skillOnly.text.includes("เพื่อนร่วมทีมของคุณ") && skillOnly.parts.length === 2,
    skillOnly.parts.map((p: { label: string }) => p.label).join(" | "),
  );

  // ── สกิล: แก้จากหน้าเว็บ แล้วคืนค่าจากไฟล์ ────────────────────────
  const fileBody = (await loadSkill("fodfod-dispatcher")).files[0]?.text ?? "";
  await call("PATCH", "/api/admin/skills/fodfod-dispatcher", {
    body: "# ทดสอบแก้สกิลจากหน้าเว็บ",
  });
  expect(
    "แก้สกิลจากหน้าเว็บแล้วตัวโหลดใช้ฉบับใหม่",
    (await loadSkill("fodfod-dispatcher")).files[0]?.text === "# ทดสอบแก้สกิลจากหน้าเว็บ",
    "ใช้ฉบับที่แก้",
  );
  await call("DELETE", "/api/admin/skills/fodfod-dispatcher");
  expect(
    "คืนค่าจากไฟล์แล้วกลับไปใช้ไฟล์ในโค้ด",
    (await loadSkill("fodfod-dispatcher")).files[0]?.text === fileBody,
    "ตรงกับไฟล์",
  );

  /*
   * บริบทโรงเรียนต้องมาจากทะเบียนบุคลากรสด ๆ ไม่ใช่สำเนาที่พิมพ์ค้างไว้ในไฟล์
   *
   * เคยเก็บชื่อ ผอ. กับผู้รักษาการไว้ใน context/school_context.md ผลคือมีความจริงสองชุด
   * วันที่เปลี่ยนตัวจริง ๆ ฝั่งไฟล์ค้างเป็นของเก่าเงียบ ๆ แล้วหนังสือทุกฉบับลงชื่อผิด
   * เทสต์นี้จึงตรวจ "แก้ที่ทะเบียนแล้วพรอมป์เปลี่ยนตาม" ซึ่งเป็นทั้งหมดของการย้ายครั้งนั้น
   */
  const [actor] = await db
    .insert(staff)
    .values({
      prefix: "นาย",
      firstName: "[TEST]รักษาการ",
      lastName: "ทดสอบ",
      actingOrder: 99,
      isActive: true,
    })
    .returning({ id: staff.id });

  const schoolPart = (await loadSkill("thai-official-document")).files.find(
    (file) => file.path === "db:school",
  );
  expect(
    "สกิลหนังสือราชการได้บริบทโรงเรียนจากฐานข้อมูล",
    (schoolPart?.text ?? "").includes("[TEST]รักษาการ ทดสอบ"),
    schoolPart ? `${schoolPart.text.length} ตัวอักษร` : "ไม่มีก้อน db:school",
  );

  await db.delete(staff).where(eq(staff.id, actor?.id ?? -1));
  const afterRemove = (await loadSkill("thai-official-document")).files.find(
    (file) => file.path === "db:school",
  );
  expect(
    "ถอดออกจากทะเบียนแล้วหายจากพรอมป์ทันที (ไม่มีการแคชค้าง)",
    !(afterRemove?.text ?? "").includes("[TEST]รักษาการ"),
    "ไม่เหลือค้าง",
  );

  const orphan = await call("PATCH", "/api/admin/skills/school_context", { body: "x" });
  expect(
    "สกิลที่ไม่มีเอเจ้นท์ตัวไหนใช้ แก้จากหน้าเว็บไม่ได้",
    orphan.statusCode === 404,
    `HTTP ${orphan.statusCode}`,
  );

  /*
   * ── กล่องโปรเจกต์จากหน้าเว็บ ────────────────────────────────
   *
   * ทางเดียวที่จะปิดกล่องได้เมื่อเธรดใน Discord ถูกลบไปแล้ว — ไม่มีที่ให้พิมพ์ `/ปิด`
   * ถ้าหน้านี้พัง กล่องที่ค้างจะแนบบันทึกเข้างานต่อไปโดยไม่มีใครหยุดได้
   */
  const boxRef = `test-box-${Date.now()}`;
  await ensureProject(boxRef, "[TEST] กล่องทดสอบ");
  await addProjectNote({
    sourceRef: boxRef,
    agentId: "fodfod",
    title: "[TEST] โน้ตในกล่อง",
    body: "ทดสอบ",
  });

  const boxes = (await call("GET", "/api/admin/projects")).json();
  const myBox = boxes.find((row: { sourceRef: string }) => row.sourceRef === boxRef);
  expect(
    "หน้าเว็บเห็นกล่องพร้อมจำนวนบันทึก",
    myBox?.status === "open" && myBox?.noteCount === 1,
    `status=${myBox?.status} · ${myBox?.noteCount} บันทึก`,
  );

  await call("PATCH", `/api/admin/projects/${boxRef}`, { status: "closed" });
  expect(
    "ปิดกล่องจากหน้าเว็บได้ (ใช้ตอนเธรดถูกลบไปแล้ว)",
    (await getProject(boxRef))?.status === "closed",
    "ปิดแล้ว",
  );

  await call("PATCH", `/api/admin/projects/${boxRef}`, { status: "open" });
  expect(
    "เปิดกลับได้",
    (await getProject(boxRef))?.status === "open",
    "เปิดแล้ว",
  );

  const notes = (await call("GET", `/api/admin/projects/${boxRef}/notes`)).json();
  expect(
    "อ่านบันทึกในกล่องจากหน้าเว็บได้",
    notes.length === 1 && notes[0].title === "[TEST] โน้ตในกล่อง",
    `${notes.length} ข้อ`,
  );

  await call("DELETE", `/api/admin/projects/${boxRef}`);
  expect(
    "ลบกล่องแล้วบันทึกในกล่องหายตามด้วย",
    (await getProject(boxRef)) === undefined &&
      (await listProjectNotes(boxRef)).length === 0,
    "หายทั้งกล่อง",
  );

  // ── ความจำ: เพิ่ม อนุมัติ ปักหมุด ลบ ─────────────────────────────
  const added = (
    await call("POST", "/api/admin/agents/doc-writer/notes", {
      title: "[TEST] สำนวนที่ชอบ",
      body: "ทดสอบจากสคริปต์",
    })
  ).json();
  const withNote = (await call("GET", "/api/admin/agents/doc-writer")).json();
  const mine = withNote.notes.find((n: { id: string }) => n.id === added.id);
  expect(
    "โน้ตที่เจ้าของระบบเขียนเอง อนุมัติแล้วในตัว",
    mine?.status === "approved",
    `status=${mine?.status}`,
  );
  await call("PATCH", `/api/admin/notes/${added.id}`, { pinned: true });
  const pinned = (await call("GET", "/api/admin/agents/doc-writer")).json();
  expect(
    "ปักหมุดได้",
    pinned.notes.find((n: { id: string }) => n.id === added.id)?.pinned === true,
    "ปักแล้ว",
  );
  const removed = await call("DELETE", `/api/admin/notes/${added.id}`);
  expect("ลบโน้ตได้", removed.statusCode === 204, `HTTP ${removed.statusCode}`);

  // ── ตารางเส้นทาง ────────────────────────────────────────────────
  const room = `test-room-${Date.now()}`;
  await call("PATCH", `/api/admin/routes/${room}`, {
    agentId: "doc-writer",
    label: "[TEST] ห้องทดสอบ",
  });
  const routed = (await call("GET", "/api/admin/routes")).json();
  expect(
    "เพิ่มเส้นทางจากหน้าเว็บได้",
    routed.routes.some(
      (r: { channelId: string; agentId: string }) =>
        r.channelId === room && r.agentId === "doc-writer",
    ),
    `${routed.routes.length} เส้นทาง`,
  );
  const badRoute = await call("PATCH", `/api/admin/routes/${room}`, {
    agentId: "ไม่มีตัวนี้",
  });
  expect(
    "ชี้ไปหาเอเจ้นท์ที่ไม่มีจริง → ปฏิเสธตั้งแต่ตอนบันทึก",
    badRoute.statusCode === 400,
    `HTTP ${badRoute.statusCode}`,
  );
  await call("DELETE", `/api/admin/routes/${room}`);

  // ── งานหนึ่งชิ้น: ขั้นตอนและเพดานเงิน ────────────────────────────
  const parent = await createTask({
    source: "cli",
    agentId: "fodfod",
    input: "[TEST] งานทดสอบหน้าจัดการ",
  });
  const child = await createTask({
    source: "cli",
    parentTaskId: parent.id,
    agentId: "doc-writer",
    input: "[TEST] ขั้นที่สอง",
    stage: "ร่างหนังสือ",
  });
  const group = (await call("GET", `/api/admin/work/${child.id}`)).json();
  expect(
    "เปิดจากขั้นไหนก็เห็นทั้งกลุ่ม",
    group.rootTaskId === parent.id && group.stages.length === 2,
    `${group.stages.length} ขั้น`,
  );
  await call("PATCH", `/api/admin/work/${parent.id}/budget`, { budgetUsd: 0.5 });
  const capped = (await call("GET", `/api/admin/work/${parent.id}`)).json();
  expect("ตั้งเพดานเฉพาะงานชิ้นนี้ได้", capped.budgetUsd === 0.5, `$${capped.budgetUsd}`);
  await deleteTask(parent.id);

  await app.close();
  await cleanup();
  report();
}

/** ลบเวอร์ชันที่สคริปต์นี้สร้าง — ไม่ให้ประวัติจริงของเจ้าของระบบรกด้วยของทดสอบ */
async function cleanup(): Promise<void> {
  await db
    .delete(agentVersions)
    .where(
      and(
        eq(agentVersions.agentId, "fodfod"),
        gte(agentVersions.createdAt, startedAt),
      ),
    );
  await loadAgentOverrides();
}

function report(): void {
  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
