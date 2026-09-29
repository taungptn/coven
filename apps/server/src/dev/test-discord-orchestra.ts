/**
 * ตรวจวงเอเจ้นท์ฝั่ง Discord โดยไม่เรียกโมเดล และไม่ต่อ Discord จริง
 *
 * ของที่ผิดแล้วไม่มี error ให้เห็น มีแต่งานไปผิดตัวหรือหายเงียบ:
 *   @ใคร หรือ reply ใคร แล้วงานไปหาอีกตัว
 *   เรียกน้องมุดสังแล้วเงียบ แทนที่จะบอกว่าเรียกไม่ได้
 *   ห้องแจ้งหนังสือมีสองห้อง แล้วหนังสือไปโผล่ห้องไหนก็ได้
 *   เปลี่ยนเจ้าของห้องแล้วห้องแจ้งหนังสือหายไปด้วย
 *
 * เก็บกวาดแถวเส้นทางที่สร้าง และคืนห้องแจ้งหนังสือเดิมของเครื่องนี้ (ถ้ามี) ทุกครั้ง
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-discord-orchestra.ts
 */
import { getAgent } from "../agents/registry.js";
import { closeDb } from "../db/client.js";
import { listRoutes, noticeChannel, resetRoute, setRoute } from "../db/routes.js";
import type { MonitoredDocumentRow } from "../db/schema.js";
import {
  agentFromLabel,
  humanizeMentions,
  mentionedUserIds,
  resolveAddressee,
} from "../discord/addressing.js";
import {
  agentMention,
  clipForShow,
  documentThreadName,
  formatDocumentNotice,
  NOTICES_PER_ROUND,
  workThreadName,
} from "../discord/notify.js";
import { clearWebhookCache, rememberBotUser } from "../discord/voices.js";
import { config } from "../config.js";
import { MyOfficeLoginError } from "../integrations/myoffice/client.js";
import { clearScoutPause, pauseScout, scoutPause } from "../integrations/myoffice/guard.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail });
};

/** บัญชีบอทสมมติ — ไม่ใช่ id จริงของ Discord */
const FODFOD_USER = "100000000000000001";
const GUBGIB_USER = "100000000000000002";
const HUMAN_USER = "100000000000000009";

const users = new Map([
  [FODFOD_USER, "fodfod"],
  [GUBGIB_USER, "gubgib"],
]);
const agentForUser = (id: string): string | undefined => users.get(id);

function who(content: string, repliedAgentId?: string): string {
  const hit = resolveAddressee({ content, repliedAgentId }, agentForUser, getAgent);
  if (!hit) return "-";
  return hit.kind === "agent" ? hit.agentId : `refused:${hit.agent.id}`;
}

const STAMP = Date.now();
const ROOM_A = `test-notice-a-${STAMP}`;
const ROOM_B = `test-notice-b-${STAMP}`;

