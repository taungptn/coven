import { ThreadAutoArchiveDuration, type Message } from "discord.js";

import { listAgents, requireAgent } from "../agents/registry.js";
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
  addTaskEvent,
  createTask,
  DEFAULT_HISTORY_TURNS as HISTORY_TURNS,
} from "../db/repo.js";
import { enqueueTask } from "../queue/index.js";
import { storeAttachments } from "./attachments.js";
import { agentVoice } from "./voices.js";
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
      await replyNewThread(message, argument);
      return true;

    case "/ช่วย":
    case "/ช่วยเหลือ":
      await message.reply(
        "**ห้องนี้ = แชท** พิมพ์ถามได้เลย โฟ้ดโฟ้ดจำย้อนหลัง " +
          `${HISTORY_TURNS} ตาสนทนา ของเก่ากว่านั้นหลุดไปเอง\n` +
          "**เธรด = โปรเจกต์** จำเท่ากัน **บวก** บันทึกที่เอเจ้นท์จดไว้ ซึ่งไม่หลุดจนกว่าจะ `/ปิด`\n" +
          "คำตอบมาเป็น reply ใต้ข้อความที่สั่ง จึงตามได้ว่าอันไหนตอบเรื่องไหน " +
          "แม้จะสั่งค้างไว้หลายเรื่องพร้อมกัน\n\n" +
          "**คำสั่ง**\n" +
          "`/แยก <ชื่อเรื่อง>` — แตกเธรดไว้ทำเป็นโปรเจกต์\n" +
          "`/แยก <ชื่อเอเจ้นท์> <งานที่จะสั่ง>` — แตกเธรด **แล้วเริ่มงานให้เลย** ไม่ผ่านโฟ้ดโฟ้ด\n" +
          "   เช่น `/แยก กุ้บกิ้บ ออกคำสั่งไปราชการ ๑๑๓ ครูศุภิสิทธิ์` (แนบไฟล์มาด้วยได้)\n" +
          "   เร็วกว่าและถูกกว่าหนึ่งเทิร์นเต็ม ๆ\n" +
          "`/กล่อง` — ดูว่าเธรดนี้จำอะไรไว้บ้าง · `/กล่อง ทั้งหมด` — กล่องที่เปิดค้างอยู่ทุกอัน\n" +
          "`/มอบ <ชื่อเอเจ้นท์>` — ให้ตัวนั้นรับงานที่นี่ตั้งแต่นี้ไป · `/คืน` — กลับค่าเดิม\n" +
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
    await message.reply("ใช้แบบนี้ครับ: `/ยกเลิกผูกบัญชี วิชชญะ ฤทธิแดง`");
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
/**
 * หาเอเจ้นท์จากคำแรกที่ผู้ใช้พิมพ์ — ชื่อไทย · ชื่ออังกฤษ · id
 *
 * ไม่ตรงใครก็คืน undefined แล้วให้คำนั้นเป็นส่วนหนึ่งของชื่อเรื่องตามเดิม
 * ดีกว่าเดาว่าน่าจะหมายถึงใคร แล้วเปิดเธรดให้คนที่ผู้ใช้ไม่ได้เรียก
 *
 * ตัดตัวที่ผูกกับช่องทางเดียวออก (น้องมุดสังอยู่กับ LINE) — เปิดเธรดให้มันใน Discord
 * ได้เธรดที่ไม่มีใครตอบ
 */
function agentByName(word: string): string | undefined {
  const key = word.trim().toLowerCase();
  if (key.length === 0) return undefined;
  return listAgents().find(
    (agent) =>
      !agent.internalOnly &&
      (agent.id.toLowerCase() === key ||
        agent.name.toLowerCase() === key ||
        (agent.nameEn ?? "").toLowerCase() === key),
  )?.id;
}

async function replyNewThread(message: Message, title: string): Promise<void> {
  if (message.channel.isThread()) {
    await message.reply("อยู่ในเธรดอยู่แล้วครับ — เธรดนี้แยกจากห้องเรียบร้อย");
    return;
  }
  // startThread ต้องการ guild — DM ไม่มีเธรดให้แตกอยู่แล้ว
  if (!message.inGuild()) {
    await message.reply("ที่นี่แตกเธรดไม่ได้ครับ");
    return;
  }
  // คำแรกอาจเป็นชื่อเอเจ้นท์ที่อยากสั่งตรง — ที่เหลือคือชื่อเรื่อง
  const [firstWord = "", ...restWords] = title.trim().split(/\s+/);
  const agentId = agentByName(firstWord);
  const name = (agentId ? restWords.join(" ") : title).trim() || "คุยแยก";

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
 * ย้ายผู้รับงานของ "ที่ที่พิมพ์อยู่" — ห้องก็ได้ เธรดก็ได้
 *
 * ต่างจาก `/แยก <ชื่อ>` ตรงที่ไม่เปิดเธรดใหม่ ใช้กับของที่มีอยู่แล้ว เช่นเธรดแจ้งเตือน
 * หนังสือใหม่จาก MyOffice ที่ระบบเปิดให้เอง — อยากให้กุ้บกิ้บร่างตอบก็มอบเธรดนั้น
 * ให้มันไปเลย ไม่ต้องคัดลอกข้อความหรือเซฟไฟล์ไปที่อื่น
 */
async function replyHandOver(message: Message, name: string): Promise<void> {
  const here = message.channel.id;
  const inThread = message.channel.isThread();
  const place = inThread ? "เธรดนี้" : "ห้องนี้";

  if (/^(คืน|เดิม|reset)$/i.test(name.trim())) {
    await resetRoute(here);
    const back = requireAgent(
      inThread
        ? await resolveAgentForChannel(message.channel.parentId)
        : await resolveAgentForChannel(here),
    );
    await message.reply(`คืนค่าเดิมแล้วครับ — **${back.name}** รับงาน${place}ตามปกติ`);
    return;
  }

  const agentId = agentByName(name);
  if (!agentId) {
    const names = listAgents()
      .filter((agent) => !agent.internalOnly)
      .map((agent) => `\`${agent.name}\``)
      .join(" · ");
    await message.reply(
      `ไม่รู้จัก "${name}" ครับ — มอบให้ได้: ${names}\nหรือ \`/มอบ คืน\` เพื่อกลับค่าเดิม`,
    );
    return;
  }

  // ป้ายชื่อไว้ให้คนอ่านในหน้า /admin/agents — ห้องใส่ # นำหน้าให้รู้ว่าเป็นห้อง
  const channel = message.channel;
  const label = channel.isThread()
    ? channel.name
    : "name" in channel && channel.name
      ? `#${channel.name}`
      : null;
  await setRoute(here, agentId, label);

  /*
   * ลองสวมหน้ากากทันทีแล้วบอกผลเลย
   *
   * ถ้าบอทไม่มีสิทธิ์ Manage Webhooks ระบบจะถอยไปใช้ชื่อบัญชีบอทเงียบ ๆ ซึ่งถูก
   * ในแง่ว่างานไม่หาย แต่ผิดในแง่ที่คนสั่งไม่มีทางรู้ว่าทำไมรูปไม่เปลี่ยน —
   * เคยเสียเวลาไปหนึ่งรอบกับเรื่องนี้มาแล้ว
   */
  const voice = await agentVoice(here, agentId);
  await message.reply(
    `**${requireAgent(agentId).name}** รับงาน${place}ตั้งแต่นี้ไปครับ — พิมพ์สั่งได้เลย` +
      (voice
        ? " และจะตอบในชื่อกับรูปของตัวเอง"
        : "\n⚠️ แต่จะยังขึ้นเป็นชื่อบอทอยู่ เพราะบอทไม่มีสิทธิ์ **Manage Webhooks**" +
          " ในห้องนี้ — เปิดที่ Server Settings → Roles → role ของบอท") +
      "\nอยากกลับไปเหมือนเดิมพิมพ์ `/คืน`",
  );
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
