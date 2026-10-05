import { ThreadAutoArchiveDuration, type Message } from "discord.js";

import {
  agentByName,
  getAgent,
  listAgents,
  requireAgent,
} from "../agents/registry.js";
import { addNote, listNotes } from "../db/memory.js";
import {
  explicitRoute,
  resetRoute,
  resolveAgentForChannel,
  setRoute,
} from "../db/routes.js";
import {
  closeProject,
  ensureProject,
  getProject,
  listProjectNotes,
  listProjects,
  reopenProject,
  setProjectSwitch,
} from "../db/projects.js";
import {
  cancelTask,
  listPendingTasks,
  addTaskEvent,
  createTask,
  DEFAULT_HISTORY_TURNS as HISTORY_TURNS,
} from "../db/repo.js";
import {
  countByIndicator,
  entryLine,
  findEntryByPrefix,
  halfLabel,
  listRecent,
  periodsAround,
  restoreEntry,
  softDeleteEntry,
  todayIso,
  vpaIndicators,
} from "../db/portfolio.js";
import { enqueueTask, scheduleMyOfficeCheck } from "../queue/index.js";
import { syncVault } from "../vault/sync.js";
import { config } from "../config.js";
import { MyOfficeLoginError } from "../integrations/myoffice/client.js";
import {
  clearScoutPause,
  NETWORK_FAILS_TO_PAUSE,
  networkFailureInfo,
  networkFailures,
  runGuardedCheck,
  scoutPause,
} from "../integrations/myoffice/guard.js";
import { storeAttachments } from "./attachments.js";
import { agentBot, agentVoice } from "./voices.js";
import {
  listLinkedAccounts,
  matchStaffByThaiName,
  unlinkStaffAccount,
} from "../db/staff.js";

/**
 * คำสั่งผู้ดูแลระบบใน Discord
 *
 * จัดการในโค้ดตรง ๆ ไม่ผ่านโมเดล — ไม่มีอะไรให้ตัดสินใจ และการเรียกโมเดลเพื่อ
 * แปลคำสั่งที่ตายตัวอยู่แล้วคือการจ่ายเงินโดยได้ความไม่แน่นอนกลับมาแทน
 *
 * คืน true = จัดการแล้ว ผู้เรียกต้องหยุด ไม่ต้องสร้าง task
 */
