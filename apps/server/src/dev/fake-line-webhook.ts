/**
 * ยิง webhook ปลอมเข้า /webhook/line เพื่อทดสอบบนเครื่องตัวเอง
 *
 * คำนวณลายเซ็นจริงด้วย LINE_CHANNEL_SECRET ใน .env จึงได้ทดสอบทั้ง route จริง
 * การตรวจลายเซ็นจริง และ handler จริง โดยไม่ต้องมีบัญชี LINE และไม่ต้อง deploy
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/fake-line-webhook.ts "สวัสดี"
 *   pnpm --filter @ai-office/server exec tsx src/dev/fake-line-webhook.ts --image ~/Downloads/cert.jpg
 *   pnpm --filter @ai-office/server exec tsx src/dev/fake-line-webhook.ts --follow
 *   pnpm --filter @ai-office/server exec tsx src/dev/fake-line-webhook.ts --menu leave_check
 *   pnpm --filter @ai-office/server exec tsx src/dev/fake-line-webhook.ts --verify
 *   pnpm --filter @ai-office/server exec tsx src/dev/fake-line-webhook.ts --bad-signature
 */
import { createHmac } from "node:crypto";

import { config } from "../config.js";
import { POSTBACK_PREFIX } from "../line/rich-menu.js";
import {
  LINE_VERIFY_REPLY_TOKEN,
  type LineWebhookBody,
  type LineWebhookEvent,
} from "../line/types.js";

/** ผู้ใช้ปลอมประจำเครื่องทดสอบ — คงที่เพื่อให้บทสนทนาต่อเนื่องกันได้ */
const FAKE_USER_ID = "Udev0000000000000000000000000001";

function fakeToken(seed: number): string {
  return seed.toString(16).padStart(32, "0").slice(0, 32);
}

function buildEvent(argv: string[]): LineWebhookEvent | undefined {
  const now = Date.now();
  const base = {
    source: { type: "user" as const, userId: FAKE_USER_ID },
    timestamp: now,
    deliveryContext: { isRedelivery: false },
  };

  if (argv.includes("--verify")) {
    return {
      ...base,
      type: "message",
      replyToken: LINE_VERIFY_REPLY_TOKEN,
      message: { id: "0", type: "text", text: "" },
    };
  }

  if (argv.includes("--follow")) {
    return { ...base, type: "follow", replyToken: fakeToken(now) };
  }

  // กดปุ่มบนเมนูลัด — id ตรงกับ MenuActionId ใน line/rich-menu.ts
  const menuIndex = argv.indexOf("--menu");
  if (menuIndex !== -1) {
    const id = argv[menuIndex + 1];
    if (!id) {
      console.error("ต้องระบุ id ของปุ่มหลัง --menu (เช่น leave_check)");
      return undefined;
    }
    return {
      ...base,
      type: "postback",
      replyToken: fakeToken(now),
      postback: { data: `${POSTBACK_PREFIX}${id}` },
    };
  }

  const imageIndex = argv.indexOf("--image");
  if (imageIndex !== -1) {
    const path = argv[imageIndex + 1];
    if (!path) {
      console.error("ต้องระบุ path ของรูปหลัง --image");
      return undefined;
    }
    // ส่ง path ผ่าน messageId — handler ฝั่งทดสอบจะอ่านไฟล์จากดิสก์แทนการโหลดจาก LINE
    return {
      ...base,
      type: "message",
      replyToken: fakeToken(now),
      message: { id: `file://${path}`, type: "image" },
    };
  }

  const text = argv.find((arg) => !arg.startsWith("--")) ?? "สวัสดี";
  return {
    ...base,
    type: "message",
    replyToken: fakeToken(now),
    message: { id: String(now), type: "text", text },
  };
}

async function main(): Promise<void> {
  const secret = config.line.channelSecret;
  if (!secret) {
    console.error(
      "ยังไม่ได้ตั้ง LINE_CHANNEL_SECRET ใน .env — สคริปต์นี้ต้องใช้เพื่อคำนวณลายเซ็น",
    );
    process.exitCode = 1;
    return;
  }

  const argv = process.argv.slice(2);
  const event = buildEvent(argv);
  if (!event) {
    process.exitCode = 1;
    return;
  }

  const body: LineWebhookBody = {
    destination: "Udevdestination",
    events: argv.includes("--empty") ? [] : [event],
  };
  const raw = Buffer.from(JSON.stringify(body), "utf8");
  const signature = createHmac("sha256", secret).update(raw).digest("base64");

  const url = `${config.apiBaseUrl}/webhook/line`;
  console.log(`[fake-line] POST ${url}`);
  console.log(`[fake-line] body: ${raw.toString("utf8")}`);

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-line-signature": signature,
    },
    body: raw,
  });
  const text = await response.text().catch(() => "");
  console.log(`[fake-line] ← HTTP ${response.status} ${text}`);

  if (argv.includes("--bad-signature")) {
    const bad = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-line-signature": "ZmFrZXNpZ25hdHVyZQ==",
      },
      body: raw,
    });
    console.log(`[fake-line] ลายเซ็นผิด → HTTP ${bad.status} (ควรได้ 401)`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
