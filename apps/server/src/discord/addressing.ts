import { matchAgentName } from "../agents/registry.js";
import type { AgentDefinition } from "../agents/types.js";

/**
 * ข้อความนี้เรียกหาเอเจ้นท์ตัวไหน — ตัดสิน **ต่อข้อความ** ไม่มีสถานะค้าง
 *
 * เดิมคนพิมพ์คุยได้กับเจ้าของห้องตัวเดียว ผู้เชี่ยวชาญซ่อนอยู่หลังโฟ้ดโฟ้ดหรือหลัง `/มอบ`
 * ทั้งที่แต่ละตัวมีบัญชี Discord ของตัวเองอยู่แล้ว — ทีมจึงดูเหมือนมีคนเดียว
 *
 * ทางที่ **ไม่** เลือก: ให้ `@ชื่อ` สลับเจ้าของห้องค้างไว้ เพราะเคยทำแบบนั้นแล้วห้องค้างอยู่กับ
 * กุ้บกิ้บโดยไม่มีอะไรบอก ทุกข้อความหลังจากนั้นไปผิดตัว (commit 8166085) — ที่นี่การเรียก
 * มีผลกับข้อความชุดนี้ชุดเดียว เห็นได้ด้วยตาจาก @ หรือ reply ที่อยู่บนจอ ห้องยังเป็นของเจ้าของเดิม
 *
 * ลำดับ: @บัญชีบอท → reply ข้อความของใคร → พิมพ์ `@ชื่อ` ขึ้นต้น → (ผู้เรียกถอยไปเส้นทางเดิม)
 *
 * ไฟล์นี้ไม่แตะ Discord เลย รับของที่ดึงมาแล้ว — เทสต์ได้ฟรีใน dev/test-discord-orchestra.ts
 */

/** `<@123>` และ `<@!123>` (แบบเก่าที่มีชื่อเล่น) — ตามลำดับที่ปรากฏในข้อความ */
const MENTION = /<@!?(\d+)>/g;

export function mentionedUserIds(content: string): string[] {
  return [...content.matchAll(MENTION)].map((match) => match[1] ?? "");
}

export type Addressee =
  | { kind: "agent"; agentId: string }
  /** เรียกตัวที่รับงานใน Discord ไม่ได้ (น้องมุดสังอยู่กับ LINE) — ต้องบอกเหตุผล ไม่ใช่เงียบ */
  | { kind: "refused"; agent: AgentDefinition };

export interface AddressSignals {
  content: string;
  /** เอเจ้นท์ที่เป็นคนเขียนข้อความที่ถูก reply (หาไม่ได้หรือเป็นข้อความของคน = undefined) */
  repliedAgentId?: string;
}

function toAddressee(agent: AgentDefinition | undefined): Addressee | undefined {
  if (!agent) return undefined;
  return agent.internalOnly
    ? { kind: "refused", agent }
    : { kind: "agent", agentId: agent.id };
}