export async function handleAdminCommand(
  message: Message,
  input: string,
): Promise<boolean> {
  const [command, ...rest] = input.split(/\s+/);
  const argument = rest.join(" ").trim();

  /*
   * คำสั่งสั้นเป็นตัวหลัก ชื่อเต็มเก็บไว้เป็นชื่อพ้อง
   *
   * คำสั่งพวกนี้พิมพ์บนมือถือกลางวันทำงาน ความยาวคือค่าใช้จ่ายจริงของมัน —
   * แต่ของเดิมยังใช้ได้ เพราะการทำให้สิ่งที่เคยพิมพ์ได้กลายเป็นพิมพ์ไม่ได้
   * แย่กว่าการมีชื่อพ้องเพิ่มมาสองสามบรรทัด
   */
  switch (command) {
    case "/ครู":
    case "/รายชื่อผูกบัญชี":
      await replyLinkedAccounts(message);
      return true;

    case "/ปลด":
    case "/ยกเลิกผูกบัญชี":
      await replyUnlink(message, argument);
      return true;

    case "/ปิด":
    case "/ปิดกล่อง":
      await replyCloseProject(message);
      return true;

    case "/เปิด":
    case "/เปิดกล่อง":
      await replyReopenProject(message);
      return true;

    case "/ลืม":
    case "/ลืมความรู้เดิม":
      await replySwitch(message, "ignoreKnowledge", argument);
      return true;

    case "/จำ":
    case "/จำไว้เลย":
      await replySwitch(message, "autoApprove", argument);
      return true;

    case "/กล่อง":
      if (/^(ทั้งหมด|all)$/i.test(argument)) await replyAllProjects(message);
      else await replyProjectStatus(message);
      return true;

    case "/มอบ":
      await replyHandOver(message, argument);
      return true;

    /*
     * `/คืน` เป็นคำสั่งของตัวเอง ไม่ใช่แค่ `/มอบ คืน`
     *
     * เจ้าของระบบพิมพ์ `/คืน โฟ้ดโฟ้ด` เองสองครั้งตอนอยากย้ายกลับ แล้วมันไม่ใช่คำสั่ง
     * จึงไหลไปเป็นงานของเอเจ้นท์ — ชื่อคำสั่งที่คนเอื้อมไปหาเองคือชื่อที่ถูก
     * ต่อท้ายด้วยชื่อใครก็ได้ ไม่สนใจ เพราะ "คืน" มีความหมายเดียว
     */
    case "/คืน":
      await replyHandOver(message, "คืน");
      return true;

    case "/จด":
      await replyRemember(message, argument);
      return true;

    case "/จำได้":
      await replyListMemory(message);
      return true;

    case "/แยก":
    case "/แยกเธรด":
      await replyNewThread(message, argument, undefined);
      return true;

    case "/งาน":
      await replyPendingTasks(message);
      return true;

    case "/พอร์ต":
      await replyPortfolio(message, argument);
      return true;

    case "/หนังสือ":
      await replyMyOffice(message, argument);
      return true;

    case "/สมอง":
      await replySecondBrain(message);
      return true;

    case "/ยกเลิก":
      await replyCancel(message, argument);
      return true;

    case "/ช่วย":
    case "/ช่วยเหลือ":
      await message.reply(
        "**ห้องนี้ = แชท** พิมพ์ถามได้เลย โฟ้ดโฟ้ดจำย้อนหลัง " +
          `${HISTORY_TURNS} ตาสนทนา ของเก่ากว่านั้นหลุดไปเอง\n` +
          "**เธรด = โปรเจกต์** จำเท่ากัน **บวก** บันทึกที่เอเจ้นท์จดไว้ ซึ่งไม่หลุดจนกว่าจะ `/ปิด`\n" +
          "คำตอบมาเป็น reply ใต้ข้อความที่สั่ง จึงตามได้ว่าอันไหนตอบเรื่องไหน " +
          "แม้จะสั่งค้างไว้หลายเรื่องพร้อมกัน\n\n" +
          "**เรียกใครก็ได้** — `@กุ้บกิ้บ` หรือ reply ข้อความของตัวไหน ตัวนั้นรับงานข้อความนั้นเอง\n" +
          "   ห้องไม่เปลี่ยนเจ้าของ ข้อความถัดไปที่ไม่ได้เรียกใครก็กลับไปหาเจ้าของห้องเหมือนเดิม\n" +
          "   ตอนผมส่งงานต่อ บรีฟจะขึ้นให้เห็น — สั่งจากห้อง ผมเปิดเธรดจากบรีฟให้เพื่อนทำงาน\n" +
          "   และรับแก้ต่อในเธรดนั้น (พิมพ์ในเธรดไม่ต้อง @) · สั่งจากในเธรด ทำต่อในเธรดเดิม\n\n" +
          "**คำสั่ง**\n" +
          "`/มอบ <ชื่อ> <งาน>` — แตกเธรดให้ตัวนั้น **แล้วเริ่มงานเลย** (แนบไฟล์มาด้วยได้)\n" +
          "   เช่น `/มอบ กุ้บกิ้บ ออกคำสั่งไปราชการ ๑๑๓ ครูศุภิสิทธิ์`\n" +
          "   พิมพ์ในเธรดที่มีอยู่แล้ว = มอบเธรดนั้นให้ ไม่แตกใหม่\n" +
          "`/แยก <ชื่อเรื่อง>` — แตกเธรดไว้คุยกับผมเรื่องนั้นแยก\n" +
          "`/คืน` — คืนเธรดนี้ให้ผม\n\n" +
          "**พอร์ตงาน** — เล่าสิ่งที่ทำในห้องนี้ได้เลย ผมจดให้เอง แบ่งตามครึ่งปีงบ\n" +
          "`/ฟ <บอกว่าคืออะไร>` + แนบไฟล์ — **จดลงพอร์ตแน่นอน** ไม่ต้องให้ผมเดาว่าเป็นงานให้ทำหรือผลงาน\n" +
          "`/พอร์ต` — ล่าสุด ๑๐ รายการ · `/พอร์ต ตัวชี้วัด` — ครึ่งปีนี้ข้อไหนมีแล้ว ข้อไหนยังว่าง " +
          "(`/พอร์ต ตัวชี้วัด ปี` = ทั้งปีงบ)\n" +
          "`/พอร์ต ลบ <รหัส>` · `/พอร์ต คืน <รหัส>`\n\n" +
          "**Second Brain** (ให้ ChatGPT/Codex บนคอมรู้เรื่องเดียวกับทีม)\n" +
          "`/สมอง` — เขียนลง Drive ทันทีหนึ่งรอบ และบอกลิงก์โฟลเดอร์ (ปกติเขียนเองทุกครึ่งชั่วโมง)\n\n" +
          "**หนังสือ MyOffice**\n" +
          "`/หนังสือ` ดูสถานะ · `/หนังสือ ตรวจ` เข้าไปดูทันทีหนึ่งรอบ · " +
          "`/หนังสือ เปิด` เปิดกลับหลังระบบหยุดเองเพราะล็อกอินไม่ผ่าน\n\n" +
          "**งานค้าง**\n" +
          "`/งาน` — ดูว่าตอนนี้ค้างอะไรอยู่\n" +
          "`/ยกเลิก <รหัส>` · `/ยกเลิก ทั้งหมด` — หยุดงานที่ยังไม่จบ\n\n" +
          "**โปรเจกต์**\n" +
          "`/กล่อง` — ดูว่าเธรดนี้จำอะไรไว้บ้าง · `/กล่อง ทั้งหมด` — กล่องที่เปิดค้างอยู่ทุกอัน\n" +

          "`/ปิด` — จบโปรเจกต์ · บันทึกหยุดถูกใช้ และให้ทบทวนว่ามีอะไรควรจำถาวร\n" +
          "`/เปิด` — เปิดกล่องกลับมาใช้ต่อ\n" +
          "`/ลืม` `/ลืม ปิด` — ไม่เอาความจำถาวรของเอเจ้นท์มาใช้ในเธรดนี้\n" +
          "`/จำ` `/จำ ปิด` — สิ่งที่เอเจ้นท์**จดเอง**ในเธรดนี้ข้ามขั้นรออนุมัติ\n\n" +
          "**ความจำถาวร** (ติดตัวเอเจ้นท์ตลอด ใช้ได้ทั้งในห้องและในเธรด)\n" +
          "`/จด <สิ่งที่อยากให้จำ>` — เขียนเข้าความจำเลย ไม่ต้องรออนุมัติ\n" +
          "`/จำได้` — ดูว่าตอนนี้จำอะไรไว้บ้าง\n\n" +
          "`/ครู` — ดูว่าใครผูก LINE ไว้บ้าง\n" +
          "`/ปลด <ชื่อ-สกุล>` — ปลดบัญชี LINE ของครูคนนั้น ให้ผูกใหม่ได้",
      );
      return true;

    default:
      // ไม่ใช่คำสั่งที่รู้จัก — ปล่อยให้ไหลไปหาโฟ้ดโฟ้ดตามปกติ
      return false;
  }
}

async function replyLinkedAccounts(message: Message): Promise<void> {
  const accounts = await listLinkedAccounts();

  if (accounts.length === 0) {
    await message.reply("ยังไม่มีครูคนไหนผูกบัญชี LINE ไว้ครับ");
    return;
  }

  const lines = accounts.map((account) => {
    const status = account.isActive ? "" : " _(เลิกติดตามแล้ว)_";
    const line = account.displayName ? ` · LINE: ${account.displayName}` : "";
    return `• ${account.fullName}${line}${status}`;
  });

  const active = accounts.filter((a) => a.isActive).length;
  await message.reply(
    `ผูกบัญชี LINE แล้ว ${active} คน (ทั้งหมด ${accounts.length} รายการ)\n\n${lines.join("\n")}`.slice(
      0,
      1900,
    ),
  );
}

