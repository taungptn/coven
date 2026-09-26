import { createHash } from "node:crypto";

import { fiscalYear, findSavedRecordByImage, thaiDate } from "../db/records.js";
import { addTaskEvent, addTaskFile, createTask } from "../db/repo.js";
import { deactivateLineAccount, findLinkedStaff } from "../db/staff.js";
import { getReply, getTemplate, type TemplateKey } from "../db/templates.js";
import { reportLineActivity } from "../discord/notify.js";
import { enqueueTask } from "../queue/index.js";
import { guessMimeType, storeTaskFile } from "../storage/files.js";
import { galleryFolderUrl } from "../integrations/drive/folders.js";
import { getLineClient } from "./client.js";
import { handleTeacherText } from "./commands.js";
import { askName, handleEnrollmentMessage } from "./enrollment.js";
import { toLineSourceRef } from "./notify.js";
import { rememberReplyToken } from "./reply-tokens.js";
import { type MenuActionId, parseMenuPostback } from "./rich-menu.js";
import {
  LINE_VERIFY_REPLY_TOKEN,
  type LineOutgoingMessage,
  type LineWebhookEvent,
} from "./types.js";

/** agent ที่รับงานจาก LINE — ตรึงไว้ ห้ามใช้ DEFAULT_AGENT_ID */
const MOODSAN_AGENT_ID = "moodsan";

/** รูปใหญ่กว่านี้ไม่ดาวน์โหลด */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const DEFAULT_PROMPT_WITH_IMAGE = "ช่วยอ่านเกียรติบัตรใบนี้ให้หน่อย";

/** ตัวที่ handler ต้องใช้จากภายนอก — แยกออกมาเพื่อให้สคริปต์ทดสอบยัดของปลอมเข้ามาได้ */
export interface LineHandlerDeps {
  reply: (replyToken: string, messages: LineOutgoingMessage[]) => Promise<void>;
  fetchContent: (
    messageId: string,
  ) => Promise<{ data: Buffer; mimeType: string }>;
}

function defaultDeps(): LineHandlerDeps | undefined {
  const client = getLineClient();
  if (!client) return undefined;
  return {
    reply: (token, messages) => client.reply(token, messages),
    fetchContent: (messageId) => client.fetchContent(messageId),
  };
}

/**
 * จัดการ event ที่ LINE ส่งมา
 *
 * ถูกเรียกแบบ fire-and-forget หลัง route ตอบ 200 ไปแล้ว
 * จึงต้องไม่โยน error ออกไปให้ใครรับ — จับแล้ว log เองทุกตัว
 */
export async function handleLineEvents(
  events: LineWebhookEvent[],
  deps: LineHandlerDeps | undefined = defaultDeps(),
): Promise<void> {
  if (!deps) {
    console.warn("[line] ยังไม่ได้ตั้งค่า LINE — ข้าม event ทั้งหมด");
    return;
  }

  for (const event of events) {
    try {
      await handleOne(event, deps);
    } catch (error) {
      console.error("[line] จัดการ event ไม่สำเร็จ:", error);
    }
  }
}

async function handleOne(
  event: LineWebhookEvent,
  deps: LineHandlerDeps,
): Promise<void> {
  // LINE ส่งซ้ำเมื่อรอบก่อนไม่สำเร็จ — เราตอบ 200 เสมอจึงแทบไม่เกิด
  // แต่ถ้าเกิด การบันทึกเกียรติบัตรซ้ำแย่กว่าการให้ครูส่งใหม่
  if (event.deliveryContext?.isRedelivery === true) {
    console.log("[line] ข้าม event ที่ส่งซ้ำ");
    return;
  }

  // ปุ่ม Verify ในหน้า console ยิง event ปลอมพร้อมโทเคนศูนย์ ๓๒ ตัว
  if (event.replyToken === LINE_VERIFY_REPLY_TOKEN) return;

  // เกียรติบัตรเป็นเรื่องส่วนบุคคล ห้องกลุ่มไม่มีเจ้าของคนเดียว จึงไม่รับ
  if (event.source.type !== "user" || !event.source.userId) return;

  const { userId } = event.source;

  switch (event.type) {
    case "follow":
      if (event.replyToken) {
        const linked = await findLinkedStaff(userId);
        await deps.reply(event.replyToken, [
          {
            type: "text",
            text: linked
              ? await getTemplate("welcome_back", { "ชื่อครู": linked.fullName })
              : await askName(),
          },
        ]);
      }
      return;

    case "unfollow":
      // ปิดบัญชีไว้ แต่ไม่ลบทิ้ง — ผลงานที่บันทึกไว้ยังต้องผูกกับครูคนเดิม
      await deactivateLineAccount(userId).catch(() => undefined);
      console.log(`[line] ผู้ใช้ ${userId.slice(0, 8)}… เลิกติดตาม`);
      return;

    case "message":
      await handleMessage(event, userId, deps);
      return;

    case "postback":
      await handlePostback(event, userId, deps);
      return;

    default:
      return;
  }
}