export function resolveAddressee(
  signals: AddressSignals,
  agentForUser: (userId: string) => string | undefined,
  agentById: (agentId: string) => AgentDefinition | undefined,
): Addressee | undefined {
  // @ ตัวแรกที่เป็นเอเจ้นท์ — @คน (เช่นแท็กตัวเอง) ข้ามไป ไม่ถือว่าเรียกใคร
  for (const userId of mentionedUserIds(signals.content)) {
    const agentId = agentForUser(userId);
    if (agentId) return toAddressee(agentById(agentId));
  }

  if (signals.repliedAgentId) {
    const replied = agentById(signals.repliedAgentId);
    /*
     * reply รายงานของตัวที่รับงานใน Discord ไม่ได้ (น้องมุดสัง) = คุยกับเจ้าของห้องเรื่องรายงานนั้น
     * ไม่ใช่เรียกมุดสัง — เดิมได้คำปฏิเสธกลับมาเฉย ๆ ทั้งที่เจ้าของระบบแค่อยากถามหรือขอแก้ใบนั้น
     * (พิมพ์ `@น้องมุดสัง` ตรง ๆ ยังถูกปฏิเสธเหมือนเดิม — อันนั้นคือการเรียกจริง)
     */
    if (replied && !replied.internalOnly) return toAddressee(replied);
  }

  /*
   * พิมพ์ `@กุ้บกิ้บ` เป็นตัวหนังสือ — ทางสำรองตอนบัญชีของมันยังไม่อยู่ในเซิร์ฟเวอร์
   * (Discord ไม่เสนอชื่อให้เลือก คนก็ยังพิมพ์แบบนี้อยู่ดี) รับเฉพาะคำแรกของข้อความ
   * เพราะ "@" กลางประโยคมักเป็นการพูดถึง ไม่ใช่การเรียก
   */
  const typed = /^\s*@(\S+)/.exec(signals.content)?.[1];
  if (typed) return toAddressee(matchAgentName(typed));

  return undefined;
}

/**
 * ป้ายชื่อที่บอทหลักใส่นำหน้าตอนพูดแทนเอเจ้นท์ที่ไม่มีบัญชีของตัวเอง (`**กุ้บกิ้บ**\n…`)
 *
 * reply ที่ข้อความแบบนี้ต้องไปหาเจ้าของป้าย ไม่ใช่บอทหลัก — ไม่งั้นทีมที่ยังไม่มีบัญชีครบ
 * จะ reply หาใครไม่ได้เลยนอกจากโฟ้ดโฟ้ด
 */
export function agentFromLabel(content: string): string | undefined {
  const label = /^\*\*([^*\n]+)\*\*\n/.exec(content)?.[1];
  return label ? matchAgentName(label)?.id : undefined;
}

/**
 * แปลง `<@123>` ของเอเจ้นท์เป็น `@ชื่อ` ก่อนส่งให้โมเดล
 *
 * เลขยาวสิบเก้าหลักไม่มีความหมายกับโมเดล และถ้าเหลือไว้มันอาจพิมพ์เลขนั้นกลับมาเอง
 * ส่วน @ ที่เป็นคนปล่อยไว้ตามเดิม — ไม่รู้จักก็ไม่เดา
 */
export function humanizeMentions(
  content: string,
  agentForUser: (userId: string) => string | undefined,
  agentName: (agentId: string) => string | undefined,
): string {
  return content.replace(MENTION, (raw, userId: string) => {
    const agentId = agentForUser(userId);
    const name = agentId ? agentName(agentId) : undefined;
    return name ? `@${name}` : raw;
  });
}

/**
 * `/ฟ <คำอธิบาย>` = สั่งจดลงพอร์ตแน่นอน — ไม่ต้องให้โฟ้ดโฟ้ดเดาว่าเป็นงานให้ทำหรือผลงาน
 *
 * เจ้าของระบบเข้าใจ `/ฟ` ว่า "ไฟล์นี้จดลงพอร์ต" ตั้งแต่แรก ซึ่งเป็นความหมายที่ดีกว่าที่ออกแบบไว้
 * (เดิมจะใช้เป็นคำสั่งอัปเดต Vault) — ส่งไฟล์เข้าห้องเดียวกับที่สั่งงาน การตีความจาก
 * รูปประโยคพลาดได้ คำนำหน้าทำให้ชัดโดยไม่ต้องย้ายห้อง
 *
 * ต้องตามด้วยช่องว่างหรือจบข้อความ — "/ฟอร์ม" ไม่ใช่คำสั่งนี้
 */
const PORTFOLIO_PREFIX = /^\s*\/ฟ(?=\s|$)\s*/;

export function portfolioCommand(content: string): { matched: boolean; rest: string } {
  const match = PORTFOLIO_PREFIX.exec(content);
  return match ? { matched: true, rest: content.slice(match[0].length).trim() } : { matched: false, rest: content };
}