async function replyUnlink(message: Message, name: string): Promise<void> {
  if (name.length === 0) {
    await message.reply("ใช้แบบนี้ครับ: `/ยกเลิกผูกบัญชี พุทธินันท์ ศิริยงค์`");
    return;
  }

  const candidates = await matchStaffByThaiName(name);

  if (candidates.length === 0) {
    await message.reply(`ไม่พบครูชื่อ "${name}" ในทะเบียนบุคลากรครับ`);
    return;
  }

  if (candidates.length > 1) {
    const list = candidates
      .slice(0, 5)
      .map((row) => `• ${row.prefix ?? ""}${row.firstName} ${row.lastName}`)
      .join("\n");
    await message.reply(`พบหลายคนครับ ระบุให้ชัดกว่านี้\n${list}`);
    return;
  }

  const [target] = candidates;
  if (!target) return;

  const removed = await unlinkStaffAccount(target.id);
  const label = `${target.prefix ?? ""}${target.firstName} ${target.lastName}`;

  await message.reply(
    removed > 0
      ? `ปลดบัญชี LINE ของ ${label} แล้วครับ ผูกใหม่จากเครื่องใหม่ได้เลย`
      : `${label} ยังไม่ได้ผูกบัญชี LINE ไว้ครับ`,
  );
}

/**
 * กล่องคือเธรด — ไม่ใช่ห้อง
 *
 * ห้องเป็นที่คุยสั้น ๆ จำแค่ประวัติล่าสุดที่หลุดไปเองเรื่อย ๆ ส่วนโปรเจกต์คือของ
 * ที่ต้องสะสมบันทึกและมีวันจบ ซึ่งตรงกับเธรดพอดีอยู่แล้ว การให้ห้องมีกล่องด้วย
 * เท่ากับมีสองอย่างที่ทำเรื่องเดียวกัน แล้วต้องอธิบายทุกครั้งว่าต่างกันตรงไหน
 *
 * คืน undefined เมื่อไม่ได้อยู่ในเธรด — ผู้เรียกต้องบอกทางออกให้ผู้ใช้ (`/แยก`)
 */
function boxOf(message: Message): string | undefined {
  return message.channel.isThread() ? message.channel.id : undefined;
}

const NOT_A_BOX =
  "ห้องนี้เป็นแค่แชทครับ จำย้อนหลังได้ระยะหนึ่งแล้วของเก่าหลุดไปเอง\n" +
  "อยากได้กล่องที่สะสมบันทึกและปิดได้ ให้พิมพ์ `/แยก <ชื่อเรื่อง>` แตกเธรดก่อน";

/**
 * แตกเธรดใหม่จากข้อความคำสั่ง — ทางออกสำหรับตอนที่ไม่อยากให้เรื่องปนกับห้อง
 *
 * มีไว้เพราะเลิกแตกเธรดอัตโนมัติแล้ว การแยกจึงต้องเป็นสิ่งที่ "สั่งเมื่อต้องการ"
 * ไม่ใช่สิ่งที่เกิดขึ้นเองทุกครั้งแล้วต้องทนอยู่กับมัน
 */
async function replyNewThread(
  message: Message,
  title: string,
  handTo?: string,
): Promise<void> {
  if (message.channel.isThread()) {
    await message.reply("อยู่ในเธรดอยู่แล้วครับ — เธรดนี้แยกจากห้องเรียบร้อย");
    return;
  }
  // startThread ต้องการ guild — DM ไม่มีเธรดให้แตกอยู่แล้ว
  if (!message.inGuild()) {
    await message.reply("ที่นี่แตกเธรดไม่ได้ครับ");
    return;
  }
  /*
   * `/แยก` ยังรับชื่อเอเจ้นท์นำหน้าได้ เพราะเคยใช้แบบนั้นมาก่อน
   * ตัวหลักคือ `/มอบ <ชื่อ> <งาน>` ซึ่งส่ง handTo มาให้ตรง ๆ
   */
  const [firstWord = "", ...restWords] = title.trim().split(/\s+/);
  const inlineAgent = handTo ? undefined : agentByName(firstWord);
  const agentId = handTo ?? inlineAgent;
  const name = (inlineAgent ? restWords.join(" ") : title).trim() || "คุยแยก";

  const thread = await message.startThread({
    name: name.length > 90 ? `${name.slice(0, 89)}…` : name,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
  });

  if (agentId) await setRoute(thread.id, agentId, name);
  /*
   * เปิดกล่องให้เลยตั้งแต่ตรงนี้ ไม่รอข้อความแรก
   *
   * ชื่อเธรดคือเรื่องที่ผู้ใช้เพิ่งพิมพ์มา และมันถูกส่งเข้าพรอมป์ผ่าน projects.title
   * — เก็บทันทีจึงแปลว่าข้อความแรกในเธรดได้บริบทนี้ไปด้วยแน่นอน ไม่ใช่ได้ตั้งแต่ข้อความที่สอง
   */
  await ensureProject(thread.id, name);

  if (!agentId) {
    await thread.send(
      `แยกเรื่อง "${name}" มาคุยที่นี่ครับ — พิมพ์ต่อได้เลย ` +
        "ผมรู้อยู่แล้วว่าเธรดนี้เรื่องอะไร ไม่ต้องเล่าซ้ำ",
    );
    return;
  }

  /*
   * ระบุชื่อเอเจ้นท์มา = ตั้งใจสั่งงาน ไม่ใช่แค่ขอที่นั่งใหม่ — เริ่มงานให้เลย
   *
   * ไม่งั้นต้องพิมพ์สองครั้ง: แตกเธรดหนึ่งครั้ง แล้วเข้าไปพิมพ์งานซ้ำอีกครั้ง
   * ทั้งที่บรรทัดเดียวกันนั้นบอกครบแล้วว่าจะให้ใครทำอะไร
   *
   * ไฟล์ที่แนบมากับคำสั่งตามไปด้วย — ลากหนังสือเชิญมาวางพร้อมพิมพ์คำสั่งได้เลย
   * ส่วน `/แยก <ชื่อเรื่อง>` เฉย ๆ (ไม่ระบุคนทำ) ยังเป็นแค่การเปิดที่ใหม่เหมือนเดิม
   * ถ้าเริ่มงานให้ด้วยจะกลายเป็นจ่ายค่าโมเดลให้ข้อความที่ตั้งใจใช้เป็นแค่ชื่อเธรด
   */
  const agent = requireAgent(agentId);
  const files = [...message.attachments.values()];
  const task = await createTask({
    source: "discord",
    sourceRef: thread.id,
    agentId,
    input: name,
  });
  await addTaskEvent(task.id, "queued", `รับงานจาก /แยก ${agent.name}`, {
    channelId: thread.id,
    agentId,
  });
  const saved = await storeAttachments(task.id, files);
  await enqueueTask(task.id);

  await thread.send(
    `**${agent.name}** รับงานนี้อยู่ครับ` +
      (saved > 0 ? ` (ได้ไฟล์แนบ ${saved} ไฟล์)` : "") +
      " — เธรดนี้ส่งถึงเขาโดยตรง พิมพ์เพิ่มได้เลยไม่ต้องผ่านผม",
  );
}

