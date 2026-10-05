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
import { readFile } from "node:fs/promises";

import { getAgent, listAgents } from "../agents/registry.js";
import { closeDb } from "../db/client.js";
import {
  lineActivityChannel,
  listRoutes,
  noticeChannel,
  resetRoute,
  routeAutoThread,
  setRoute,
} from "../db/routes.js";
import type { MonitoredDocumentRow } from "../db/schema.js";
import {
  agentFromLabel,
  humanizeMentions,
  mentionedUserIds,
  portfolioCommand,
  resolveAddressee,
} from "../discord/addressing.js";
import { PORTFOLIO_MARKER } from "../discord/handlers.js";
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
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import {
  MyOfficeClient,
  MyOfficeLoginError,
  MyOfficeNetworkError,
} from "../integrations/myoffice/client.js";
import {
  clearScoutPause,
  NETWORK_FAILS_TO_PAUSE,
  networkFailureInfo,
  networkFailures,
  pauseScout,
  runGuardedCheck,
  scoutPause,
} from "../integrations/myoffice/guard.js";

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
const ROOM_C = `test-notice-c-${STAMP}`;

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
    "reply รายงานของน้องมุดสัง → ไปหาเจ้าของห้อง ไม่ถูกปฏิเสธ (คุยเรื่องรายงาน ไม่ใช่เรียกมุดสัง)",
    who("ใบนี้ชื่อผิด", "moodsan") === "-",
    who("ใบนี้ชื่อผิด", "moodsan"),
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

  // ── /ฟ = จดลงพอร์ตแน่นอน ───────────────────────────────────────
  const cases: Array<[string, boolean, string]> = [
    ["/ฟ อบรม PLC 3 ต.ค.", true, "อบรม PLC 3 ต.ค."],
    ["/ฟ", true, ""],
    ["  /ฟ\nเมื่อวานพานักเรียนแข่ง", true, "เมื่อวานพานักเรียนแข่ง"],
    ["/ฟอร์มลาป่วย", false, "/ฟอร์มลาป่วย"],
    ["ช่วยร่าง /ฟ", false, "ช่วยร่าง /ฟ"],
  ];
  const parsed = cases.map(([text]) => portfolioCommand(text));
  expect(
    "/ฟ จับเฉพาะคำสั่งขึ้นต้น ไม่จับ /ฟอร์ม หรือ /ฟ กลางประโยค · ตัดคำสั่งออกจากเนื้อ",
    cases.every(([, matched, rest], i) => parsed[i]?.matched === matched && parsed[i]?.rest === rest),
    parsed.map((p) => `${p.matched ? "✓" : "·"}${p.rest.slice(0, 10)}`).join(" | "),
  );
  const keeper = listAgents().find((agent) =>
    (agent.allowedTools as readonly string[]).includes("log_work"),
  );
  expect(
    "/ฟ ไปหาตัวที่ถือกุญแจจดพอร์ต (โฟ้ดโฟ้ด) ไม่ใช่ตัวที่คุยกับครู",
    keeper?.id === "fodfod" && !keeper.internalOnly,
    keeper?.id ?? "ไม่มี",
  );
  expect(
    "ป้าย [/ฟ] ที่ใส่ในโจทย์ ตรงกับที่สกิลโฟ้ดโฟ้ดสั่งให้ดู",
    PORTFOLIO_MARKER.startsWith("[/ฟ]") &&
      (await readFile(new URL("../skills/fodfod-dispatcher/SKILL.md", import.meta.url), "utf8")).includes(
        "`[/ฟ]`",
      ),
    PORTFOLIO_MARKER.slice(0, 20),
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

    // ── เบรกชนิดต่อไม่ติด (ตรวจปลอม ไม่แตะเว็บจริง) ──────────────────
    await clearScoutPause();
    let calls = 0;
    const downSite = async (): Promise<never> => {
      calls += 1;
      throw new MyOfficeNetworkError("ต่อเว็บ MyOffice ไม่ติด (UND_ERR_CONNECT_TIMEOUT)");
    };
    const outcomes: Array<{ consecutive: number; paused: boolean } | undefined> = [];
    for (let round = 0; round < NETWORK_FAILS_TO_PAUSE; round += 1) {
      outcomes.push(
        await runGuardedCheck({ check: downSite, retryDelayMs: 0 }).then(
          () => undefined,
          (error: unknown) => networkFailureInfo(error),
        ),
      );
    }
    expect(
      "ต่อไม่ติด: ลองซ้ำหนึ่งครั้งในแต่ละรอบ",
      calls === NETWORK_FAILS_TO_PAUSE * 2,
      `${calls} ครั้งใน ${NETWORK_FAILS_TO_PAUSE} รอบ`,
    );
    expect(
      `ต่อไม่ติด: นับรอบติดกัน · ครบ ${NETWORK_FAILS_TO_PAUSE} รอบจึงหยุด ไม่ใช่หยุดตั้งแต่รอบแรก`,
      outcomes.map((o) => `${o?.consecutive}${o?.paused ? "หยุด" : ""}`).join(",") ===
        ["1", "2", `${NETWORK_FAILS_TO_PAUSE}หยุด`].join(",") &&
        (await scoutPause())?.reason.includes("ไม่ติด") === true,
      outcomes.map((o) => `${o?.consecutive}${o?.paused ? "หยุด" : ""}`).join(","),
    );
    await clearScoutPause();
    expect("สั่งเปิดแล้วตัวนับรอบกลับเป็นศูนย์", (await networkFailures()) === 0, "");

    let flaky = 0;
    const blip = async () => {
      flaky += 1;
      if (flaky === 1) throw new MyOfficeNetworkError("สะดุด");
      return [];
    };
    await runGuardedCheck({ check: downSite, retryDelayMs: 0 }).catch(() => undefined);
    const recovered = await runGuardedCheck({ check: blip, retryDelayMs: 0 }).then(
      () => true,
      () => false,
    );
    expect(
      "สะดุดครั้งเดียวแล้วลองซ้ำผ่าน = รอบนั้นผ่าน และตัวนับที่ค้างอยู่กลับเป็นศูนย์",
      recovered && flaky === 2 && (await networkFailures()) === 0 && !(await scoutPause()),
      `ผ่าน=${recovered} · ลอง ${flaky} ครั้ง · ตัวนับ ${await networkFailures()}`,
    );

    let loginCalls = 0;
    await runGuardedCheck({
      check: async () => {
        loginCalls += 1;
        throw new MyOfficeLoginError("รหัสผิด");
      },
      retryDelayMs: 0,
    }).catch(() => undefined);
    expect(
      "รหัสผิด: หยุดทันทีและไม่ลองซ้ำ (ต่างจากต่อไม่ติด)",
      loginCalls === 1 && (await scoutPause())?.reason === "รหัสผิด",
      `ลอง ${loginCalls} ครั้ง`,
    );

    // เว็บล่มตอบ 502 / พอร์ตปิด ต้องเป็น "ต่อไม่ติด" ไม่ใช่ "รหัสผิด" — ใช้เซิร์ฟเวอร์ในเครื่องเท่านั้น
    const broken = createServer((_req, res) => {
      res.writeHead(502, { "content-type": "text/html" });
      res.end("<html>Bad Gateway</html>");
    });
    await new Promise<void>((resolve) => broken.listen(0, "127.0.0.1", resolve));
    const port = (broken.address() as AddressInfo).port;
    const on502 = await new MyOfficeClient(`http://127.0.0.1:${port}`, "u", "p")
      .login()
      .then(() => "ผ่าน", (error: unknown) => (error as Error).constructor.name);
    await new Promise<void>((resolve) => broken.close(() => resolve()));
    const onClosed = await new MyOfficeClient(`http://127.0.0.1:${port}`, "u", "p")
      .login()
      .then(() => "ผ่าน", (error: unknown) => (error as Error).constructor.name);
    expect(
      "เว็บตอบ 5xx หรือพอร์ตปิด = ต่อไม่ติด ไม่ถูกนับเป็นรหัสผิด",
      on502 === "MyOfficeNetworkError" && onClosed === "MyOfficeNetworkError",
      `502 → ${on502} · พอร์ตปิด → ${onClosed}`,
    );
  } finally {
    // คืนสถานะเดิมของเครื่องนี้ — เทสต์ต้องไม่ปลดเบรกที่ระบบดึงไว้จริง
    await clearScoutPause();
    if (pausedBefore) await pauseScout(pausedBefore.reason);
  }

  // ── ห้องแจ้งหนังสือจากตาราง ────────────────────────────────────
  // จำห้องแจ้งหนังสือเดิมของเครื่องนี้ไว้ — เทสต์ต้องไม่ทิ้งค่าที่คนตั้งไว้
  const before = (await listRoutes()).filter(
    (row) => !row.isDefault && (row.kind === "notices" || row.kind === "line"),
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

    // ห้องรายงาน LINE ของน้องมุดสัง — เลือกจากตารางได้ มีได้ห้องเดียว ไม่ไปแย่งห้องแจ้งหนังสือ
    await setRoute(ROOM_A, "fodfod", "ห้องทดสอบ A", "line");
    expect(
      "ตั้งห้องรายงาน LINE จากตารางได้ และห้องแจ้งหนังสือยังอยู่ที่เดิม",
      (await lineActivityChannel()) === ROOM_A && (await noticeChannel()) === ROOM_B,
      `line=${await lineActivityChannel()} · notices=${await noticeChannel()}`,
    );
    await setRoute(ROOM_C, "fodfod", "ห้องทดสอบ C", "line");
    const lineRows = (await listRoutes()).filter((row) => row.kind === "line");

    // แตกเธรดทุกเรื่อง — ตั้งรายห้อง และไม่หายเมื่อเปลี่ยนเจ้าของหรือชนิดห้อง
    await setRoute(ROOM_B, "fodfod", "ห้องทดสอบ B", undefined, true);
    const autoOn = await routeAutoThread(ROOM_B);
    await setRoute(ROOM_B, "gubgib", "ห้องทดสอบ B", "notices");
    const autoKept = await routeAutoThread(ROOM_B);
    expect(
      "แตกเธรดทุกเรื่องตั้งรายห้องได้ · เปลี่ยนเจ้าของ/ชนิดห้องแล้วยังเปิดอยู่ · ห้องอื่นไม่โดน",
      autoOn && autoKept && !(await routeAutoThread(ROOM_C)),
      `เปิด=${autoOn} · หลังเปลี่ยน=${autoKept}`,
    );
    const added = (await listRoutes()).find((row) => row.channelId === ROOM_B);
    expect(
      "ห้องที่เพิ่มเองไม่ใช่ของ .env — ปุ่มคือ \"เอาออก\" ไม่ใช่ \"คืนค่าเดิม\"",
      added?.fromEnv === false,
      `fromEnv=${added?.fromEnv}`,
    );
    expect(
      "ห้องรายงาน LINE มีได้ห้องเดียว — ตั้งห้องใหม่แล้วห้องเก่ากลับเป็นห้องคุย",
      lineRows.length === 1 && lineRows[0]?.channelId === ROOM_C,
      lineRows.map((row) => row.channelId).join(",") || "ไม่มี",
    );
  } finally {
    await resetRoute(ROOM_A);
    await resetRoute(ROOM_B);
    await resetRoute(ROOM_C);
    for (const row of before) {
      await setRoute(row.channelId, row.agentId, row.label, row.kind, row.autoThread);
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
