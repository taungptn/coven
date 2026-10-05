import { mkdir } from "node:fs/promises";

import { buildServer } from "./api/server.js";
import { config } from "./config.js";
import { loadAgentOverrides, loadSkillOverrides } from "./db/agent-config.js";
import { closeDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { recoverStaleRunningTasks } from "./db/repo.js";
import { startDiscordBot, stopDiscordBot } from "./discord/bot.js";
import { hasApiKey } from "./model/router.js";
import {
  enqueueTask,
  scheduleMyOfficeCheck,
  scheduleVaultSync,
  startQueue,
  stopQueue,
  unscheduleMyOfficeCheck,
} from "./queue/index.js";
import { startWorker } from "./queue/worker.js";
import { ensureGalleryRoot } from "./integrations/drive/folders.js";
import { scoutPause } from "./integrations/myoffice/guard.js";
import { requestVaultSync } from "./vault/sync.js";

/**
 * เตือนเมื่อตั้งค่าไว้ครึ่ง ๆ กลาง ๆ
 *
 * ตัวเชื่อมภายนอกทุกตัวออกแบบให้ "ขาดค่า = ปิดฟีเจอร์" ซึ่งถูกแล้ว ระบบไม่ควรตายเพราะ
 * ยังไม่ได้ตั้ง Drive แต่การเงียบสนิทเวลาตั้งมาไม่ครบทำให้ไล่หาสาเหตุยากมาก
 * — เคยเสียเวลาไล่หาว่าทำไมไฟล์ไม่ขึ้น Drive ทั้งที่แค่ลืมบรรทัดเดียวใน .env
 */
function warnPartialConfig(): void {
  const groups = [
    {
      name: "Google Drive",
      keys: {
        GOOGLE_SERVICE_ACCOUNT_EMAIL: config.googleDrive.serviceAccountEmail,
        GOOGLE_PRIVATE_KEY: config.googleDrive.privateKey,
        GOOGLE_DRIVE_FOLDER_ID: config.googleDrive.folderId,
      },
      note: "ภาพเกียรติบัตรจะเก็บไว้ที่เซิร์ฟเวอร์เท่านั้น ไม่ขึ้น Drive",
    },
    {
      name: "LINE",
      keys: {
        LINE_CHANNEL_SECRET: config.line.channelSecret,
        LINE_CHANNEL_ACCESS_TOKEN: config.line.channelAccessToken,
      },
      note: "webhook จะตอบ 503 ครูส่งเกียรติบัตรเข้ามาไม่ได้",
    },
  ];

  for (const group of groups) {
    const entries = Object.entries(group.keys);
    const missing = entries.filter(([, value]) => !value).map(([key]) => key);

    // ค่าที่ยังเป็นคำอธิบาย ไม่ใช่ค่าจริง — คัดลอกตัวอย่างมาวางทั้งบรรทัด
    // เป็นความผิดพลาดที่เกิดง่ายมากและอาการเหมือนตั้งค่าครบทุกอย่าง
    const placeholder = entries
      .filter(([, value]) => value && looksLikePlaceholder(value))
      .map(([key]) => key);

    if (placeholder.length > 0) {
      console.warn(
        `[warn] ${group.name}: ค่าของ ${placeholder.join(", ")} ดูเหมือนยังเป็นตัวอย่าง ไม่ใช่ค่าจริง\n` +
          `       แก้ใน .env ให้เป็นค่าที่คัดลอกมาจากหน้าเว็บผู้ให้บริการ`,
      );
    }

    // ไม่ได้ตั้งเลยทั้งกลุ่ม = ตั้งใจปิด ไม่ต้องเตือน
    if (missing.length === 0 || missing.length === entries.length) continue;

    console.warn(
      `[warn] ตั้งค่า ${group.name} ไม่ครบ ขาด: ${missing.join(", ")}\n` +
        `       ฟีเจอร์นี้ถูกปิดไว้ — ${group.note}`,
    );
  }
}

/** ค่าที่ยังไม่ได้แทนที่ — มีวงเล็บมุม อักษรไทย หรือ xxx ปนอยู่ */
function looksLikePlaceholder(value: string): boolean {
  return (
    value.includes("<") ||
    value.includes(">") ||
    /[฀-๿]/.test(value) ||
    /^x+$/i.test(value)
  );
}

async function main(): Promise<void> {
  await mkdir(config.storageDir, { recursive: true });

  await runMigrations();

  /**
   * ค่าเอเจ้นท์/สกิลที่แก้จากหน้า dashboard — โหลดเข้าแคชก่อนรับงานใบแรก
   *
   * ต้องอยู่หลัง migration (ตารางอาจเพิ่งถูกสร้าง) และก่อน startWorker
   * ไม่งั้นงานใบแรกหลังรีสตาร์ตจะใช้ค่าจากโค้ดทั้งที่เจ้าของระบบแก้ไว้แล้ว
   */
  await Promise.all([loadAgentOverrides(), loadSkillOverrides()]);

  await startQueue();

  /**
   * งานที่ค้างจากการปิดเซิร์ฟเวอร์ครั้งก่อน — ส่งกลับเข้าคิวให้ทำใหม่
   *
   * ต้องทำหลัง startQueue เพราะต้องใช้คิวส่งงานกลับ และต้องทำก่อน startWorker
   * ไม่งั้น worker จะเริ่มหยิบงานตั้งแต่ยังกู้ไม่เสร็จ
   */
  const stale = await recoverStaleRunningTasks(enqueueTask);
  if (stale.requeued > 0) {
    console.log(`[boot] ส่งงานที่ค้างจากการรีสตาร์ตกลับเข้าคิว ${stale.requeued} งาน`);
  }
  if (stale.failed > 0) {
    console.log(`[boot] ปิดงานที่ค้างซ้ำสองครั้ง ${stale.failed} งาน`);
  }

  await startWorker();

  // Second Brain: ตารางทุกครึ่งชั่วโมง + หนึ่งรอบหลังบูต (รอ Discord พร้อมก่อน ลิงก์เธรดจะได้ครบ)
  await scheduleVaultSync();
  requestVaultSync(30_000);

  const paused = config.myoffice.enabled ? await scoutPause() : undefined;
  if (paused) {
    // เบรกถูกดึงไว้ตั้งแต่ก่อนรีสตาร์ต (ล็อกอินไม่ผ่าน) — deploy ไม่ใช่การอนุญาตให้ลองใหม่
    await unscheduleMyOfficeCheck().catch(() => undefined);
    console.log(
      `[scout] หยุดเฝ้าดู MyOffice ไว้ตั้งแต่ ${paused.at} (${paused.reason}) — เปิดด้วย /หนังสือ เปิด`,
    );
  } else if (config.myoffice.enabled) {
    await scheduleMyOfficeCheck(config.myoffice.checkCron);
  } else {
    await unscheduleMyOfficeCheck().catch(() => undefined);
    console.log("[scout] ปิดการเฝ้าดู MyOffice อยู่ (ตั้ง MYOFFICE_SCOUT_ENABLED=true เพื่อเปิด)");
  }

  /**
   * อุ่นโฟลเดอร์คลังภาพไว้ตั้งแต่บูต ไม่รอให้ครูกดปุ่มแล้วค่อยหา
   *
   * ปุ่ม "คลังภาพ" บน LINE ต้องตอบทันที แต่การหาโฟลเดอร์คือการยิง Drive
   * สี่ห้าครั้ง (ขอ token → หาปีงบ → หาหมวดอีกสาม) ครูคนแรกหลัง deploy ทุกครั้ง
   * จึงต้องรอทั้งชุดนั้น ซึ่งนานพอที่ replyToken ของ LINE จะหมดอายุได้
   *
   * ไม่ await — Drive ล่มหรือยังไม่ได้ตั้งค่าต้องไม่กันไม่ให้ระบบขึ้น
   */
  void ensureGalleryRoot()
    .then((id) => {
      if (id) console.log("[drive] คลังภาพพร้อมแล้ว");
    })
    .catch((error: unknown) => console.error("[drive] เตรียมคลังภาพไม่สำเร็จ:", error));

  const app = await buildServer();
  await app.listen({ port: config.port, host: config.host });
  console.log(`[api] ฟังอยู่ที่ ${config.apiBaseUrl}`);

  await startDiscordBot();

  if (!hasApiKey()) {
    console.warn(
      "[warn] ยังไม่ได้ตั้ง ANTHROPIC_API_KEY — งานที่ส่งเข้ามาจะล้มเหลวทุกงาน",
    );
  }

  warnPartialConfig();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[shutdown] ได้รับ ${signal} กำลังปิดระบบ...`);

    await stopDiscordBot().catch(() => undefined);
    await app.close().catch(() => undefined);
    await stopQueue().catch(() => undefined);
    await closeDb().catch(() => undefined);

    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  console.error("[fatal] เริ่มระบบไม่สำเร็จ:", error);
  process.exit(1);
});