/**
 * จดเข้าความจำถาวรจาก Discord ตรง ๆ
 *
 * เดิมมีทางเดียวคือหน้า dashboard ซึ่งอยู่คนละที่กับตอนที่รู้ว่าอยากให้จำอะไร —
 * จังหวะนั้นคือทันทีหลังแก้คำตอบที่ผิด ถ้าต้องเปิดเว็บอีกแท็บก่อนถึงจะจดได้
 * ส่วนใหญ่ก็ไม่ได้จด แล้วรอบหน้าก็ผิดซ้ำเรื่องเดิม
 *
 * เจ้าของระบบพิมพ์เอง = อนุมัติในตัว (เหมือนช่อง "เพิ่มเข้าความจำ" ในหน้า dashboard)
 * ขั้นรออนุมัติมีไว้กันของที่ **เอเจ้นท์** จดเอง ไม่ใช่กันของที่คนสั่งตรง ๆ
 */
async function replyRemember(message: Message, text: string): Promise<void> {
  if (text.length === 0) {
    await message.reply(
      "ใช้แบบนี้ครับ: `/จด เลขโดด ๆ ในเรื่องไปราชการ = เลขที่คำสั่ง`\n" +
        "จดเฉพาะ**วิธีทำงาน** ไม่ใช่ข้อเท็จจริงที่ฐานข้อมูลเก็บอยู่แล้ว",
    );
    return;
  }

  const agentId = await resolveAgentForChannel(
    message.channel.isThread() ? message.channel.parentId : message.channel.id,
  );
  const agent = requireAgent(agentId);

  if (!agent.memory) {
    await message.reply(
      `${agent.name} ยังไม่ได้เปิดความจำรายตัวครับ — เปิดได้ที่หน้า /admin/agents แท็บความจำ`,
    );
    return;
  }

  // หัวข้อคือประโยคแรก เนื้อคือทั้งก้อน — คนพิมพ์คำสั่งนี้กลางบทสนทนา
  // ไม่ควรต้องคิดหัวข้อแยกให้อีกชั้นหนึ่ง
  const head = text.split(/[\n.·—:]/)[0]?.trim() ?? text;
  const note = await addNote({
    agentId,
    title: head.length > 60 ? `${head.slice(0, 59)}…` : head,
    body: text,
    status: "approved",
  });

  await message.reply(
    `จำแล้วครับ — ${agent.name} จะได้อ่านข้อนี้ตั้งแต่งานถัดไป\n` +
      `\`[${note.id.slice(0, 8)}]\` แก้หรือลบได้ที่หน้า /admin/agents แท็บความจำ`,
  );
}

/** ดูว่าตอนนี้จำอะไรไว้บ้าง — ถามจากที่ที่ทำงานอยู่ ไม่ต้องเปิดเว็บ */
async function replyListMemory(message: Message): Promise<void> {
  const agentId = await resolveAgentForChannel(
    message.channel.isThread() ? message.channel.parentId : message.channel.id,
  );
  const agent = requireAgent(agentId);
  const notes = await listNotes(agentId);
  const usable = notes.filter((note) => note.status !== "archived");

  if (usable.length === 0) {
    await message.reply(
      `${agent.name} ยังไม่จำอะไรเลยครับ — พิมพ์ \`/จด <สิ่งที่อยากให้จำ>\` เพื่อเริ่ม`,
    );
    return;
  }

  const lines = usable.map((note) => {
    const mark = note.status === "pending" ? "⏳" : note.pinned ? "📌" : "·";
    return `${mark} \`[${note.id.slice(0, 8)}]\` ${note.title}`;
  });
  const waiting = usable.filter((note) => note.status === "pending").length;

  await message.reply(
    `${agent.name} จำไว้ ${usable.length} ข้อ` +
      (waiting > 0 ? ` (⏳ รออนุมัติ ${waiting} ข้อ — อนุมัติที่หน้า /admin/agents)` : "") +
      `\n${lines.join("\n")}`.slice(0, 1800),
  );
}

/**
 * `/มอบ <ชื่อ> <งาน>` — ส่งงานให้ผู้เชี่ยวชาญ
 *
 * **ห้องเป็นของโฟ้ดโฟ้ดเสมอ** สลับตัวคุยในห้องไม่ได้ — เคยทำได้แล้วพบว่าสับสน
 * (ห้องหลักค้างอยู่กับกุ้บกิ้บโดยที่ไม่มีอะไรบอก แล้วทุกข้อความหลังจากนั้นไปผิดตัว)
 * ห้องที่เจ้าของเปลี่ยนไปมาได้คือห้องที่อ่านแล้วไม่รู้ว่ากำลังคุยกับใคร
 *
 * สั่งในห้อง → **แตกเธรดใหม่ให้ตัวนั้นแล้วเริ่มงานเลย** งานของผู้เชี่ยวชาญเป็น
 * "งานหนึ่งชิ้น" ซึ่งตรงกับเธรดพอดี (มีกล่องโปรเจกต์ ปิดได้ ไม่ปนกับเรื่องอื่น)
 *
 * สั่งในเธรด → มอบเธรดนั้นให้เลย ไม่แตกใหม่ ใช้กับเธรดที่ระบบเปิดให้เอง
 * เช่นแจ้งเตือนหนังสือใหม่จาก MyOffice — ไม่ต้องคัดลอกอะไรไปที่อื่น
 */
