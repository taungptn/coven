import type { Job } from "pg-boss";

import { getAgent } from "../agents/registry.js";
import { runAgent, TaskCancelledError } from "../agents/runtime.js";
import {
  addTaskEvent,
  getConversationHistory,
  getTask,
  listTaskFiles,
  markTaskDone,
  markTaskFailed,
  markTaskRunning,
} from "../db/repo.js";
import { addBoardNote } from "../db/work.js";
import { notifyAlert } from "../discord/notify.js";
import { MyOfficeLoginError } from "../integrations/myoffice/client.js";
import {
  NETWORK_FAILS_TO_PAUSE,
  networkFailureInfo,
  runGuardedCheck,
  scoutPause,
} from "../integrations/myoffice/guard.js";
import { notifyTaskFailed, notifyTaskFinished } from "../notify/index.js";
import { processPortfolioFiles } from "../portfolio/summarize.js";
import { syncVault } from "../vault/sync.js";
import {
  CHECK_MYOFFICE_QUEUE,
  SYNC_VAULT_QUEUE,
  getQueue,
  RUN_TASK_QUEUE,
  type RunTaskJob,
} from "./index.js";

async function processTask(taskId: string): Promise<void> {
  const task = await getTask(taskId);
  if (!task) {
    console.error(`[worker] ไม่พบ task ${taskId}`);
    return;
  }

  /*
   * ถูกสั่งยกเลิกระหว่างรอคิว — ข้ามไปเลย ไม่ต้องจ่ายค่าโมเดล
   *
   * เช็คที่นี่แทนการลบ job ออกจากคิวของ pg-boss เพราะการยุ่งกับคิวโดยตรง
   * พลาดแล้วเจ็บกว่า (ลบผิดใบ หรือลบไม่ทันตอนมันเพิ่งถูกหยิบ)
   */
  if (task.status === "cancelled") {
    console.log(`[worker] ข้าม task ${taskId} เพราะถูกยกเลิกไปแล้ว`);
    return;
  }

  await markTaskRunning(task.id);
  await addTaskEvent(task.id, "started", `เริ่มงานโดย ${task.agentId}`);

  const files = await listTaskFiles(task.id);
  // agent ที่ตั้ง historyLimit: 0 ไม่ต้องแตะฐานข้อมูลเลย ไม่ใช่แค่ทิ้งผลทีหลัง
  const historyLimit = getAgent(task.agentId)?.historyLimit;
  const history =
    task.sourceRef && historyLimit !== 0
      ? await getConversationHistory(
          task.sourceRef,
          task.id,
          historyLimit,
          // ไม่กรองด้วย agentId แล้ว — ของเพื่อนร่วมทีมในที่เดียวกันถูกแยกไปเป็นบริบท
          // ติดป้ายชื่อที่ runtime.ts (splitHistory) ไม่ได้ถูก replay เป็นคำพูดของตัวเอง
        )
      : [];

  const result = await runAgent({ task, files, history });

  await markTaskDone(task.id, result.text);

  /**
   * ผลของ "ขั้นย่อย" ขึ้นกระดานให้ขั้นถัดไปเห็น
   *
   * ไม่เขียนผลของตัวแม่ เพราะตัวแม่มักตอบว่า "กำลังดำเนินการให้" ตอนที่ส่งงานต่อ
   * ซึ่งไม่มีประโยชน์กับใคร มีแต่จะเบียดของจริงบนกระดาน
   */
  if (task.rootTaskId && task.rootTaskId !== task.id) {
    await addBoardNote({
      rootTaskId: task.rootTaskId,
      taskId: task.id,
      agentId: task.agentId,
      kind: "result",
      title: task.stage,
      body: result.text,
    }).catch(() => undefined);
  }
  await addTaskEvent(task.id, "completed", "งานเสร็จ", {
    model: result.model,
    costUsd: Number(result.costUsd.toFixed(6)),
    toolCalls: result.toolCalls,
    rounds: result.rounds,
    tools: result.toolBreakdown,
  });

  await notifyTaskFinished({ ...task, result: result.text }, result);
}

/**
 * ทำงานพร้อมกันได้กี่ใบ
 *
 * เดิมทำทีละใบ ผลคือ **งานยาวใบเดียวบล็อกทั้งระบบ** — ตอนกุ้บกิ้บใช้เวลา ๗๐ วินาที
 * ร่างหนังสือ ข้อความ "สวัสดี" ที่พิมพ์ตามไปต้องรอจนจบ (เคยวัดได้ ๓๙ วินาทีในคิว
 * ทั้งที่งานนั้นใช้เวลาจริง ๓ วินาที) และงานที่โฟ้ดโฟ้ดส่งต่อให้ผู้เชี่ยวชาญ
 * ก็ต้องรอคิวเดียวกันนี้อีกทอด
 *
 * เวลาเกือบทั้งหมดของงานหนึ่งใบคือรอ API ตอบ ไม่ใช่ CPU ของ VPS สามใบพร้อมกัน
 * จึงไม่กินแรงเครื่องเพิ่มอย่างมีนัยสำคัญ (pool ของ Postgres ตั้งไว้ ๑๐ connection)
 *
 * **ผลข้างเคียงที่ยอมรับ:** ข้อความสองข้อความที่พิมพ์ไล่กันติด ๆ อาจตอบไม่เรียงลำดับ
 * ซึ่งอ่านออกได้เพราะคำตอบเป็น reply ใต้ข้อความของตัวเองอยู่แล้ว
 */
const WORKER_CONCURRENCY = 3;

