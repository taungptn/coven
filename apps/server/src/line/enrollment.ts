import {
  isStaffAlreadyLinked,
  linkStaffAccount,
  matchStaffByThaiName,
  type StaffCandidate,
} from "../db/staff.js";
import { getTemplate } from "../db/templates.js";
import { notifyAlert, reportLineActivity } from "../discord/notify.js";
import {
  AFFIRMATIVE,
  matches,
  NEGATIVE,
  POLITE_SUFFIX,
  SMALL_TALK,
} from "./vocabulary.js";

/**
 * ผูกบัญชี LINE ของครูเข้ากับทะเบียนบุคลากร
 *
 * ทั้งไฟล์นี้ไม่เรียกโมเดลเลยแม้แต่ครั้งเดียว — ครู ๔๙ คนคูณค่าเรียกโมเดลคือเงินที่เสียเปล่า
 * และที่สำคัญกว่านั้น เครื่องสถานะเดาชื่อคนผิดไม่ได้ ส่วนโมเดลเดาได้
 *
 * ไม่มีขั้นถามยืนยันใช่/ไม่ใช่ — เจอชื่อที่ตรงคนเดียวก็ผูกให้เลย
 * ทะเบียนไม่มีชื่อต้นซ้ำกัน การเจอ "คนเดียว" จึงแปลว่าแน่นอนอยู่แล้ว
 * ถ้าผูกผิดคน ผู้ดูแลปลดให้ได้ที่หน้า dashboard
 */

/**
 * ข้อความทั้งหมดแก้ได้จากหน้า dashboard — ดู db/templates.ts
 *
 * ไม่รู้ชื่อโปรไฟล์ก็ไม่เป็นไร getTemplate ตัดบรรทัดที่ตัวแปรว่างทิ้งให้เอง
 */
export const askName = (displayName?: string): Promise<string> =>
  getTemplate("ask_name", { "ชื่อไลน์": displayName ?? "" });

/** ผลลัพธ์ที่ผู้เรียกต้องส่งกลับไปหาครู */
export interface EnrollmentReply {
  text: string;
  /** true = ผูกบัญชีสำเร็จในรอบนี้ */
  linked: boolean;
}

/**
 * รับข้อความจากคนที่ยังไม่ได้ผูกบัญชี
 * คืนข้อความที่ต้องตอบกลับเสมอ — ผู้เรียกไม่ต้องตัดสินใจอะไรเพิ่ม
 *
 * ไม่มีสถานะค้างระหว่างข้อความอีกแล้ว ทุกข้อความคือความพยายามพิมพ์ชื่อครั้งใหม่
 */
export async function handleEnrollmentMessage(args: {
  lineUserId: string;
  text: string;
  displayName?: string;
}): Promise<EnrollmentReply> {
  const input = args.text.trim();

  if (!looksLikeNameAttempt(input)) {
    return { text: await askName(), linked: false };
  }

  // ครูมักพิมพ์ "พุทธินันท์ครับ" ติดคำลงท้ายมาด้วย
  const cleaned = input.replace(POLITE_SUFFIX, "").trim();
  const candidates = await matchStaffByThaiName(cleaned);

  if (candidates.length === 0) {
    // แจ้งผู้ดูแลเฉพาะที่ดูเหมือนพยายามผูกบัญชีจริง ไม่ใช่คำหลุดมาคำเดียว
    if (cleaned.length >= 4) {
      await notifyAlert(
        `⚠️ มีคนพยายามผูกบัญชี LINE ด้วยชื่อ "${cleaned}" แต่ไม่พบในทะเบียนบุคลากร`,
      ).catch(() => undefined);
    }
    return { text: await getTemplate("name_not_found"), linked: false };
  }

  if (candidates.length > 1) {
    // ห้ามเลือกให้เอง — ชื่อคล้ายกันสองคนแล้วเดาผิด เท่ากับบันทึกผลงานผิดคน
    const list = candidates
      .slice(0, 5)
      .map((row) => `• ${displayCandidate(row)}`)
      .join("\n");
    return {
      text: await getTemplate("name_ambiguous", { "รายชื่อ": list }),
      linked: false,
    };
  }

  const [match] = candidates;
  if (!match) return { text: await getTemplate("name_not_found"), linked: false };

  if (await isStaffAlreadyLinked(match.id)) {
    return {
      text: await getTemplate("already_linked", {
        "ชื่อครู": displayCandidate(match),
      }),
      linked: false,
    };
  }

  // เจอคนเดียว = ผูกเลย ไม่ต้องถามยืนยัน
  await linkStaffAccount({
    lineUserId: args.lineUserId,
    staffId: match.id,
    claimedName: cleaned,
    displayName: args.displayName,
  });

  // แจ้งผู้ดูแลไว้เป็นร่องรอยตรวจสอบ ไม่ใช่ประตูกั้น
  // ครูผูกได้ทันที แต่ผู้ดูแลเห็นทุกการผูกและปลดทีหลังได้ที่ dashboard
  await reportLineActivity(
    `🔗 ผูกบัญชีใหม่: "${args.displayName ?? "ไม่ทราบชื่อ LINE"}" → ${displayCandidate(match)}`,
  ).catch(() => undefined);

  return {
    text: await getTemplate("link_success", {
      "ชื่อครู": displayCandidate(match),
    }),
    linked: true,
  };
}

/**
 * ข้อความนี้พอจะเป็นความพยายามพิมพ์ชื่อไหม
 *
 * คำทักทายคือสิ่งแรกที่ครูพิมพ์เข้ามา ไม่ใช่ชื่อตัวเอง ถ้าไม่ดักไว้
 * "สวัสดีครับ" จะถูกเอาไปค้นทะเบียนแล้วตอบว่าไม่พบตั้งแต่ประโยคแรกที่คุย
 *
 * เกณฑ์ความยาวเหลือ ๒ ตัวอักษร เพราะตอนนี้รับชื่อต้นอย่างเดียว
 * และในทะเบียนมีชื่อสั้นระดับนั้นอยู่จริง
 */
function looksLikeNameAttempt(input: string): boolean {
  if (matches(AFFIRMATIVE, input)) return false;
  if (matches(NEGATIVE, input)) return false;
  if (matches(SMALL_TALK, input)) return false;
  return input.replace(/\s/g, "").length >= 2;
}

function displayCandidate(row: StaffCandidate): string {
  return `${row.prefix ?? ""}${row.firstName} ${row.lastName}`.trim();
}