async function replyHandOver(message: Message, argument: string): Promise<void> {
  const [first = "", ...rest] = argument.trim().split(/\s+/);

  if (/^(คืน|เดิม|reset)$/i.test(first)) {
    await replyReturn(message);
    return;
  }

  const agentId = agentByName(first);
  if (!agentId) {
    const names = listAgents()
      .filter((agent) => !agent.internalOnly)
      .map((agent) => `\`${agent.name}\``)
      .join(" · ");
    await message.reply(
      `ไม่รู้จัก "${first}" ครับ — มอบงานให้ได้: ${names}\n` +
        "ใช้แบบนี้: `/มอบ กุ้บกิ้บ ออกคำสั่งไปราชการ ๑๑๓ ครูศุภิสิทธิ์` (แนบไฟล์มาด้วยได้)",
    );
    return;
  }

  // อยู่ในห้อง = แตกเธรดใหม่ให้ · อยู่ในเธรดแล้ว = มอบเธรดนี้
  if (!message.channel.isThread()) {
    await replyNewThread(message, rest.join(" "), agentId);
    return;
  }

  await setRoute(message.channel.id, agentId, message.channel.name);
  const agent = requireAgent(agentId);
  const voice = await agentVoice(message.channel.id, agentId);
  await message.reply(
    `**${agent.name}** รับงานเธรดนี้ตั้งแต่นี้ไปครับ — พิมพ์สั่งได้เลย` +
      (voice || agentBot(agentId) ? " และจะตอบในชื่อกับรูปของตัวเอง" : "") +
      "\nอยากกลับไปเหมือนเดิมพิมพ์ `/คืน`",
  );
}

/**
 * เขียน Second Brain ทันทีหนึ่งรอบ แล้วบอกว่าอยู่ไหน — โค้ดล้วน ไม่เรียกโมเดล
 *
 * ปกติเขียนเองทุกครึ่งชั่วโมงและหลังจดพอร์ต คำสั่งนี้มีไว้ตอนเพิ่งแก้ข้อมูลจากหน้าเว็บ
 * แล้วอยากให้ ChatGPT/Codex บนคอมเห็นทันที และไว้หาลิงก์โฟลเดอร์
 */
async function replySecondBrain(message: Message): Promise<void> {
  try {
    const result = await syncVault();
    if (result.skipped) {
      await message.reply("ยังไม่ได้ตั้งค่า Google Drive ครับ — Second Brain ไม่มีที่ให้เขียน");
      return;
    }
    await message.reply(
      (result.written.length > 0
        ? `เขียนใหม่ ${result.written.length} ไฟล์: ${result.written.map((path) => `\`${path}\``).join(" ")}`
        : `ไม่มีไฟล์ไหนเปลี่ยนครับ (${result.unchanged} ไฟล์ตรงกับข้อมูลล่าสุดแล้ว)`) +
        `\nโฟลเดอร์: ${result.folderUrl}\n` +
        "บนคอม: Google Drive for desktop → Shared drives → `Second Brain` ให้ Codex อ่านจากตรงนั้นได้เลย",
    );
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    await message.reply(`เขียน Second Brain ไม่สำเร็จ: ${text.slice(0, 300)}`);
  }
}

/**
 * คุมการเฝ้าดูหนังสือ MyOffice — ตอบด้วยโค้ด ไม่เรียกโมเดล
 *
 * มีไว้คู่กับเบรก (integrations/myoffice/guard.ts): ล็อกอินไม่ผ่านแล้วระบบหยุดเอง
 * เจ้าของระบบต้องมีทางลองหนึ่งครั้งกับเปิดกลับได้เองจาก Discord ไม่ต้องไปแก้ฐานข้อมูล
 * `ตรวจ` ล็อกอินได้แค่ครั้งเดียวต่อคำสั่ง — ไม่ผ่านก็หยุดอยู่อย่างนั้น ไม่วนลองต่อ
 */
async function replyMyOffice(message: Message, argument: string): Promise<void> {
  const action = argument.trim();
  const { enabled, checkCron } = config.myoffice;

  if (action === "ตรวจ") {
    await message.reply("กำลังเข้า MyOffice หนึ่งรอบครับ…");
    try {
      const results = await runGuardedCheck();
      const lines = results.map((r) =>
        r.seeded
          ? `${r.label}: บันทึกครั้งแรก ${r.found} ฉบับ (ไม่แจ้ง)`
          : `${r.label}: พบ ${r.found} · ใหม่ ${r.isNew}`,
      );
      await message.reply(`✅ เข้าได้ครับ\n${lines.join("\n")}`);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      const network = networkFailureInfo(error);
      await message.reply(
        error instanceof MyOfficeLoginError
          ? `🔴 ล็อกอินไม่ผ่าน — หยุดตรวจอัตโนมัติไว้แล้ว กันบัญชีถูกบล็อกซ้ำ\n${text}`
          : network
            ? `🟠 ${text} — ลองซ้ำในรอบนี้แล้วก็ยังไม่ติด ` +
              `(ติดกัน ${network.consecutive}/${NETWORK_FAILS_TO_PAUSE} รอบ` +
              `${network.paused ? " หยุดตรวจไว้แล้ว" : ""}) · ไม่ใช่เรื่องรหัสผ่าน`
            : `⚠️ เข้าไม่สำเร็จ (ไม่ใช่เรื่องรหัสผ่าน ตารางยังเดินตามเดิม): ${text.slice(0, 300)}`,
      );
    }
    return;
  }

  if (action === "เปิด") {
    if (!enabled) {
      await message.reply(
        "การเฝ้าดูปิดอยู่ที่ `.env` (MYOFFICE_SCOUT_ENABLED=false) — ต้องเปิดที่นั่นก่อนครับ",
      );
      return;
    }
    await clearScoutPause();
    await scheduleMyOfficeCheck(checkCron);
    await message.reply(`เปิดการเฝ้าดูแล้วครับ ตรวจตามตาราง \`${checkCron}\` (เวลาไทย)`);
    return;
  }

  const paused = enabled ? await scoutPause() : undefined;
  const failing = enabled && !paused ? await networkFailures() : 0;
  await message.reply(
    !enabled
      ? "การเฝ้าดู MyOffice **ปิดอยู่** ที่ `.env` (MYOFFICE_SCOUT_ENABLED=false)"
      : paused
        ? `การเฝ้าดู MyOffice **หยุดอยู่** ตั้งแต่ ${paused.at} — ${paused.reason}\n` +
          "ลองหนึ่งครั้งด้วย `/หนังสือ ตรวจ` ผ่านแล้วค่อย `/หนังสือ เปิด`"
        : `การเฝ้าดู MyOffice **เปิดอยู่** ตรวจตามตาราง \`${checkCron}\` (เวลาไทย)\n` +
          (failing > 0
            ? `ต่อเว็บไม่ติดติดกัน ${failing}/${NETWORK_FAILS_TO_PAUSE} รอบ — ครบแล้วจะหยุดเอง\n`
            : "") +
          "`/หนังสือ ตรวจ` เข้าไปดูทันทีหนึ่งรอบ",
  );
}