/** ทำงานหนึ่งใบให้จบ — ความล้มเหลวอยู่ในใบนั้น ไม่ลามไปล้มใบอื่นในชุดเดียวกัน */
async function runOne(taskId: string): Promise<void> {
  try {
    await processTask(taskId);
  } catch (error) {
    // ยกเลิกเองไม่ใช่ความล้มเหลว — สถานะถูกตั้งไว้แล้วตอนสั่ง ไม่ต้องทับและไม่ต้องเตือน
    if (error instanceof TaskCancelledError) {
      console.log(`[worker] task ${taskId} ถูกยกเลิกกลางทาง`);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[worker] task ${taskId} ล้มเหลว:`, error);

    // เก็บความล้มเหลวไว้ที่ตัว task แล้วจบ job ปกติ
    // ไม่ throw ต่อ เพื่อไม่ให้ worker ตายทั้งตัว
    await markTaskFailed(taskId, message).catch(() => undefined);
    await addTaskEvent(taskId, "failed", message).catch(() => undefined);
    await notifyTaskFailed(taskId, message).catch(() => undefined);
  }
}

/**
 * Worker รันอยู่ใน process เดียวกับ API server
 * แยกออกไปเป็นคนละ process ได้ตอนขึ้น VPS โดยไม่ต้องแก้โค้ดส่วนนี้
 */
export async function startWorker(): Promise<void> {
  const boss = getQueue();

  await boss.work<RunTaskJob>(
    RUN_TASK_QUEUE,
    { batchSize: WORKER_CONCURRENCY, pollingIntervalSeconds: 1 },
    async (jobs: Job<RunTaskJob>[]) => {
      // ทำพร้อมกัน ไม่ใช่ทีละใบ — เหตุผลอยู่ที่ WORKER_CONCURRENCY
      await Promise.all(jobs.map((job) => runOne(job.data.taskId)));
    },
  );

  // ตัวเฝ้าดู MyOffice — ทำงานตามตารางที่ตั้งไว้
  await boss.work(CHECK_MYOFFICE_QUEUE, async () => {
    // ตารางที่ค้างอยู่ในคิวตอนเบรกถูกดึง ต้องไม่ล็อกอินซ้ำอีกรอบ
    if (await scoutPause()) return;
    try {
      const results = await runGuardedCheck();
      for (const r of results) {
        const note = r.seeded
          ? `บันทึกครั้งแรก ${r.found} ฉบับ (ไม่แจ้งเตือน)`
          : `พบ ${r.found} ฉบับ ใหม่ ${r.isNew}`;
        console.log(`[scout] ${r.label}: ${note}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[scout] ตรวจ MyOffice ล้มเหลว:", error);

      /*
       * ต่อไม่ติดยังไม่ถึงเกณฑ์ = จดแค่ log ไม่เตือน
       * สะดุดครั้งเดียวแล้วขึ้นสีแดง "fetch failed" อ่านแล้วเหมือนระบบพัง ทั้งที่รอบหน้าก็หายเอง
       */
      const network = networkFailureInfo(error);
      if (network && !network.paused) {
        console.log(
          `[scout] ต่อไม่ติดรอบที่ ${network.consecutive}/${NETWORK_FAILS_TO_PAUSE} ติดกัน — ยังไม่เตือน`,
        );
        return;
      }
      if (network?.paused) {
        await notifyAlert(
          `🟠 ต่อเว็บ MyOffice ไม่ติด ${network.consecutive} รอบติดกัน — **หยุดตรวจไว้ก่อน** ` +
            "(ไม่ใช่เรื่องรหัสผ่าน บัญชีปกติ)\n" +
            "เว็บกลับมาแล้วพิมพ์ `/หนังสือ ตรวจ` ผ่านแล้วค่อย `/หนังสือ เปิด`",
        ).catch(() => undefined);
        return;
      }
      await notifyAlert(
        error instanceof MyOfficeLoginError
          ? `🔴 ล็อกอิน MyOffice ไม่ผ่าน — **หยุดตรวจอัตโนมัติแล้ว** กันบัญชีถูกบล็อกซ้ำ\n` +
              "ตรวจรหัสผ่านให้เรียบร้อย แล้วพิมพ์ `/หนังสือ ตรวจ` เพื่อลองหนึ่งครั้ง " +
              "ผ่านแล้วค่อย `/หนังสือ เปิด`"
          : `🔴 ตรวจ MyOffice ล้มเหลว: ${message}`,
      ).catch(() => undefined);
    }
  });

  await boss.work(SYNC_VAULT_QUEUE, async () => {
    // ไฟล์พอร์ตที่ค้าง (อัป · ดัชนี · ชื่อ · ลบสำเนาบนเครื่อง) ตามเสร็จเองทุกครึ่งชั่วโมง
    // ไม่ต้องรอมีคนจดรายการใหม่ — deploy กลางงานหรือ Drive ล่มชั่วคราวก็ไม่ค้างตลอดไป
    // ไม่ให้ปลุก Vault เอง เพราะบรรทัดถัดไปเขียน Vault อยู่แล้ว
    await processPortfolioFiles({ vaultSync: false });
    try {
      const result = await syncVault();
      if (result.written.length > 0) {
        console.log(`[vault] เขียน Vault ${result.written.length} ไฟล์: ${result.written.join(", ")}`);
      }
    } catch (error) {
      // ไม่เตือนใน #alerts — สำเนาเก่าไปหนึ่งรอบไม่เสียหาย รอบหน้าลองใหม่เอง
      console.error("[vault] เขียน Vault ไม่สำเร็จ:", error);
    }
  });

  console.log(`[worker] พร้อมรับงานจากคิว "${RUN_TASK_QUEUE}"`);
}
