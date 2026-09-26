import { eq } from "drizzle-orm";

import { db } from "./client.js";
import { messageTemplates } from "./schema.js";

/**
 * ข้อความที่ครูเห็นทาง LINE — แก้ได้จากหน้า dashboard โดยไม่ต้อง deploy
 *
 * ค่าเริ่มต้นอยู่ที่นี่ ส่วนตารางเก็บเฉพาะข้อความที่ถูกแก้แล้ว
 * เพิ่มข้อความใหม่จึงทำได้โดยไม่ต้องเขียน migration และ "คืนค่าเดิม" คือลบแถวทิ้ง
 *
 * โหลดทั้งหมดครั้งเดียวแล้วแคชไว้ เพราะทุกข้อความที่ตอบครูต้องอ่านค่านี้
 * แก้จากหน้าเว็บแล้วล้างแคชทันที ไม่ต้องรีสตาร์ต
 */
export const TEMPLATE_DEFAULTS = {
  ask_name:
    "สวัสดีครับ {{ชื่อไลน์}}\n" +
    "นี่คือระบบบันทึกเกียรติบัตรของโรงเรียน\n\n" +
    "ใช้ครั้งแรกต้องผูกบัญชีก่อนครับ\n" +
    "กรุณาพิมพ์ ชื่อ ของท่าน (ไม่ต้องใส่นามสกุล)\n\n" +
    "ตัวอย่าง: พุทธินันท์",
  name_not_found:
    "ไม่พบชื่อนี้ในทะเบียนบุคลากรครับ\n\n" +
    "ลองพิมพ์ชื่อต้นอย่างเดียว ไม่ต้องใส่คำนำหน้าและนามสกุล\n" +
    "ถ้ายังไม่ได้ รบกวนแจ้งกลุ่มบริหารงานบุคคลให้ตรวจทะเบียนให้ครับ",
  name_ambiguous:
    "พบชื่อใกล้เคียงหลายคนครับ\n\n{{รายชื่อ}}\n\n" +
    "รบกวนพิมพ์ชื่อ-นามสกุลให้ครบถ้วนอีกครั้งครับ",
  already_linked:
    "ชื่อ {{ชื่อครู}} มีบัญชี LINE ผูกอยู่แล้วครับ\n\n" +
    "ถ้าเป็นเครื่องใหม่ของท่านเอง รบกวนแจ้งผู้ดูแลระบบให้ปลดบัญชีเดิมก่อน",
  link_success:
    "ผูกบัญชีเรียบร้อยครับ {{ชื่อครู}}\n\nส่งรูปเกียรติบัตรเข้ามาได้เลยครับ",
  welcome_back: "ยินดีต้อนรับกลับครับ {{ชื่อครู}}",
  out_of_scope:
    "ระบบนี้รับเฉพาะรูปเกียรติบัตรครับ\n\n" +
    "ส่งรูปเข้ามาได้เลย ระบบจะอ่านและบันทึกให้อัตโนมัติ\n" +
    "ถ้าข้อมูลผิดหรือต้องการแก้ไข รบกวนแจ้งกลุ่มบริหารงานบุคคลครับ",
  unsupported_message: "ตอนนี้รับเฉพาะข้อความกับรูปภาพครับ",
  image_too_large:
    "รูปใหญ่เกินไปครับ ระบบรับได้ไม่เกิน 10MB\n\n" +
    "รบกวนถ่ายใหม่หรือย่อขนาดแล้วส่งมาอีกครั้งครับ",
  task_failed: "ขออภัยครับ ระบบขัดข้องชั่วคราว รบกวนส่งรูปใหม่อีกครั้งครับ",
  record_saved:
    "บันทึกรายการ : {{เรื่อง}}\n\n" +
    "ชื่อบนเกียรติบัตร: {{ชื่อครู}}\n" +
    "ประเภท: {{ประเภท}}\n" +
    "หน่วยงานที่จัด: {{หน่วยงาน}}\n" +
    "สถานที่: {{สถานที่}}\n" +
    "วันที่: {{วันที่}}\n" +
    "จำนวนชั่วโมง: {{ชั่วโมง}}",
  record_duplicate:
    "พบรายการนี้ซ้ำ ไม่ได้บันทึกเพิ่มครับ\n\n{{เรื่อง}}\n{{วันที่}}",
  photo_not_certificate:
    "ภาพนี้ไม่ใช่เกียรติบัตรครับ ระบบจึงยังไม่ได้บันทึกให้\n\n" +
    "ถ้าเป็นภาพกิจกรรมที่ต้องการรายงาน รบกวนกรอกรายละเอียดเองที่เมนูด้านล่างครับ\n" +
    "เพราะระบบอ่านชื่องาน หน่วยงาน และวันที่จากภาพกิจกรรมไม่ได้ ถ้าเดาแล้วผิดจะแก้ยากกว่า",
  record_incomplete:
    "อ่านข้อมูลได้ไม่ครบครับ ยังบันทึกไม่ได้\n\n" +
    "ขาด: {{ที่ขาด}}\n\n" +
    "รบกวนถ่ายใหม่ให้เห็นข้อความชัดกว่านี้แล้วส่งมาอีกครั้งครับ",

  // ── ปุ่มบนเมนูลัดใต้แชท (ดู line/rich-menu.ts) ─────────────
  //
  // ปุ่ม "ตรวจสอบแก้ไขรายงาน" กับ "รายงานโดยใช้รูปกิจกรรม" เปิดหน้า LIFF ตรง ๆ แล้ว
  // เมื่อตั้ง LIFF_ID — ข้อความสองอันนั้นจึงเป็น **ทางสำรองตอนยังไม่ได้ตั้งค่า**
  // ไม่ใช่คำตอบปกติอีกต่อไป (ดู actionFor ใน line/rich-menu.ts)
  // ส่วนอีกสองปุ่มยังไม่มีระบบหลังบ้านของตัวเอง จึงตอบด้วยข้อความอยู่
  // ผู้ดูแลแก้ข้อความเองได้ที่หน้า dashboard
  menu_activity_report:
    "ส่งรูปกิจกรรมเข้ามาได้เลยครับ\n\n" +
    "ภาพกิจกรรมไม่มีชื่องาน หน่วยงาน และวันที่เหมือนเกียรติบัตร ระบบจึงอ่านเองไม่ได้\n" +
    "รบกวนพิมพ์รายละเอียดส่งตามมาด้วยครับ: ชื่อกิจกรรม / หน่วยงานที่จัด / วันที่\n\n" +
    "กลุ่มบริหารงานบุคคลจะบันทึกให้ครับ",
  menu_review_records:
    "ตรวจสอบและแก้ไขรายงานได้ที่กลุ่มบริหารงานบุคคลครับ\n\n" +
    "ถ้าพบข้อมูลผิด รบกวนแจ้งชื่อเรื่องและวันที่ของรายการนั้น แล้วจะแก้ไขให้ครับ",
  /**
   * ใช้เฉพาะตอนยังไม่ได้ตั้งค่า Drive — ปกติปุ่มนี้ตอบด้วยลิงก์โฟลเดอร์จริง
   * ที่ประกอบสดตอนกด (ดู line/handlers.ts) ไม่ได้อ่านจากเทมเพลตนี้
   */
  menu_gallery:
    "ยังไม่ได้ตั้งค่าที่เก็บภาพบน Google Drive ครับ\n\n" +
    "แจ้งผู้ดูแลระบบเพื่อตั้งค่าก่อน แล้วปุ่มนี้จะส่งลิงก์โฟลเดอร์ให้ทันที",
  menu_leave_check:
    "ข้อมูลการลาอยู่ที่ระบบ MyOffice ของโรงเรียนครับ\n\n" +
    "ระบบนี้ยังไม่ได้เชื่อมข้อมูลการลา รบกวนตรวจสอบที่ MyOffice " +
    "หรือสอบถามกลุ่มบริหารงานบุคคลครับ",
  menu_hr_forms:
    "ขอรับแบบฟอร์มงานบุคคลได้ที่กลุ่มบริหารงานบุคคลครับ\n\n" +
    "ถ้าต้องการให้ระบบส่งลิงก์ฟอร์มให้อัตโนมัติ แจ้งผู้ดูแลระบบเพื่อตั้งค่าข้อความนี้ได้ครับ",

  /**
   * ข้อความของรายงาน .docx — ส่งทันทีที่รับคำสั่ง แล้วตามด้วยการ์ดตอนเสร็จ
   *
   * **โครงการ์ด Flex อยู่ในโค้ด แก้จากหน้า dashboard ไม่ได้** ที่แก้ได้คือถ้อยคำ
   * ในการ์ด — หัวการ์ด คำอธิบาย และป้ายบนปุ่ม การเปิดให้แก้โครงสร้าง JSON
   * ทั้งก้อนจากหน้าเว็บแปลว่าพิมพ์ผิดวงเล็บเดียวแล้วครูไม่ได้รับอะไรเลย
   * โดยไม่มีอะไรฟ้อง ซึ่งแลกไม่คุ้มกับอิสระที่ได้มา
   */
  report_queued:
    "รับคำสั่งสร้างรายงานแล้วครับ กำลังรวบรวมข้อมูลและรูปอยู่\n\n" +
    "ใช้เวลาสักครู่ ไม่ต้องกดซ้ำนะครับ เสร็จแล้วจะส่งลิงก์มาให้ที่นี่",
  report_ready_header: "รายงานพร้อมแล้ว",
  report_ready_note: "ลิงก์ใช้ได้ 24 ชั่วโมง เปิดจากคอมได้ครับ",
  report_ready_button: "เปิดรายงาน",
  report_failed:
    "ขออภัยครับ สร้างรายงานของ {{ขอบเขต}} ไม่สำเร็จ\n\nรบกวนลองสั่งใหม่อีกครั้ง",
} as const;

