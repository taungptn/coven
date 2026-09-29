import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import dotenv from "dotenv";
import { z } from "zod";

const here = dirname(fileURLToPath(import.meta.url));

/** root ของ monorepo — apps/server/src -> ../../.. */
export const PROJECT_ROOT = resolve(here, "../../..");

// quiet: ปิดแบนเนอร์โฆษณาของ dotenv v17 ที่พ่นทุกครั้งที่รัน
dotenv.config({ path: resolve(PROJECT_ROOT, ".env"), quiet: true });

/** ค่าว่างใน .env ให้ถือว่า "ไม่ได้ตั้ง" — คนมักลบค่าแล้วเหลือ KEY= ไว้ */
const optionalString = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
  });

const envSchema = z.object({
  ANTHROPIC_API_KEY: optionalString,
  DATABASE_URL: z
    .string()
    .min(1, "ต้องตั้ง DATABASE_URL (ดูตัวอย่างใน .env.example)"),
  PORT: z.coerce.number().int().positive().default(3001),
  // ในเครื่องตัวเองผูกกับ localhost เพื่อไม่ให้เปิดออกเน็ตโดยไม่ตั้งใจ
  // ใน Docker ต้องเป็น 0.0.0.0 ไม่งั้น reverse proxy ต่อเข้าไม่ได้
  HOST: z.string().default("127.0.0.1"),
  STORAGE_DIR: z.string().default("data/storage"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace"])
    .default("info"),
  DISCORD_BOT_TOKEN: optionalString,
  DISCORD_OWNER_ID: optionalString,
  DISCORD_CHANNEL_FODFOD: optionalString,
  DISCORD_CHANNEL_JOB_UPDATES: optionalString,
  DISCORD_CHANNEL_ALERTS: optionalString,
  DISCORD_CHANNEL_LOGS: optionalString,
  DISCORD_CHANNEL_WEB_MONITOR: optionalString,
  DISCORD_CHANNEL_LINE: optionalString,
  /**
   * ที่อยู่สาธารณะของระบบ — ใช้ประกอบลิงก์ที่ส่งออกไปทาง LINE
   *
   * ตั้งค่าเริ่มต้นไว้เลยเพราะโดเมนตายตัวมาตั้งแต่ต้น และการลืมตั้งค่านี้
   * ทำให้ลิงก์ที่ส่งหาครูพังทั้งหมดโดยที่ระบบไม่ฟ้องอะไรสักคำ
   */
  PUBLIC_BASE_URL: z.string().default("https://ai.taungs.com"),
  MYOFFICE_BASE_URL: z.string().default("https://myoffice-mpp3.org"),
  MYOFFICE_USER: optionalString,
  MYOFFICE_PASSWORD: optionalString,
  // ตรวจทุกครึ่งชั่วโมงเฉพาะเวลาราชการ 08:00–16:30 (เขตเวลาไทย) — เจ้าของระบบสั่งเมื่อ ๒๙ ก.ย. ๖๙
  // นอกเวลานี้ไม่มีใครส่งหนังสือ การตรวจจึงเปลืองเปล่า
  // ตรวจถี่ขึ้นไม่ได้แปลว่าล็อกอินถี่ขึ้น — ตัวเชื่อมต่อใช้ session เดิมจนหมดอายุ (ราวสามชั่วโมง)
  MYOFFICE_CHECK_CRON: z.string().default("0,30 8-16 * * *"),
  // สวิตช์ปิดการเฝ้าดู โดยไม่ต้องลบรหัสผ่านออกจาก .env
  //
  // บัญชีเคยถูกบล็อก (ส.ค. ๖๙) จากการล็อกอินผิดซ้ำ — Docker Compose กลืน `$` ในรหัสผ่าน
  // แก้แล้วด้วยการ mount .env ให้ dotenv อ่านเอง · เจ้าของระบบสั่งเปิดกลับ ๒๙ ก.ย. ๖๙
  // ตอนนี้มีเบรก: ล็อกอินไม่ผ่านครั้งเดียว หยุดทั้งตารางจนกว่าจะสั่ง `/หนังสือ เปิด`
  // (integrations/myoffice/guard.ts) ใส่ false เมื่อไม่อยากให้ระบบไปแตะเว็บโรงเรียนเลย
  MYOFFICE_SCOUT_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  LINE_CHANNEL_SECRET: optionalString,
  LINE_CHANNEL_ACCESS_TOKEN: optionalString,
  /** channel id ของ LINE Login channel — คนละตัวกับ Messaging API ใช้ตรวจ ID token */
  LINE_LOGIN_CHANNEL_ID: optionalString,
  /** id ของ LIFF app ที่ชี้มาที่ /me */
  LIFF_ID: optionalString,
  /**
   * ทางเข้าหน้าครูแบบไม่ผ่าน LINE สำหรับพัฒนาบนเครื่องตัวเอง — ใส่ staff id ที่จะสวมเป็น
   * ห้ามตั้งบนเซิร์ฟเวอร์จริงเด็ดขาด ใครก็ตามที่เปิดหน้านี้ได้จะกลายเป็นครูคนนั้นทันที
   */
  TEACHER_DEV_STAFF_ID: z.coerce.number().int().positive().optional(),
  /**
   * staff id ของคนที่ดูและแก้ผลงานของครูทุกคนได้จากหน้า /me (คั่นด้วยจุลภาค)
   *
   * ให้สิทธิ์จาก .env ไม่ใช่จากปุ่มในหน้าเว็บ — สิทธิ์ที่กดให้กันเองได้
   * วันหนึ่งจะมีคนกดให้โดยไม่ตั้งใจ และไม่มีใครรู้ว่ามันเปลี่ยนไปตอนไหน
   */
  TEACHER_ADMIN_STAFF_IDS: optionalString,
  GOOGLE_SERVICE_ACCOUNT_EMAIL: optionalString,
  GOOGLE_PRIVATE_KEY: optionalString,
  GOOGLE_DRIVE_FOLDER_ID: optionalString,
  /** id ของโฟลเดอร์คลังภาพ — ใส่แล้วปุ่มบนเมนูลัดยิงไป Drive ตรง ๆ ไม่ผ่านเซิร์ฟเวอร์ */
  GOOGLE_DRIVE_GALLERY_FOLDER_ID: optionalString,
  GOOGLE_DRIVE_SHARED_DRIVE_ID: optionalString,
  GOOGLE_IMPERSONATE_EMAIL: optionalString,
  ADMIN_PASSWORD: optionalString,
  /**
   * เพดานค่าใช้จ่ายต่อ "งานหนึ่งชิ้น" (task แม่ + ลูกทุกขั้นรวมกัน) หน่วยเป็น USD
   *
   * ต้องมีตั้งแต่ก่อนมีสายพานหลายขั้นจริง เพราะงานหนึ่งชิ้นแตกลูกได้หลายใบ
   * แต่ละใบดูไม่แพงเลยเมื่อมองเดี่ยว ๆ — ที่บานคือผลรวมซึ่งไม่มีใครเห็นระหว่างทาง
   * ตั้ง 0 = ไม่จำกัด (ไม่แนะนำ)
   */
  AGENT_JOB_BUDGET_USD: z.coerce.number().nonnegative().default(1),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  throw new Error(`ตั้งค่า environment ไม่ครบ:\n${issues}`);
}

const env = parsed.data;

const storageDir = isAbsolute(env.STORAGE_DIR)
  ? env.STORAGE_DIR
  : resolve(PROJECT_ROOT, env.STORAGE_DIR);

/**
 * Discord ทำงานเมื่อมี token กับ owner — ขาดอย่างใดอย่างหนึ่ง = ปิด bot ไปเลย
 * ระบบส่วนอื่นยังเดินได้ปกติ
 *
 * **ไม่บังคับห้องหลัก (DISCORD_CHANNEL_FODFOD) แล้ว** ห้องทั้งหมดตั้งได้จาก /admin/agents
 * (ตาราง agent_routes) — เดิมห้องนี้เป็นเงื่อนไขเปิดระบบ เจ้าของระบบลบห้องใน Discord
 * ทิ้งหมดมาสองรอบแล้ว ถ้าลบบรรทัดนี้ออกจาก .env ตามไปด้วย Discord จะดับทั้งระบบ
 * ทั้งห้องแจ้งเตือนและห้องค่าใช้จ่ายที่ยังอยู่ดี ๆ
 */
const discordEnabled = Boolean(env.DISCORD_BOT_TOKEN && env.DISCORD_OWNER_ID);

/**
 * ที่วางไฟล์บน Drive — ตั้งค่าเดียวก็พอ
 *
 * กรณีที่ใช้จริงคือวางไว้ที่รากของ Shared Drive ซึ่ง id ของไดรฟ์
 * ทำหน้าที่เป็นโฟลเดอร์รากอยู่แล้ว จึงเป็นค่าเดียวกัน ไม่ต้องกรอกซ้ำสองช่อง
 * (จะแยกกันก็ต่อเมื่ออยากวางในโฟลเดอร์ย่อยของไดรฟ์นั้น)
 */
const driveFolderId =
  env.GOOGLE_DRIVE_FOLDER_ID ?? env.GOOGLE_DRIVE_SHARED_DRIVE_ID;

/**
 * id ของโฟลเดอร์คลังภาพ — ใส่เพื่อให้ปุ่มบนเมนูลัดยิงไป Drive ตรง ๆ
 *
 * ระบบหา id นี้เจอเองแล้วจำไว้ในฐานข้อมูล (ดู ensureGalleryRoot) แต่สคริปต์
 * ติดตั้งเมนูรันจากเครื่องพัฒนาซึ่งต่อฐานข้อมูลบน VPS ไม่ได้ จึงต้องบอกผ่าน .env
 * ของเครื่องนั้น — ใส่แล้วปุ่มกลายเป็นลิงก์ตรง ไม่ต้องวิ่งผ่านเซิร์ฟเวอร์เลย
 * ไม่ใส่ก็ยังใช้ได้ ปุ่มจะเป็น postback ที่เซิร์ฟเวอร์ตอบด้วยการ์ดแทน
 */
const galleryFolderId = env.GOOGLE_DRIVE_GALLERY_FOLDER_ID;

/**
 * id ของ Shared Drive ใช้จำกัดขอบเขตตอนค้นหา ไม่ได้จำเป็นต่อการอัป
 *
 * id ของ Shared Drive ขึ้นต้นด้วย "0A" เสมอ ต่างจากโฟลเดอร์ธรรมดา
 * จึงเดาให้ได้เองเมื่อผู้ใช้กรอกมาแค่ช่องเดียว — ผิดพลาดก็แค่ค้นช้าลงนิดหน่อย
 * ไม่กระทบความถูกต้อง เพราะการค้นส่ง includeItemsFromAllDrives ไปเสมออยู่แล้ว
 */
const sharedDriveId =
  env.GOOGLE_DRIVE_SHARED_DRIVE_ID ??
  (driveFolderId?.startsWith("0A") ? driveFolderId : undefined);

export const config = {
  projectRoot: PROJECT_ROOT,
  anthropicApiKey: env.ANTHROPIC_API_KEY,
  databaseUrl: env.DATABASE_URL,
  port: env.PORT,
  host: env.HOST,
  storageDir,
  logLevel: env.LOG_LEVEL,
  apiBaseUrl: `http://127.0.0.1:${env.PORT}`,
  agents: {
    /** 0 = ไม่จำกัด */
    jobBudgetUsd: env.AGENT_JOB_BUDGET_USD,
  },
  discord: {
    enabled: discordEnabled,
    token: env.DISCORD_BOT_TOKEN,
    ownerId: env.DISCORD_OWNER_ID,
    channels: {
      fodfod: env.DISCORD_CHANNEL_FODFOD,
      jobUpdates: env.DISCORD_CHANNEL_JOB_UPDATES,
      alerts: env.DISCORD_CHANNEL_ALERTS,
      logs: env.DISCORD_CHANNEL_LOGS,
      webMonitor: env.DISCORD_CHANNEL_WEB_MONITOR,
      lineActivity: env.DISCORD_CHANNEL_LINE,
    },
  },
  myoffice: {
    /** ต้องมีทั้ง user และ password ถึงจะเปิดการเฝ้าดู */
    enabled: env.MYOFFICE_SCOUT_ENABLED && (Boolean(env.MYOFFICE_USER && env.MYOFFICE_PASSWORD)),
    baseUrl: env.MYOFFICE_BASE_URL.replace(/\/+$/, ""),
    username: env.MYOFFICE_USER,
    password: env.MYOFFICE_PASSWORD,
    checkCron: env.MYOFFICE_CHECK_CRON,
  },
  line: {
    /**
     * ต้องมีทั้ง secret และ token ถึงจะเปิด webhook
     * ขาดอย่างใดอย่างหนึ่ง = route ตอบ 503 และ bot ส่งข้อความไม่ได้
     * ส่วนอื่นของระบบยังเดินได้ปกติ
     */
    enabled: Boolean(env.LINE_CHANNEL_SECRET && env.LINE_CHANNEL_ACCESS_TOKEN),
    channelSecret: env.LINE_CHANNEL_SECRET,
    channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN,
  },
  googleDrive: {
    /**
     * ต้องมีบัญชี (email + key) และรู้ว่าจะวางไฟล์ที่ไหน
     * ขาดอย่างใดอย่างหนึ่ง = เก็บภาพไว้ที่เซิร์ฟเวอร์เฉย ๆ ระบบยังทำงานได้ปกติ
     */
    enabled: Boolean(
      env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
        env.GOOGLE_PRIVATE_KEY &&
        driveFolderId,
    ),
    serviceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    // ใน .env ขึ้นบรรทัดใหม่จริงไม่ได้ จึงเก็บเป็น \n สองตัวอักษร ต้องแปลงกลับก่อนใช้เซ็น
    privateKey: env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    folderId: driveFolderId,
    galleryFolderId,
    sharedDriveId: sharedDriveId,
    /**
     * ใส่เมื่อ *ไม่ได้* ใช้ Shared Drive — อีเมลของคนที่ให้สวมสิทธิ์แทน
     * ต้องเปิด domain-wide delegation ในหน้าแอดมิน Workspace ก่อนถึงจะใช้ได้
     */
    impersonateEmail: env.GOOGLE_IMPERSONATE_EMAIL,
  },
  teacher: {
    /**
     * หน้าครูเปิดใช้ได้เมื่อมีทั้ง LIFF app และ channel ที่ใช้ตรวจ ID token
     * ขาดอย่างใดอย่างหนึ่ง = ไม่ลงทะเบียน route (ยกเว้นเปิดทางเข้าแบบ dev ไว้)
     */
    enabled: Boolean(env.LIFF_ID && env.LINE_LOGIN_CHANNEL_ID),
    liffId: env.LIFF_ID,
    loginChannelId: env.LINE_LOGIN_CHANNEL_ID,
    devStaffId: env.TEACHER_DEV_STAFF_ID,
    adminStaffIds: (env.TEACHER_ADMIN_STAFF_IDS ?? "")
      .split(",")
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0),
  },
  publicBaseUrl: env.PUBLIC_BASE_URL.replace(/\/+$/, ""),
  admin: {
    /**
     * ไม่ตั้งรหัสผ่าน = ปิดหน้า dashboard ทั้งหมด
     * ตั้งใจให้ต้องตั้งใจเปิด ไม่ใช่เปิดทิ้งไว้โดยไม่รู้ตัว
     * เพราะหน้านี้แก้และลบข้อมูลของครูทุกคนได้
     */
    enabled: Boolean(env.ADMIN_PASSWORD),
    password: env.ADMIN_PASSWORD,
  },
} as const;

