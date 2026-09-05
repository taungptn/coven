/**
 * ตรวจการต่อสายของเอเจ้นท์เกียรติบัตร โดยไม่เรียกโมเดล ไม่เสียเงิน
 *
 * สองข้อที่พลาดแล้วรู้ตัวช้า: skill โหลดไม่ขึ้น (พังตอนมีครูส่งรูปมาจริง)
 * และ มุดสัง โผล่ในรายการของ delegate (โฟ้ดโฟ้ดส่งงานไปให้แล้วพังทุก tool
 * ทั้งยังดันค่า system prompt ที่แคชไว้ขึ้นเงียบ ๆ)
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-cert-agent-wiring.ts
 */
import { getAgent, listAgents, requireAgent } from "../agents/registry.js";
import { composeSystemPrompt } from "../agents/skills.js";
import { closeDb } from "../db/client.js";
import { makeDelegate } from "../tools/impl/delegate.js";
import { buildToolsForAgent } from "../tools/registry.js";
import type { TaskRow } from "../db/schema.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail });
};

function fakeTask(agentId: string): TaskRow {
  return {
    id: "00000000-0000-0000-0000-000000000000",
    source: "line",
    sourceRef: "line:Udev",
    sourceMessageId: null,
    parentTaskId: null,
    rootTaskId: "00000000-0000-0000-0000-000000000000",
    stage: null,
    stageNo: 1,
    budgetUsd: null,
    agentId,
    input: "ทดสอบ",
    status: "running",
    result: null,
    error: null,
    createdAt: new Date(),
    startedAt: null,
    finishedAt: null,
  };
}

async function main(): Promise<void> {
  const agent = getAgent("moodsan");
  expect("ลงทะเบียนน้องมุดสังแล้ว", Boolean(agent), agent ? "เจอ" : "ไม่เจอ");
  if (!agent) return report();

  expect(
    "ใช้ opus-5 effort low",
    agent.model === "claude-opus-5" && agent.effort === "low",
    `${agent.model} / ${agent.effort ?? "—"}`,
  );
  expect(
    "attachFiles ไม่ได้ถูกปิด (ต้องเห็นภาพ)",
    agent.attachFiles !== false,
    String(agent.attachFiles ?? "ค่าเริ่มต้น (true)"),
  );
  expect("ตั้ง internalOnly", agent.internalOnly === true, String(agent.internalOnly));

  // skill ต้องโหลดขึ้นจริง — ไฟล์หายจะ throw ตรงนี้ ไม่ใช่ตอนครูส่งรูปมา
  try {
    const prompt = await composeSystemPrompt(agent.systemPrompt, agent.skill);
    expect(
      `โหลดสกิล ${agent.skill}/ ได้`,
      prompt.length > 2000 &&
        prompt.includes("ห้ามใช้ markdown") &&
        prompt.includes("ผลงานเป็นของคนที่ชื่ออยู่บนใบ"),
      `system prompt ยาว ${prompt.length} ตัวอักษร`,
    );
    expect(
      "skill ย้ำว่าเจ้าของผลงานคือคนบนใบ ไม่ใช่คนส่ง",
      prompt.includes("ไม่ใช่ของคนที่ส่งเข้ามา") &&
        prompt.includes("ห้ามเดา"),
      "เจอข้อความกำกับครบ",
    );
  } catch (error) {
    expect("โหลด skill ได้", false, String(error));
  }

  // tool ที่ประกาศไว้ต้องสร้างได้จริง — ชื่อผิดจะ throw
  try {
    const tools = await buildToolsForAgent(agent.allowedTools, {
      task: fakeTask("moodsan"),
      onToolCall: () => undefined,
    });
    expect(
      `สร้าง tool ได้ ${tools.length} ตัว`,
      tools.length === agent.allowedTools.length,
      agent.allowedTools.join(", "),
    );
  } catch (error) {
    expect("สร้าง tool ได้", false, String(error));
  }

  // มุดสัง ต้องไม่โผล่ในรายการปลายทางของ delegate
  const delegate = makeDelegate({
    task: fakeTask("fodfod"),
    onToolCall: () => undefined,
  });
  const description = JSON.stringify(delegate);
  expect(
    "delegate ของโฟ้ดโฟ้ดไม่เห็นน้องมุดสัง",
    !description.includes("moodsan"),
    description.includes("moodsan") ? "ยังเห็นอยู่" : "ซ่อนเรียบร้อย",
  );
  expect(
    "delegate ยังเห็น doc-writer ตามเดิม",
    description.includes("doc-writer"),
    "ไม่กระทบ agent เดิม",
  );

  // เอเจ้นท์เดิมต้องไม่ถูกกระทบ
  const fodfod = requireAgent("fodfod");
  expect(
    "โฟ้ดโฟ้ดยังไม่ใช่ internalOnly",
    fodfod.internalOnly !== true,
    "ยังรับงานจากทุกช่องทาง",
  );
  expect(
    "มี agent ทั้งหมด 3 ตัว",
    listAgents().length === 3,
    listAgents().map((a) => a.id).join(", "),
  );

  report();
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