export type TemplateKey = keyof typeof TEMPLATE_DEFAULTS;

/** คำอธิบายว่าข้อความแต่ละอันโผล่ตอนไหน — แสดงในหน้า dashboard */
export const TEMPLATE_LABELS: Record<TemplateKey, string> = {
  ask_name:
    "ชวนให้ครูพิมพ์ชื่อเพื่อผูกบัญชี (ตอนแอดเพื่อน / ยังไม่ผูก) · ใช้ {{ชื่อไลน์}} ได้ = ชื่อที่ครูตั้งไว้ในโปรไฟล์ LINE (ไม่รู้ชื่อ บรรทัดที่มีตัวแปรนี้จะหายไปทั้งบรรทัด)",
  name_not_found: "พิมพ์ชื่อมาแล้วไม่พบในทะเบียนบุคลากร",
  name_ambiguous: "พบชื่อใกล้เคียงหลายคน ต้องให้พิมพ์ให้ชัดขึ้น",
  already_linked: "ชื่อนี้มีคนผูกบัญชีไปแล้ว",
  link_success: "ผูกบัญชีสำเร็จ",
  welcome_back: "ครูที่ผูกบัญชีแล้วแอดเพื่อนกลับเข้ามาใหม่",
  out_of_scope: "ครูพิมพ์ข้อความอื่นที่ไม่ใช่การส่งรูป",
  unsupported_message: "ครูส่งสติกเกอร์ วิดีโอ หรือไฟล์",
  image_too_large: "ครูส่งรูปที่ใหญ่เกินขนาดที่ระบบรับได้",
  task_failed: "ระบบขัดข้องระหว่างอ่านเกียรติบัตร",
  record_saved: "อ่านเกียรติบัตรเสร็จและบันทึกแล้ว (บรรทัดที่ไม่มีข้อมูลจะถูกตัดออกอัตโนมัติ)",
  record_duplicate: "ส่งเกียรติบัตรที่มีอยู่แล้วเข้ามาซ้ำ",
  photo_not_certificate: "ครูส่งภาพกิจกรรมแทนเกียรติบัตร ระบบไม่บันทึกให้ ต้องกรอกเอง",
  record_incomplete: "อ่านเกียรติบัตรได้ไม่ครบ จึงไม่บันทึก",
  menu_activity_report: "กดปุ่ม \"รายงานโดยใช้รูปกิจกรรม\" บนเมนูลัด",
  menu_review_records: "กดปุ่ม \"ตรวจสอบแก้ไขรายงาน\" บนเมนูลัด",
  menu_gallery: "กดปุ่ม \"ดูคลังภาพเกียรติบัตร/รางวัล\" ตอนที่ยังไม่ได้ตั้งค่า Drive",
  menu_leave_check: "กดปุ่ม \"ตรวจสอบการลา\" บนเมนูลัด (เมนูรุ่นเก่าที่ยังค้างในเครื่องครู)",
  menu_hr_forms: "กดปุ่ม \"ฟอร์มงานบุคคล\" บนเมนูลัด",
  report_queued: "ตอบรับทันทีที่ครูกดสั่งสร้างรายงาน ก่อนเริ่มทำจริง",
  report_ready_header: "หัวการ์ดตอนรายงานเสร็จ (โครงการ์ดอยู่ในโค้ด แก้ได้เฉพาะถ้อยคำ)",
  report_ready_note: "บรรทัดท้ายในการ์ด บอกอายุลิงก์",
  report_ready_button: "ป้ายบนปุ่มในการ์ด · สั้น ๆ พอ ปุ่มแคบ",
  report_failed: "สร้างรายงานไม่สำเร็จ · ใช้ {{ขอบเขต}} ได้",
};