/**
 * ดูพอร์ตงาน — ตอบด้วยโค้ด ไม่เรียกโมเดล
 *
 * อยากรู้แค่ว่าจดอะไรไปแล้ว หรือข้อไหนยังว่าง ไม่ควรต้องจ่ายค่าโมเดลเพื่อให้มันอ่านตารางให้ฟัง
 * ลบ = ซ่อน คืนได้ เพราะสิ่งที่วันนี้ดูเหมือนจดผิดอาจเป็นหลักฐานที่ต้องใช้ตอนสิ้นรอบ
 */
async function replyPortfolio(message: Message, argument: string): Promise<void> {
  const [action = "", ...rest] = argument.trim().split(/\s+/);
  const key = rest.join(" ");
  const periods = periodsAround(todayIso());

  if (action === "ลบ" || action === "คืน") {
    const found = await findEntryByPrefix(key, { includeDeleted: action === "คืน" });
    if (!found) {
      await message.reply(
        `ไม่พบรายการรหัส \`${key || "?"}\` (หรือรหัสสั้นจนตรงหลายรายการ) — ดูรหัสได้จาก \`/พอร์ต\``,
      );
      return;
    }
    const done =
      action === "ลบ" ? await softDeleteEntry(found.id) : await restoreEntry(found.id);
    await message.reply(
      !done
        ? `"${found.title}" ${action === "ลบ" ? "ถูกเอาออกอยู่แล้ว" : "ยังอยู่ในพอร์ตอยู่แล้ว"}ครับ`
        : action === "ลบ"
          ? `เอา "${found.title}" ออกจากพอร์ตแล้ว — คืนได้ด้วย \`/พอร์ต คืน ${found.id.slice(0, 8)}\``
          : `คืน "${found.title}" เข้าพอร์ตแล้วครับ`,
    );
    return;
  }

  if (action === "ตัวชี้วัด") {
    const wholeYear = /^(ปี|ทั้งปี)$/.test(key);
    const range = wholeYear ? periods.thisYear : periods.thisHalf;
    const counts = await countByIndicator(range.from, range.to);
    const title = wholeYear
      ? `ปีงบ ${periods.thisYear.fiscalYear} ทั้งปี`
      : `${halfLabel(periods.thisHalf.half)} ปีงบ ${periods.thisHalf.fiscalYear}`;
    let group = "";
    const lines: string[] = [];
    for (const row of await vpaIndicators()) {
      if (row.group !== group) {
        group = row.group;
        lines.push(`**${group}**`);
      }
      const n = counts.get(row.code) ?? 0;
      lines.push(`${n > 0 ? "✅" : "⬜"} ${row.code} ${row.name}${n > 0 ? ` — ${n}` : ""}`);
    }
    await message.reply(`พอร์ตงาน ${title}\n${lines.join("\n")}`.slice(0, 2000));
    return;
  }

  const recent = await listRecent(10);
  if (recent.length === 0) {
    await message.reply(
      "พอร์ตยังว่างอยู่ครับ — เล่าสิ่งที่ทำในห้องนี้ได้เลย แนบรูปมาด้วยก็ได้ ผมจดให้เอง",
    );
    return;
  }
  await message.reply(
    (
      `พอร์ตงานล่าสุด ${recent.length} รายการ · ตอนนี้อยู่${halfLabel(periods.thisHalf.half)} ` +
      `ปีงบ ${periods.thisHalf.fiscalYear}\n` +
      recent.map((entry) => entryLine(entry)).join("\n") +
      "\n\n`/พอร์ต ตัวชี้วัด` ดูว่าข้อไหนยังว่าง · `/พอร์ต ลบ <รหัส>` เอาออก"
    ).slice(0, 2000),
  );
}

/**
 * งานที่ยังไม่จบ — ตอบด้วยโค้ด ไม่เรียกโมเดล
 *
 * "ค้าง" ในที่นี้คือ **ระบบยังทำอยู่หรือรอคิวอยู่** ไม่ใช่ "เอเจ้นท์ถามกลับแล้วรอเราตอบ"
 * อย่างหลังจบเทิร์นไปแล้วในสายตาระบบ ไม่มีอะไรให้ยกเลิก — ถ้าไม่อยากทำต่อก็แค่
 * ไม่ตอบ หรือปิดกล่องด้วย `/ปิด`
 */