/** ปุ่มบนเมนูลัดตอบด้วยข้อความล้วน — แก้ข้อความได้ที่หน้า dashboard */
const MENU_TEMPLATES: Record<MenuActionId, TemplateKey> = {
  activity_report: "menu_activity_report",
  review_records: "menu_review_records",
  gallery: "menu_gallery",
  leave_check: "menu_leave_check",
  hr_forms: "menu_hr_forms",
};

/**
 * ปุ่มคลังภาพตอบด้วยลิงก์โฟลเดอร์จริง ไม่ใช่ข้อความตายตัว
 *
 * โฟลเดอร์เกิดใหม่ทุกปีงบ ถ้าเขียนลิงก์ไว้ในเทมเพลตก็ต้องมาแก้ทุกวันที่ ๑ ตุลาคม
 * ซึ่งจะลืมแน่นอน แล้วครูจะกดไปเจอโฟลเดอร์ปีที่แล้วโดยไม่มีอะไรบอก
 *
 * ตั้งค่า Drive ไม่ครบก็ถอยไปใช้เทมเพลตตามปกติ ไม่ใช่ตอบเงียบ
 */
/**
 * การ์ดคลังภาพ — ใช้กับ postback จากเมนูรุ่นเก่าที่ยังค้างในเครื่องครูเท่านั้น
 *
 * เมนูปัจจุบันเป็นลิงก์ตรงไป Drive ไม่วิ่งผ่านเซิร์ฟเวอร์ และคำตอบของคำที่ครู
 * พิมพ์เข้ามาย้ายไปตั้งใน LINE OA Manager แล้ว (ตอบกลับอัตโนมัติ) เพราะ LINE
 * ตอบเองจากเครื่องของ LINE ซึ่งเร็วกว่าการวิ่งมาหาเราแล้วกลับเสมอ
 *
 * **ห้ามเพิ่มคำหลักที่ตอบเรื่องคลังภาพกลับเข้ามาที่นี่** ถ้าคำนั้นตั้งไว้ใน
 * OA Manager แล้ว ครูจะได้คำตอบสองครั้งต่อการพิมพ์หนึ่งครั้ง
 */
async function galleryMessage(): Promise<LineOutgoingMessage> {
  /**
   * ไม่ถาม Drive ตอนกด — id ของโฟลเดอร์ตายตัว อ่านจาก .env หรือฐานข้อมูลพอ
   * (เดิมค้นจากชื่อทุกครั้งที่บูตใหม่ ๖ วินาที ตกใส่ครูคนที่กดพอดีช่วงนั้น)
   */
  const url = await galleryFolderUrl();
  if (!url) {
    return { type: "text", text: await getTemplate("menu_gallery") };
  }

  return {
    type: "flex",
    // ครูเห็นบรรทัดนี้ในรายการแชทและในการแจ้งเตือน ต้องบอกได้ว่าคืออะไร
    altText: "คลังภาพเกียรติบัตร",
    contents: {
      type: "bubble",
      header: {
        type: "box",
        layout: "vertical",
        paddingAll: "16px",
        backgroundColor: "#C9600F",
        contents: [
          {
            type: "text",
            text: "คลังภาพเกียรติบัตร",
            color: "#FFFFFF",
            weight: "bold",
            size: "lg",
          },
        ],
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "16px",
        contents: [
          {
            type: "text",
            text: "ไดร์ฟรวมทุกปีงบประมาณของทุกคน",
            size: "sm",
            color: "#33261B",
            wrap: true,
          },
          {
            type: "text",
            text: "พัฒนาตนเอง / รางวัล",
            size: "sm",
            color: "#7B6A57",
            wrap: true,
          },
          {
            type: "button",
            style: "primary",
            color: "#C9600F",
            height: "sm",
            margin: "md",
            action: { type: "uri", label: "เปิดคลังภาพ", uri: url },
          },
        ],
      },
    },
  };
}

/** ชื่อโปรไฟล์ LINE — ล้มเหลวคืน undefined ไม่โยนต่อ */
async function lineDisplayName(userId: string): Promise<string | undefined> {
  const client = getLineClient();
  if (!client) return undefined;
  return client.profileName(userId).catch((error: unknown) => {
    console.error("[line] อ่านชื่อโปรไฟล์ไม่สำเร็จ:", error);
    return undefined;
  });
}