interface TemplateOverride {
  body: string;
  enabled: boolean;
}

let cache: Map<string, TemplateOverride> | undefined;

async function load(): Promise<Map<string, TemplateOverride>> {
  if (cache) return cache;
  const rows = await db
    .select({
      key: messageTemplates.key,
      body: messageTemplates.body,
      enabled: messageTemplates.enabled,
    })
    .from(messageTemplates);
  cache = new Map(rows.map((row) => [row.key, { body: row.body, enabled: row.enabled }]));
  return cache;
}

/**
 * ข้อความนี้เปิดอยู่ไหม — ปิดแล้วเซิร์ฟเวอร์จะไม่ตอบอะไรเลยในจังหวะนั้น
 *
 * มีไว้เพราะ LINE ตอบอัตโนมัติได้เองจาก OA Manager ถ้าเราตอบด้วย ครูจะได้
 * คำตอบสองครั้งต่อการพิมพ์หนึ่งครั้ง — ต้องปิดได้เป็นรายข้อความ ไม่ใช่ปิด
 * webhook ทั้งตัว ซึ่งจะทำให้ระบบอ่านเกียรติบัตรหยุดตามไปด้วย
 *
 * อ่านฐานไม่ได้ให้ถือว่าเปิด — เงียบใส่ครูแย่กว่าตอบซ้ำ
 */