async function replyPendingTasks(message: Message): Promise<void> {
  const rows = await listPendingTasks();
  if (rows.length === 0) {
    await message.reply("ไม่มีงานค้างครับ ว่างทั้งทีม");
    return;
  }

  const now = Date.now();
  const lines = rows.map((row) => {
    const mins = Math.round((now - row.createdAt.getTime()) / 60000);
    const age = mins < 1 ? "เพิ่งเข้ามา" : `${mins} นาทีแล้ว`;
    const who = getAgent(row.agentId)?.name ?? row.agentId;
    const mark = row.status === "running" ? "⚙️" : "⏳";
    return (
      `${mark} \`${row.id.slice(0, 8)}\` **${who}** · ${age}\n` +
      `   ${row.input.replace(/\s+/g, " ").slice(0, 70)}`
    );
  });

  await message.reply(
    `ค้างอยู่ ${rows.length} งาน (⚙️ กำลังทำ · ⏳ รอคิว)\n${lines.join("\n")}\n\n` +
      "ยกเลิกด้วย `/ยกเลิก <รหัส>` หรือ `/ยกเลิก ทั้งหมด`",
  );
}

/** ยกเลิกงานค้าง — รับรหัสแปดตัวหน้าที่ `/งาน` แสดง */
async function replyCancel(message: Message, argument: string): Promise<void> {
  const key = argument.trim().replace(/`/g, "");
  const rows = await listPendingTasks();

  if (rows.length === 0) {
    await message.reply("ไม่มีงานค้างให้ยกเลิกครับ");
    return;
  }

  if (key.length === 0) {
    await message.reply(
      "ระบุรหัสด้วยครับ เช่น `/ยกเลิก 1dd90659` — ดูรหัสได้จาก `/งาน`\n" +
        "หรือ `/ยกเลิก ทั้งหมด` เพื่อล้างทั้งหมด",
    );
    return;
  }

  if (/^(ทั้งหมด|all)$/i.test(key)) {
    let done = 0;
    for (const row of rows) if (await cancelTask(row.id)) done += 1;
    await message.reply(
      `ยกเลิกแล้ว ${done} งาน` +
        (done < rows.length ? ` (อีก ${rows.length - done} งานทำจบไปก่อน)` : ""),
    );
    return;
  }

  const hits = rows.filter((row) => row.id.startsWith(key));
  if (hits.length === 0) {
    await message.reply(
      `ไม่พบงานค้างรหัสขึ้นต้นด้วย \`${key}\` — ดูรหัสที่ใช้ได้จาก \`/งาน\``,
    );
    return;
  }
  if (hits.length > 1) {
    await message.reply(
      `รหัส \`${key}\` ตรงกับ ${hits.length} งาน พิมพ์ให้ยาวขึ้นอีกหน่อยครับ`,
    );
    return;
  }

  const target = hits[0]!;
  const who = getAgent(target.agentId)?.name ?? target.agentId;
  await message.reply(
    (await cancelTask(target.id))
      ? `ยกเลิกงานของ **${who}** แล้วครับ` +
        (target.status === "running"
          ? " — กำลังทำอยู่ จะหยุดเมื่อจบรอบที่ค้างอยู่ (รอบที่จ่ายไปแล้วปล่อยให้จบ)"
          : " — ยังไม่ได้เริ่ม จึงไม่เสียค่าโมเดลเลย")
      : "งานนี้ทำจบไปก่อนแล้วครับ ยกเลิกไม่ทัน",
  );
}

/** คืนเธรดนี้ให้ตัวตั้งต้น — ห้องไม่เคยเปลี่ยนเจ้าของอยู่แล้ว จึงไม่มีอะไรให้คืน */
async function replyReturn(message: Message): Promise<void> {
  if (!message.channel.isThread()) {
    await message.reply(
      "ห้องเป็นของโฟ้ดโฟ้ดอยู่แล้วครับ ไม่ต้องคืน — " +
        "งานของผู้เชี่ยวชาญอยู่ในเธรด สั่งด้วย `/มอบ <ชื่อ> <งาน>`",
    );
    return;
  }
  await resetRoute(message.channel.id);
  const back = requireAgent(
    await resolveAgentForChannel(message.channel.parentId),
  );
  await message.reply(`คืนแล้วครับ — **${back.name}** รับงานเธรดนี้ตามปกติ`);
}


/**
 * กล่องที่เปิดค้างอยู่ทั้งหมด
 *
 * กล่องที่ลืมไว้ไม่ได้เงียบ — บันทึกในกล่องถูกแนบเข้างานทุกใบในเธรดนั้นต่อไปเรื่อย ๆ
 * และถ้าเธรดถูกลบทิ้ง จะไม่มีที่ให้พิมพ์ `/ปิด` อีกเลย
 */
async function replyAllProjects(message: Message): Promise<void> {
  const all = await listProjects();
  const open = all.filter((row) => row.status === "open");

  if (open.length === 0) {
    await message.reply(
      `ไม่มีกล่องเปิดค้างอยู่ครับ (ปิดไปแล้ว ${all.length} กล่อง)`,
    );
    return;
  }

  const lines = open.map((row) => {
    const notes = row.noteCount > 0 ? `${row.noteCount} บันทึก` : "ยังไม่มีบันทึก";
    const switches = [
      row.ignoreKnowledge ? "ลืมความรู้เดิม" : "",
      row.autoApprove ? "จำไว้เลย" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      `• <#${row.sourceRef}> — ${notes}${switches ? ` · ${switches}` : ""}`
    );
  });

  await message.reply(
    `เปิดค้างอยู่ ${open.length} กล่อง (ปิดไปแล้ว ${all.length - open.length})\n` +
      `${lines.join("\n")}\n\nปิดได้โดยพิมพ์ \`/ปิด\` ในเธรดนั้น หรือจัดการที่หน้า /admin/projects`,
  );
}