/**
 * ครูกดปุ่มบนเมนูลัดใต้แชท
 *
 * ทุกปุ่มตอบด้วยข้อความจากเทมเพลต ไม่เรียกโมเดลและไม่สร้างงาน — เหตุผลเดียวกับ commands.ts
 * ส่วนปุ่ม "ส่งเกียรติบัตร" ไม่ผ่านทางนี้ เพราะเปิดคลังภาพในเครื่องครูโดยตรง
 * แล้ววนกลับเข้ามาเป็น event ชนิดรูปตามปกติ
 */
async function handlePostback(
  event: LineWebhookEvent,
  userId: string,
  deps: LineHandlerDeps,
): Promise<void> {
  if (!event.replyToken) return;

  const action = parseMenuPostback(event.postback?.data ?? "");
  if (!action) {
    // ปุ่มที่ไม่รู้จัก = เมนูรุ่นเก่าที่ยังค้างอยู่ในเครื่องครู อย่าปล่อยให้เงียบ
    console.warn(`[line] postback ที่ไม่รู้จัก: ${event.postback?.data ?? "(ว่าง)"}`);
    await deps.reply(event.replyToken, [
      { type: "text", text: await getTemplate("out_of_scope") },
    ]);
    return;
  }

  // ยังไม่ผูกบัญชี = ยังไม่รู้ว่าใครกด ต้องผูกก่อนเหมือนทางอื่นทุกทาง
  const linked = await findLinkedStaff(userId);
  if (!linked) {
    await deps.reply(event.replyToken, [{ type: "text", text: await askName() }]);
    return;
  }

  if (action === "gallery") {
    await deps.reply(event.replyToken, [await galleryMessage()]);
    return;
  }

  /**
   * ปิดข้อความของปุ่มนี้ไว้ = ไม่ตอบอะไรเลย ไม่ใช่ตอบด้วยข้อความว่าง
   * ใช้เมื่อย้ายไปให้ LINE ตอบอัตโนมัติแทน ไม่งั้นครูได้คำตอบสองครั้ง
   */
  const text = await getReply(MENU_TEMPLATES[action]);
  if (!text) return;

  await deps.reply(event.replyToken, [{ type: "text", text }]);
}

async function handleMessage(
  event: LineWebhookEvent,
  userId: string,
  deps: LineHandlerDeps,
): Promise<void> {
  const message = event.message;
  if (!message || !event.replyToken) return;

  if (message.type !== "text" && message.type !== "image") {
    const notice = await getReply("unsupported_message");
    if (notice) await deps.reply(event.replyToken, [{ type: "text", text: notice }]);
    return;
  }

  const linked = await findLinkedStaff(userId);

  // ยังไม่ผูกบัญชี — เข้าโหมดผูกบัญชี ไม่สร้างงาน ไม่เรียกโมเดล
  if (!linked) {
    /**
     * ถามชื่อโปรไฟล์ LINE มาใช้ทักทาย — **เฉพาะคนที่ยังไม่ได้ผูกบัญชี**
     *
     * คนที่ผูกแล้วมีชื่อจริงจากทะเบียนบุคลากรอยู่แล้ว ซึ่งดีกว่าชื่อโปรไฟล์เสมอ
     * การถามซ้ำทุกข้อความจึงเป็น round trip ที่ไม่ได้อะไรกลับมา
     *
     * ล้มเหลวก็ทักทายแบบไม่มีชื่อ ไม่ใช่ตอบไม่ได้ — ชื่อเป็นของประดับ
     */
    const displayName = await lineDisplayName(userId);

    if (message.type === "image") {
      await deps.reply(event.replyToken, [
        { type: "text", text: await askName(displayName) },
      ]);
      return;
    }
    const result = await handleEnrollmentMessage({
      lineUserId: userId,
      text: message.text,
      displayName,
    });
    await deps.reply(event.replyToken, [{ type: "text", text: result.text }]);
    return;
  }

  // ── กติกาข้อเดียวของเฟสนี้ ──────────────────────────────
  // รูป = สร้างงานให้โมเดลอ่าน · ข้อความ = จัดการในโค้ด ไม่แตะโมเดล
  if (message.type === "image") {
    await createLineTask({ event, userId, deps, staffName: linked.fullName });
    return;
  }

  /**
   * ครูพิมพ์ข้อความอื่นเข้ามา — ปิดข้อความนี้ไว้ก็เงียบไปเลย
   *
   * นี่คือตัวที่ชนกับ "ตอบกลับอัตโนมัติ" ของ LINE บ่อยที่สุด เพราะคำหลักที่ตั้งไว้
   * ใน OA Manager ก็เป็นข้อความธรรมดาที่วิ่งมาถึงเราด้วย ครูจึงได้ทั้งคำตอบของ
   * LINE และของเราพร้อมกัน
   */
  const fallback = await handleTeacherText();
  if (!fallback) return;

  await deps.reply(event.replyToken, [{ type: "text", text: fallback }]);
}


