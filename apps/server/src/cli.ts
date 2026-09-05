import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { isTerminal, type TaskDTO } from "@ai-office/shared";

import { config } from "./config.js";
import { guessMimeType } from "./storage/files.js";

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 10 * 60 * 1000;

/** ยอมให้ต่อเซิร์ฟเวอร์ไม่ติดชั่วคราวได้เท่านี้ครั้งติด ก่อนจะยอมแพ้
 *  (เผื่อเซิร์ฟเวอร์รีสตาร์ตระหว่างที่งานกำลังทำอยู่) */
const MAX_CONSECUTIVE_ERRORS = 5;

/** error ที่ไม่ควร retry — retry ไปก็ได้ผลเดิม */
class FatalCliError extends Error {}

interface CliArgs {
  input: string;
  files: string[];
}

/**
 * fetch ของ Node ห่อสาเหตุจริงไว้ใน .cause แล้วโยนข้อความกว้าง ๆ ว่า "fetch failed"
 * ฟังก์ชันนี้คลี่ chain ออกมาให้เห็นว่าจริง ๆ แล้วคือ ECONNREFUSED หรืออะไร
 */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);

  const parts: string[] = [error.message];
  let cause: unknown = error.cause;

  while (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    parts.push(
      typeof code === "string" ? `${cause.message} (${code})` : cause.message,
    );
    cause = cause.cause;
  }

  return parts.join(" → ");
}

function parseArgs(argv: string[]): CliArgs {
  const files: string[] = [];
  const words: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-f" || arg === "--file") {
      const value = argv[i + 1];
      if (!value) {
        throw new FatalCliError(`${arg} ต้องตามด้วยพาธไฟล์`);
      }
      files.push(value);
      i += 1;
    } else if (arg !== undefined) {
      words.push(arg);
    }
  }

  return { input: words.join(" ").trim(), files };
}

async function submitTask(args: CliArgs): Promise<TaskDTO> {
  const form = new FormData();
  form.set("input", args.input);
  form.set("source", "cli");

  for (const path of args.files) {
    const data = await readFile(path);
    const name = basename(path);
    form.append(
      "files",
      new Blob([new Uint8Array(data)], { type: guessMimeType(name) }),
      name,
    );
  }

  let response: Response;
  try {
    response = await fetch(`${config.apiBaseUrl}/api/tasks`, {
      method: "POST",
      body: form,
    });
  } catch (error) {
    throw new FatalCliError(
      `ติดต่อเซิร์ฟเวอร์ที่ ${config.apiBaseUrl} ไม่ได้: ${describeError(error)}\n` +
        `เซิร์ฟเวอร์รันอยู่หรือเปล่า? เปิดอีกหน้าต่างแล้วสั่ง: pnpm dev`,
    );
  }

  if (!response.ok) {
    const body = await response.text();
    throw new FatalCliError(`ส่งงานไม่สำเร็จ (HTTP ${response.status}): ${body}`);
  }

  return (await response.json()) as TaskDTO;
}

async function pollTask(taskId: string): Promise<TaskDTO> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  const checkHint = `ตรวจสอบเองได้ด้วย: curl -s ${config.apiBaseUrl}/api/tasks/${taskId}`;
  let lastStatus = "";
  let failures = 0;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${config.apiBaseUrl}/api/tasks/${taskId}`);

      if (response.status === 404) {
        throw new FatalCliError(`ไม่พบงาน ${taskId}`);
      }
      if (!response.ok) {
        throw new Error(`เซิร์ฟเวอร์ตอบ HTTP ${response.status}`);
      }

      const task = (await response.json()) as TaskDTO;
      failures = 0;

      if (task.status !== lastStatus) {
        process.stdout.write(`\r[${task.status}]${" ".repeat(30)}`);
        lastStatus = task.status;
      }

      if (isTerminal(task.status)) {
        process.stdout.write("\r");
        return task;
      }
    } catch (error) {
      if (error instanceof FatalCliError) throw error;

      // เซิร์ฟเวอร์อาจกำลังรีสตาร์ต — งานยังทำต่ออยู่ฝั่งนั้น รอแล้วลองใหม่
      failures += 1;
      if (failures >= MAX_CONSECUTIVE_ERRORS) {
        throw new FatalCliError(
          `ติดต่อเซิร์ฟเวอร์ไม่ได้ ${failures} ครั้งติด: ${describeError(error)}\n` +
            `งานอาจยังทำงานอยู่ — ${checkHint}`,
        );
      }
      process.stdout.write(
        `\r[เชื่อมต่อใหม่ ${failures}/${MAX_CONSECUTIVE_ERRORS}]${" ".repeat(20)}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new FatalCliError(`รอผลนานเกิน 10 นาที — ${checkHint}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.input.length === 0 && args.files.length === 0) {
    console.error('วิธีใช้: pnpm task "คำสั่งของคุณ" [-f ไฟล์แนบ]');
    process.exit(1);
  }

  const created = await submitTask(args);
  console.log(`ส่งงานแล้ว: ${created.id}`);

  const finished = await pollTask(created.id);

  if (finished.status === "failed") {
    console.error(`\n❌ งานล้มเหลว: ${finished.error ?? "ไม่ทราบสาเหตุ"}`);
    process.exit(1);
  }

  console.log(`\n${finished.result ?? "(ไม่มีผลลัพธ์)"}`);
}

main().catch((error: unknown) => {
  console.error(`\n${describeError(error)}`);
  process.exit(1);
});