async function replyProjectStatus(message: Message): Promise<void> {
  const ref = boxOf(message);
  if (!ref) {
    await message.reply(NOT_A_BOX);
    return;
  }
  const project = await getProject(ref);
  if (!project) {
    await message.reply("เธรดนี้ยังไม่มีกล่อง (จะสร้างเองเมื่อพิมพ์คุยครั้งแรก)");
    return;
  }
  const notes = await listProjectNotes(ref);
  // ใครรับงานตรงนี้ — เธรดตั้งเส้นทางเองได้ ต้องเห็นด้วยตาว่ากำลังคุยกับใคร
  const answering = requireAgent(
    (await explicitRoute(ref)) ??
      (await resolveAgentForChannel(
        message.channel.isThread() ? message.channel.parentId : message.channel.id,
      )),
  );
  await message.reply(
    `ผู้รับงานที่นี่: **${answering.name}**\n` +
      `กล่องนี้: **${project.status === "open" ? "เปิดอยู่" : "ปิดแล้ว"}**\n` +
      `บันทึกในกล่อง ${notes.length} ข้อ` +
      (project.status === "closed" ? " (ปิดแล้วจึงไม่ถูกแนบ แต่ยังไม่ได้ลบ)" : "") +
      "\n" +
      `อย่าเอาความรู้เดิมมาใช้: ${project.ignoreKnowledge ? "เปิด" : "ปิด"} · ` +
      `จำไว้เลย: ${project.autoApprove ? "เปิด" : "ปิด"}`,
  );
}

/**
 * ปิดกล่อง แล้วให้เอเจ้นท์ทบทวนครั้งเดียวว่ามีอะไรควรเลื่อนขึ้นเป็นความรู้ถาวร
 *
 * **จังหวะปิดกล่องคือจังหวะเดียวที่รู้จริงว่าอะไรมีค่าพอจะจำ** — ระหว่างทาง
 * ยังไม่รู้ว่าอะไรจะได้ใช้อีก พอจบแล้วถึงเห็นภาพรวม จึงเป็นจังหวะที่ถามครั้งเดียวคุ้มที่สุด
 * (ถามทุกครั้งที่จบงานย่อยคือการจ่ายค่าโมเดลให้คำถามที่ตอบไม่ได้)
 */
async function replyCloseProject(message: Message): Promise<void> {
  const ref = boxOf(message);
  if (!ref) {
    await message.reply(NOT_A_BOX);
    return;
  }
  await ensureProject(ref, message.channel.isThread() ? message.channel.name : null);
  const closed = await closeProject(ref);
  const notes = await listProjectNotes(ref);

  if (!closed) {
    await message.reply("ปิดกล่องไม่สำเร็จครับ");
    return;
  }

  if (notes.length === 0) {
    await message.reply(
      "ปิดกล่องแล้วครับ — ไม่มีบันทึกในกล่องนี้ จึงไม่มีอะไรให้ทบทวน",
    );
    return;
  }

  // ให้เอเจ้นท์เจ้าของห้องเป็นคนทบทวน (ตามตารางเส้นทาง)
  const agentId = await resolveAgentForChannel(
    message.channel.isThread()
      ? message.channel.parentId
      : message.channel.id,
  );
  const task = await createTask({
    source: "discord",
    sourceRef: ref,
    agentId,
    input:
      "โปรเจกต์นี้ปิดแล้ว ทบทวนบันทึกของโปรเจกต์ทั้งหมดครั้งเดียว " +
      "ถ้ามีข้อไหนเป็น **วิธีทำงาน** ที่จะได้ใช้กับงานอื่นอีก ให้จดด้วย remember " +
      "(ห้ามจดข้อเท็จจริงที่ฐานข้อมูลเก็บอยู่แล้ว และห้ามจดเรื่องเฉพาะของงานนี้) " +
      "ถ้าไม่มีอะไรคุ้มค่าจำ ให้ตอบสั้น ๆ ว่าไม่มี แล้วจบ\n\n" +
      "บันทึกในกล่อง:\n" +
      notes
        .map((note) => `- ${note.title ? note.title + ": " : ""}${note.body}`)
        .join("\n"),
    stage: "ทบทวนตอนปิดกล่อง",
  });
  await addTaskEvent(task.id, "queued", "ปิดกล่องโปรเจกต์ ให้ทบทวนความรู้");
  await enqueueTask(task.id);

  await message.reply(
    `ปิดกล่องแล้วครับ — บันทึก ${notes.length} ข้อหยุดถูกแนบ (ยังไม่ได้ลบ)\n` +
      "กำลังให้ทบทวนว่ามีอะไรควรจำถาวรไหม สิ่งที่เสนอจะรอให้ตรวจที่หน้า dashboard",
  );
}

async function replyReopenProject(message: Message): Promise<void> {
  const ref = boxOf(message);
  if (!ref) {
    await message.reply(NOT_A_BOX);
    return;
  }
  const opened = await reopenProject(ref);
  await message.reply(
    opened
      ? "เปิดกล่องกลับมาแล้วครับ บันทึกในกล่องถูกแนบเหมือนเดิม"
      : "เธรดนี้ยังไม่เคยมีกล่องครับ",
  );
}

async function replySwitch(
  message: Message,
  field: "ignoreKnowledge" | "autoApprove",
  argument: string,
): Promise<void> {
  const ref = boxOf(message);
  if (!ref) {
    await message.reply(NOT_A_BOX);
    return;
  }
  // ไม่ระบุ = เปิด (คนพิมพ์คำสั่งนี้มักตั้งใจจะเปิด) ปิดต้องพิมพ์ว่า "ปิด"
  const on = !/^(ปิด|off|no)$/i.test(argument.trim());
  const project = await setProjectSwitch(ref, { [field]: on });

  const label =
    field === "ignoreKnowledge" ? "อย่าเอาความรู้เดิมมาใช้" : "จำไว้เลย";
  const note =
    field === "ignoreKnowledge"
      ? "เอเจ้นท์จะไม่ได้รับความจำถาวรของตัวเองในกล่องนี้เลย"
      : "สิ่งที่เอเจ้นท์จดในกล่องนี้จะเข้าความจำถาวรทันทีโดยไม่ต้องรออนุมัติ";

  await message.reply(
    `${label}: **${on ? "เปิด" : "ปิด"}**\n${on ? note : "กลับไปเป็นค่าปกติแล้ว"}` +
      (project.status === "closed" ? "\n(กล่องนี้ปิดอยู่)" : ""),
  );
}
