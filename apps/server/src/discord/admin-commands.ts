import { ThreadAutoArchiveDuration, type Message } from "discord.js";

import { resolveAgentForChannel } from "../db/routes.js";
import {
  closeProject,
  ensureProject,
  getProject,
  listProjectNotes,
  reopenProject,
  setProjectSwitch,
} from "../db/projects.js";
import { addTaskEvent, createTask } from "../db/repo.js";
import { enqueueTask } from "../queue/index.js";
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

  switch (command) {
    case "/รายชื่อผูกบัญชี":
      await replyLinkedAccounts(message);
      return true;

    case "/ยกเลิกผูกบัญชี":
      await replyUnlink(message, argument);
      return true;

    case "/ปิดกล่อง":
      await replyCloseProject(message);
      return true;

    case "/เปิดกล่อง":
      await replyReopenProject(message);
      return true;

    case "/ลืมความรู้เดิม":
      await replySwitch(message, "ignoreKnowledge", argument);
      return true;

    case "/จำไว้เลย":
      await replySwitch(message, "autoApprove", argument);
      return true;

    case "/กล่อง":
      await replyProjectStatus(message);
      return true;

    case "/แยกเธรด":
      await replyNewThread(message, argument);
      return true;

    case "/ช่วยเหลือ":
      await message.reply(
        "คำสั่งผู้ดูแลระบบ\n" +
          "`/รายชื่อผูกบัญชี` — ดูว่าใครผูก LINE ไว้บ้าง\n" +
          "`/ยกเลิกผูกบัญชี <ชื่อ-สกุล>` — ปลดบัญชี LINE ของครูคนนั้น ให้ผูกใหม่ได้\n\n" +
          "**โปรเจกต์ (ที่ที่พิมพ์อยู่ = หนึ่งกล่อง — ห้องก็นับ เธรดก็นับ)**\n" +
          "`/กล่อง` — ดูสถานะกล่องและบันทึกที่มีอยู่\n" +
          "`/แยกเธรด <ชื่อเรื่อง>` — แตกเธรดใหม่ไว้คุยเรื่องนั้นแยก ไม่ปนกับห้อง\n" +
          "`/ปิดกล่อง` — จบโปรเจกต์ · บันทึกหยุดถูกแนบ และให้เอเจ้นท์เสนอว่ามีอะไรควรจำถาวร\n" +
          "`/เปิดกล่อง` — เปิดกลับมาใช้ต่อ\n" +
          "`/ลืมความรู้เดิม เปิด|ปิด` — ไม่เอาความจำถาวรของเอเจ้นท์มาใช้ในกล่องนี้\n" +
          "`/จำไว้เลย เปิด|ปิด` — สิ่งที่เอเจ้นท์จดในกล่องนี้ข้ามขั้นรออนุมัติ",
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
 * ที่ที่คำสั่งถูกพิมพ์ = กล่องที่กำลังพูดถึง
 *
 * ต้องตรงกับ sourceRef ที่ handlers.ts ใช้เป๊ะ ๆ ไม่งั้น `/ปิดกล่อง` จะไปปิดกล่อง
 * ที่ไม่ใช่กล่องของบทสนทนาตรงหน้า ซึ่งเงียบสนิทจนกว่าจะสังเกตว่าโน้ตยังถูกแนบอยู่
 *
 * เดิมรับเฉพาะเธรด เพราะห้องเคยเป็นแค่ที่เปิดงานใหม่ ตอนนี้ห้องเป็นบทสนทนาเต็มตัว
 * จึงมีกล่องของตัวเองได้เหมือนกัน
 */
function boxOf(message: Message): string {
  return message.channel.id;
}

/** ชื่อที่เอาไว้เรียกกล่องในหน้า dashboard — ห้องใช้ #ชื่อห้อง เธรดใช้ชื่อเธรด */
function boxTitle(message: Message): string | null {
  const channel = message.channel;
  if (channel.isThread()) return channel.name;
  return "name" in channel && channel.name ? `#${channel.name}` : null;
}

/**
 * แตกเธรดใหม่จากข้อความคำสั่ง — ทางออกสำหรับตอนที่ไม่อยากให้เรื่องปนกับห้อง
 *
 * มีไว้เพราะเลิกแตกเธรดอัตโนมัติแล้ว การแยกจึงต้องเป็นสิ่งที่ "สั่งเมื่อต้องการ"
 * ไม่ใช่สิ่งที่เกิดขึ้นเองทุกครั้งแล้วต้องทนอยู่กับมัน
 */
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
  const name = title.trim() || "คุยแยก";
  const thread = await message.startThread({
    name: name.length > 90 ? `${name.slice(0, 89)}…` : name,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
  });
  await thread.send(
    "แยกเรื่องมาคุยที่นี่ครับ — เธรดนี้มีประวัติกับกล่องของตัวเอง ไม่ปนกับในห้อง",
  );
}

async function replyProjectStatus(message: Message): Promise<void> {
  const ref = boxOf(message);
  const project = await getProject(ref);
  if (!project) {
    await message.reply("ตรงนี้ยังไม่มีกล่อง (จะสร้างเองเมื่อมีบันทึกหรือตั้งสวิตช์ครั้งแรก)");
    return;
  }
  const notes = await listProjectNotes(ref);
  await message.reply(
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
  await ensureProject(ref, boxTitle(message));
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
  const opened = await reopenProject(boxOf(message));
  await message.reply(
    opened
      ? "เปิดกล่องกลับมาแล้วครับ บันทึกในกล่องถูกแนบเหมือนเดิม"
      : "ตรงนี้ยังไม่เคยมีกล่องครับ",
  );
}

async function replySwitch(
  message: Message,
  field: "ignoreKnowledge" | "autoApprove",
  argument: string,
): Promise<void> {
  const ref = boxOf(message);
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