async function main(): Promise<void> {
  // ── ใครถูกเรียก ─────────────────────────────────────────────────
  expect("@บัญชีกุ้บกิ้บ → กุ้บกิ้บ", who(`<@${GUBGIB_USER}> ช่วยร่าง`) === "gubgib", who(`<@${GUBGIB_USER}> ช่วยร่าง`));
  expect(
    "@แบบมีชื่อเล่น (<@!id>) ก็นับ",
    who(`<@!${GUBGIB_USER}> ช่วยร่าง`) === "gubgib",
    who(`<@!${GUBGIB_USER}> ช่วยร่าง`),
  );
  expect(
    "reply ข้อความกุ้บกิ้บ → กุ้บกิ้บ",
    who("แก้วันที่เป็น ๑๒ ต.ค.", "gubgib") === "gubgib",
    who("แก้วันที่เป็น ๑๒ ต.ค.", "gubgib"),
  );
  expect(
    "@ ชนะ reply — ตอบข้อความกุ้บกิ้บแต่ @โฟ้ดโฟ้ด = โฟ้ดโฟ้ด",
    who(`<@${FODFOD_USER}> ดูอันนี้หน่อย`, "gubgib") === "fodfod",
    who(`<@${FODFOD_USER}> ดูอันนี้หน่อย`, "gubgib"),
  );
  expect(
    "@คน ไม่ถือว่าเรียกเอเจ้นท์ ข้ามไปดูทางอื่นต่อ",
    who(`<@${HUMAN_USER}> ส่งให้แล้ว`, "gubgib") === "gubgib",
    who(`<@${HUMAN_USER}> ส่งให้แล้ว`, "gubgib"),
  );
  expect("พิมพ์ @กุ้บกิ้บ ขึ้นต้น → กุ้บกิ้บ", who("@กุ้บกิ้บ ช่วยดูหน่อย") === "gubgib", who("@กุ้บกิ้บ ช่วยดูหน่อย"));
  expect("พิมพ์ @Gubgib (อังกฤษ ตัวใหญ่) ก็รู้จัก", who("@Gubgib hi") === "gubgib", who("@Gubgib hi"));
  expect(
    "@ กลางประโยคเป็นการพูดถึง ไม่ใช่การเรียก",
    who("เดี๋ยวให้ @กุ้บกิ้บ ดูต่อ") === "-",
    who("เดี๋ยวให้ @กุ้บกิ้บ ดูต่อ"),
  );
  expect(
    "เรียกน้องมุดสัง → ถูกปฏิเสธพร้อมบอกว่าเป็นใคร ไม่ใช่เงียบ",
    who("@น้องมุดสัง อ่านใบนี้") === "refused:moodsan",
    who("@น้องมุดสัง อ่านใบนี้"),
  );
  expect("ไม่มีสัญญาณอะไรเลย → ไม่ได้เรียกใคร", who("สวัสดี") === "-", who("สวัสดี"));

  expect(
    "อ่าน @ ตามลำดับที่ปรากฏ",
    mentionedUserIds(`<@${GUBGIB_USER}> กับ <@!${FODFOD_USER}>`).join(",") ===
      `${GUBGIB_USER},${FODFOD_USER}`,
    mentionedUserIds(`<@${GUBGIB_USER}> กับ <@!${FODFOD_USER}>`).join(","),
  );

  expect(
    "ป้ายชื่อของบอทหลัก → เจ้าของป้าย",
    agentFromLabel("**กุ้บกิ้บ**\nร่างเสร็จแล้วครับ") === "gubgib",
    String(agentFromLabel("**กุ้บกิ้บ**\nร่างเสร็จแล้วครับ")),
  );
  expect(
    "ตัวหนากลางข้อความไม่ใช่ป้าย",
    agentFromLabel("ร่าง **กุ้บกิ้บ** แล้ว") === undefined,
    String(agentFromLabel("ร่าง **กุ้บกิ้บ** แล้ว")),
  );

  const readable = humanizeMentions(
    `<@${GUBGIB_USER}> ช่วยหน่อย <@${HUMAN_USER}>`,
    agentForUser,
    (id) => getAgent(id)?.name,
  );
  expect(
    "เลข @ของเอเจ้นท์กลายเป็นชื่อก่อนถึงโมเดล · @คนคงไว้",
    readable === `@กุ้บกิ้บ ช่วยหน่อย <@${HUMAN_USER}>`,
    readable,
  );

  // ── การส่งต่อที่ขึ้นให้เห็น ─────────────────────────────────────
  clearWebhookCache();
  expect(
    "ยังไม่มีบัญชี → เรียกด้วยชื่อตัวหนา",
    agentMention("gubgib") === "**กุ้บกิ้บ**",
    agentMention("gubgib"),
  );
  rememberBotUser(GUBGIB_USER, "gubgib");
  expect(
    "มีบัญชี → @จริง (กดดูโปรไฟล์ได้ และ reply กลับหาถูกตัว)",
    agentMention("gubgib") === `<@${GUBGIB_USER}>`,
    agentMention("gubgib"),
  );
  clearWebhookCache();

  expect(
    "ชื่อเธรดงาน = ชื่อขั้นถ้ามี",
    workThreadName("ร่างคำสั่งไปราชการ", "บรีฟยาว ๆ\nบรรทัดสอง") === "ร่างคำสั่งไปราชการ",
    workThreadName("ร่างคำสั่งไปราชการ", "บรีฟ"),
  );
  expect(
    "ไม่มีชื่อขั้น → บรรทัดแรกของบรีฟ ไม่ใช่ชื่อซ้ำ ๆ ทุกเธรด",
    workThreadName(undefined, "คำสั่งไปราชการ ครูศุภิสิทธิ์\nรายละเอียดในไฟล์แนบ") ===
      "คำสั่งไปราชการ ครูศุภิสิทธิ์",
    workThreadName(undefined, "คำสั่งไปราชการ ครูศุภิสิทธิ์\nรายละเอียดในไฟล์แนบ"),
  );
  expect(
    "ชื่อเธรดงานไม่เกิน ๙๐ ตัว",
    workThreadName(undefined, "ย".repeat(300)).length === 90,
    `${workThreadName(undefined, "ย".repeat(300)).length}`,
  );

  const long = "ก".repeat(3000);
  const clipped = clipForShow(long);
  expect(
    "บรีฟยาวถูกตัดและบอกว่าฉบับเต็มอยู่ที่ไหน",
    clipped.length < 1600 && clipped.includes("กระดานงาน"),
    `${clipped.length} ตัวอักษร`,
  );
  expect("บรีฟสั้นไม่ถูกแตะ", clipForShow("  สั้น ๆ  ") === "สั้น ๆ", clipForShow("  สั้น ๆ  "));

  // ── หนังสือฉบับละเธรด ──────────────────────────────────────────
  const doc = {
    id: "00000000-0000-0000-0000-000000000001",
    source: "tkk2",
    externalId: "x1",
    title: "ขอเชิญประชุมเชิงปฏิบัติการ",
    sender: "สพม.สุราษฎร์ธานี ชุมพร",
    regNumber: "ศธ 04283/1234",
    receiptNo: null,
    sentAtText: "28 ก.ย. 2569",
    detailUrl: "https://example.test/doc/1",
    firstSeenAt: new Date(),
    notifiedAt: null,
  } satisfies MonitoredDocumentRow;
  const notice = formatDocumentNotice(doc);
  expect(
    "ข้อความแจ้งหนึ่งฉบับมีชนิด ชื่อเรื่อง เลข ผู้ส่ง และลิงก์",
    notice.includes("[หนังสือราชการ]") &&
      notice.includes(doc.title) &&
      notice.includes(doc.regNumber) &&
      notice.includes(doc.sender) &&
      notice.includes(`<${doc.detailUrl}>`),
    notice.split("\n")[0] ?? "",
  );
  expect(
    "@เจ้าของระบบนำหน้าได้ (ใช้กับข้อความแรกของรอบ) · ไม่ส่งมาก็ไม่มี @",
    formatDocumentNotice(doc, "123").startsWith("<@123> 📬") && !notice.includes("<@"),
    formatDocumentNotice(doc, "123").slice(0, 12),
  );
  expect(
    "ข้อความแจ้งไม่เกินลิมิตของ Discord แม้ชื่อเรื่องยาวมาก",
    formatDocumentNotice({ ...doc, title: "ย".repeat(5000) }).length <= 2000,
    `${formatDocumentNotice({ ...doc, title: "ย".repeat(5000) }).length}`,
  );
  expect(
    "ชื่อเธรด = ชื่อเรื่องของฉบับนั้น ไม่เกิน ๙๐ ตัว",
    documentThreadName(doc) === doc.title &&
      documentThreadName({ ...doc, title: "ย".repeat(200) }).length === 90,
    documentThreadName(doc),
  );
  expect(
    "มีเพดานต่อรอบ กันชนลิมิตตอนของค้างเยอะ",
    NOTICES_PER_ROUND > 0 && NOTICES_PER_ROUND <= 10,
    `${NOTICES_PER_ROUND} ฉบับ`,
  );

  // ── เบรกของการเฝ้าดู MyOffice (ไม่แตะเว็บจริง) ──────────────────────
  const pausedBefore = await scoutPause();
  try {
    await pauseScout("ทดสอบเบรก");
    const paused = await scoutPause();
    expect(
      "ล็อกอินไม่ผ่านแล้วเบรกค้างอยู่ในฐานข้อมูล (รีสตาร์ตแล้วยังหยุด)",
      paused?.reason === "ทดสอบเบรก" && Boolean(paused.at),
      paused ? `${paused.at} · ${paused.reason}` : "ไม่มีเบรก",
    );
    await clearScoutPause();
    expect("สั่งเปิดแล้วเบรกหายไป", (await scoutPause()) === undefined, "");
    expect(
      "ความผิดพลาดชนิดล็อกอินแยกออกจากชนิดอื่นได้ (ชนิดเดียวที่ห้ามลองซ้ำ)",
      new MyOfficeLoginError("x") instanceof MyOfficeLoginError &&
        !(new Error("x") instanceof MyOfficeLoginError),
      "",
    );
    expect(
      "ตารางตั้งต้นตรวจทุกครึ่งชั่วโมงในเวลาราชการ",
      config.myoffice.checkCron === "0,30 8-16 * * *" || Boolean(process.env.MYOFFICE_CHECK_CRON),
      config.myoffice.checkCron,
    );
  } finally {
    // คืนสถานะเดิมของเครื่องนี้ — เทสต์ต้องไม่ปลดเบรกที่ระบบดึงไว้จริง
    if (pausedBefore) await pauseScout(pausedBefore.reason);
    else await clearScoutPause();
  }

  // ── ห้องแจ้งหนังสือจากตาราง ────────────────────────────────────
  // จำห้องแจ้งหนังสือเดิมของเครื่องนี้ไว้ — เทสต์ต้องไม่ทิ้งค่าที่คนตั้งไว้
  const before = (await listRoutes()).filter(
    (row) => !row.isDefault && row.kind === "notices",
  );

  try {
    await setRoute(ROOM_A, "fodfod", "ห้องทดสอบ A", "notices");
    expect("ตั้งห้องแจ้งหนังสือจากตารางได้", (await noticeChannel()) === ROOM_A, String(await noticeChannel()));

    await setRoute(ROOM_B, "fodfod", "ห้องทดสอบ B", "notices");
    const rows = await listRoutes();
    expect(
      "ห้องแจ้งหนังสือมีได้ห้องเดียว — ตั้งห้องใหม่แล้วห้องเก่ากลับเป็นห้องคุย",
      (await noticeChannel()) === ROOM_B &&
        rows.find((row) => row.channelId === ROOM_A)?.kind === "chat",
      `ตอนนี้ ${await noticeChannel()}`,
    );

    await setRoute(ROOM_B, "gubgib", "ห้องทดสอบ B");
    expect(
      "เปลี่ยนเจ้าของห้องโดยไม่ส่งชนิดมา → ยังเป็นห้องแจ้งหนังสือ",
      (await noticeChannel()) === ROOM_B,
      String(await noticeChannel()),
    );
  } finally {
    await resetRoute(ROOM_A);
    await resetRoute(ROOM_B);
    for (const row of before) {
      await setRoute(row.channelId, row.agentId, row.label, "notices");
    }
  }

  const leftover = (await listRoutes()).filter((row) => row.channelId.startsWith("test-notice-"));
  expect("เก็บกวาดแถวทดสอบหมด", leftover.length === 0, `เหลือ ${leftover.length}`);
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
  .then(report)
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