/**
 * แปลงข้อความ/รูปจาก LINE เป็น task
 *
 * ลำดับเดียวกับ discord/handlers.ts ทุกขั้น: สร้าง task ผ่าน repo ตรง ๆ ไม่ผ่าน HTTP API
 * เก็บไฟล์ แล้วค่อยเข้าคิว — ผลลัพธ์จะเด้งกลับมาที่แชทเองผ่าน notify/index.ts
 */
async function createLineTask(args: {
  event: LineWebhookEvent;
  userId: string;
  deps: LineHandlerDeps;
  /** ชื่อครูที่ผูกบัญชีไว้ — ใช้ในรายงานเข้า Discord ให้อ่านรู้เรื่อง */
  staffName?: string;
}): Promise<void> {
  const { event, userId, deps } = args;
  const message = event.message;
  if (!message || message.type !== "image") return;

  const who = args.staffName ?? `LINE ${userId.slice(0, 8)}`;
  const say = async (text: string): Promise<void> => {
    if (event.replyToken) await deps.reply(event.replyToken, [{ type: "text", text }]);
  };

  /**
   * โหลดรูปมาก่อนสร้างงาน — ต้องรู้ให้ได้ก่อนว่าคุ้มจะอ่านไหม
   *
   * การโหลดรูปจาก LINE ไม่มีค่าใช้จ่าย ส่วนการให้โมเดลอ่านมีทุกครั้ง
   * เงื่อนไขที่ตัดสินได้ด้วยโค้ดจึงต้องตัดสินก่อนเสมอ
   */
  let data: Buffer;
  let mimeType: string;
  try {
    const fetched = await deps.fetchContent(message.id);
    data = fetched.data;
    mimeType = fetched.mimeType;
  } catch (error) {
    console.error("[line] โหลดรูปไม่สำเร็จ:", error);
    await say(await getTemplate("task_failed"));
    return;
  }

  if (data.byteLength > MAX_IMAGE_BYTES) {
    void reportLineActivity(
      `📛 ${who} ส่งรูปใหญ่เกิน ${Math.round(data.byteLength / 1024 / 1024)}MB — ปฏิเสธไป`,
    ).catch(() => undefined);
    await say(await getTemplate("image_too_large"));
    return;
  }

  // ไฟล์เดิมที่เคยบันทึกไปแล้ว — ตอบได้เลยโดยไม่ต้องอ่านซ้ำ
  const sha256 = createHash("sha256").update(data).digest("hex");
  const seen = await findSavedRecordByImage(sha256);
  if (seen) {
    void reportLineActivity(
      `🔁 ${who} ส่งไฟล์เดิมที่บันทึกไปแล้ว — ไม่ได้อ่านซ้ำ\n> ${seen.title}`,
    ).catch(() => undefined);
    await say(
      await getTemplate("record_duplicate", {
        "เรื่อง": seen.title,
        "วันที่": seen.dateText ?? thaiDate(seen.startDate),
      }),
    );
    return;
  }

  const task = await createTask({
    source: "line",
    sourceRef: toLineSourceRef(userId),
    agentId: MOODSAN_AGENT_ID,
    input: DEFAULT_PROMPT_WITH_IMAGE,
  });

  await addTaskEvent(task.id, "queued", "รับงานจาก LINE", {
    lineUserId: userId,
    messageId: message.id,
  });

  // ตั้งชื่อจาก message id ซึ่งไม่ซ้ำกันอยู่แล้ว — storeTaskFile เขียนทับชื่อซ้ำ
  const extension = mimeType.includes("png") ? "png" : "jpg";
  const stored = await storeTaskFile(
    task.id,
    `เกียรติบัตร-${sanitizeMessageId(message.id)}.${extension}`,
    data,
  );
  await addTaskFile({
    taskId: task.id,
    filename: stored.filename,
    storagePath: stored.storagePath,
    mimeType: guessMimeType(stored.filename, mimeType),
    sizeBytes: stored.sizeBytes,
    sha256: stored.sha256,
  });

  // เก็บโทเคนไว้ตอบตอนงานเสร็จ — ตอบด้วยโทเคนไม่กินโควตาข้อความของ OA
  if (event.replyToken) rememberReplyToken(task.id, event.replyToken);

  void reportLineActivity(`📨 ${who} ส่งเกียรติบัตรเข้ามา — กำลังอ่าน`).catch(
    () => undefined,
  );

  await enqueueTask(task.id);

  // จุดสามจุด "กำลังพิมพ์" ให้ครูรู้ว่าระบบรับเรื่องแล้ว — ฟรี ไม่กินโควตา
  const client = getLineClient();
  await client?.showLoading(userId, 30).catch(() => undefined);
}

/** message id ของ LINE เป็นตัวเลขล้วน แต่สคริปต์ทดสอบส่ง file:// มาด้วย */
function sanitizeMessageId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "").slice(-20) || String(Date.now());
}