export async function isTemplateEnabled(key: TemplateKey): Promise<boolean> {
  try {
    return (await load()).get(key)?.enabled ?? true;
  } catch (error) {
    console.error("[templates] อ่านสถานะเปิดปิดไม่ได้ ถือว่าเปิด:", error);
    return true;
  }
}

/** ข้อความสำหรับตอบกลับ — คืน undefined เมื่อถูกปิดไว้ แปลว่า "อย่าตอบ" */
export async function getReply(
  key: TemplateKey,
  vars: Record<string, string> = {},
): Promise<string | undefined> {
  return (await isTemplateEnabled(key)) ? getTemplate(key, vars) : undefined;
}

export function clearTemplateCache(): void {
  cache = undefined;
}

/**
 * ดึงข้อความพร้อมแทนค่าในวงเล็บปีกกา
 *
 * ล้มเหลวแล้วคืนค่าเริ่มต้นเสมอ — ฐานข้อมูลมีปัญหาไม่ควรทำให้ครูไม่ได้รับคำตอบ
 */
export async function getTemplate(
  key: TemplateKey,
  vars: Record<string, string> = {},
): Promise<string> {
  let body: string = TEMPLATE_DEFAULTS[key];
  try {
    body = (await load()).get(key)?.body ?? TEMPLATE_DEFAULTS[key];
  } catch (error) {
    console.error("[templates] อ่านข้อความจากฐานข้อมูลไม่ได้ ใช้ค่าเริ่มต้น:", error);
  }
  /**
   * แทนค่าแล้วตัดบรรทัดที่ไม่มีข้อมูลทิ้ง
   *
   * ใบเกียรติบัตรหลายใบไม่ระบุสถานที่หรือจำนวนชั่วโมง ถ้าปล่อยไว้ครูจะเห็น
   * "สถานที่:" ลอย ๆ ทุกใบจนรกสายตา — บรรทัดไหนมีตัวแปรที่ค่าว่าง ให้หายไปทั้งบรรทัด
   */
  const emptyVars = new Set(
    Object.entries(vars)
      .filter(([, value]) => value.trim().length === 0)
      .map(([name]) => name),
  );

  const kept = body.split("\n").filter((line) => {
    for (const name of emptyVars) {
      if (line.includes(`{{${name}}}`)) return false;
    }
    return true;
  });

  body = kept.join("\n");
  for (const [name, value] of Object.entries(vars)) {
    body = body.replaceAll(`{{${name}}}`, value);
  }
  return body.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * ข้อความที่ปิดได้ — ปิดแล้วเซิร์ฟเวอร์เงียบ ไม่ตอบอะไรเลยในจังหวะนั้น
 *
 * มีแค่ข้อความที่ "ไม่ตอบก็ไม่พัง" เท่านั้น — ครูพิมพ์อะไรมาแล้วเงียบ ก็แค่เงียบ
 * ต่างจากข้อความของการผูกบัญชีหรือผลการอ่านเกียรติบัตร ซึ่งถ้าเงียบแล้วครูจะ
 * ไม่รู้ว่าเกิดอะไรขึ้น และไม่มีทางรู้ด้วยว่าต้องทำอะไรต่อ
 *
 * ปิดจากหน้า dashboard เมื่อย้ายไปให้ LINE ตอบอัตโนมัติแทน (ตั้งใน OA Manager)
 */
const OPTIONAL_TEMPLATES = new Set<TemplateKey>([
  "out_of_scope",
  "unsupported_message",
  "menu_activity_report",
  "menu_review_records",
  "menu_gallery",
  "menu_leave_check",
  "menu_hr_forms",
]);

export function canDisableTemplate(key: TemplateKey): boolean {
  return OPTIONAL_TEMPLATES.has(key);
}

export interface TemplateRow {
  key: TemplateKey;
  label: string;
  body: string;
  isDefault: boolean;
  defaultBody: string;
  /** ปิดแล้วเซิร์ฟเวอร์จะไม่ตอบข้อความนี้เลย — ใช้เมื่อ LINE ตอบอัตโนมัติแทน */
  enabled: boolean;
  /** ปิดได้ไหม — ข้อความที่ถ้าเงียบแล้วครูจะไม่รู้ว่าต้องทำอะไรต่อ ปิดไม่ได้ */
  canDisable: boolean;
}

export async function listTemplates(): Promise<TemplateRow[]> {
  const overrides = await load();
  return (Object.keys(TEMPLATE_DEFAULTS) as TemplateKey[]).map((key) => ({
    key,
    label: TEMPLATE_LABELS[key],
    body: overrides.get(key)?.body ?? TEMPLATE_DEFAULTS[key],
    isDefault: !overrides.has(key),
    defaultBody: TEMPLATE_DEFAULTS[key],
    enabled: overrides.get(key)?.enabled ?? true,
    canDisable: canDisableTemplate(key),
  }));
}

export function isTemplateKey(key: string): key is TemplateKey {
  return key in TEMPLATE_DEFAULTS;
}

export async function setTemplate(
  key: TemplateKey,
  body: string,
  updatedBy: string,
): Promise<void> {
  await db
    .insert(messageTemplates)
    .values({ key, body, updatedBy })
    .onConflictDoUpdate({
      target: messageTemplates.key,
      set: { body, updatedBy, updatedAt: new Date() },
    });
  clearTemplateCache();
}

/** คืนค่าเริ่มต้น = ลบแถวที่แก้ไว้ทิ้ง */
export async function resetTemplate(key: TemplateKey): Promise<void> {
  await db.delete(messageTemplates).where(eq(messageTemplates.key, key));
  clearTemplateCache();
}

/**
 * เปิดหรือปิดการตอบข้อความหนึ่ง
 *
 * เขียนเป็นแถวเสมอ ไม่ว่าจะเคยแก้ข้อความหรือไม่ — ไม่มีแถว = เปิดและใช้ค่าเริ่มต้น
 * จึงต้องมีแถวถึงจะจำได้ว่า "ปิดไว้" ส่วน body ใช้ค่าปัจจุบันเพื่อไม่ให้การปิด
 * ไปล้างข้อความที่เคยแก้ไว้
 */
export async function setTemplateEnabled(
  key: TemplateKey,
  enabled: boolean,
  updatedBy: string,
): Promise<void> {
  const current = (await load()).get(key)?.body ?? TEMPLATE_DEFAULTS[key];
  await db
    .insert(messageTemplates)
    .values({ key, body: current, enabled, updatedBy })
    .onConflictDoUpdate({
      target: messageTemplates.key,
      set: { enabled, updatedBy, updatedAt: new Date() },
    });
  clearTemplateCache();
}
