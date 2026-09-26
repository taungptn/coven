/**
 * เมนูลัดด้านล่างแชท LINE (rich menu)
 *
 * ไฟล์นี้คือแหล่งความจริงแหล่งเดียวของเมนู — ทั้งภาพที่ครูเห็นและพิกัดที่กดได้
 * ถูกสร้างจาก LAYOUT ชุดเดียวกัน (ดู rich-menu-image.ts) ถ้าแยกกันเขียนสองที่
 * วันหนึ่งจะมีคนขยับปุ่มในภาพแล้วลืมขยับพิกัด ครูจะกด "ตรวจสอบการลา"
 * แล้วได้หน้าส่งเกียรติบัตรแทน โดยไม่มีอะไรฟ้องว่าผิด
 *
 * อ้างอิง: https://developers.line.biz/en/reference/messaging-api/#rich-menu-object
 */

import { config } from "../config.js";

/** ขนาดที่ LINE รับ: 2500×1686 (สองแถว) หรือ 2500×843 (แถวเดียว) */
export const RICH_MENU_WIDTH = 2500;
export const RICH_MENU_HEIGHT = 1686;

/** แถวบนสูงเท่าแถวล่างพอดี */
const ROW_HEIGHT = RICH_MENU_HEIGHT / 2;

/**
 * ชื่อเมนูที่ใช้ทั้งฝั่ง LINE และตอนล้างของเก่า
 *
 * สคริปต์ติดตั้งลบเมนูที่ชื่อนี้ทิ้งก่อนสร้างใหม่เสมอ — LINE เก็บเมนูเก่าไว้ให้ทั้งหมด
 * ถ้าไม่ลบ ติดตั้งสิบครั้งก็มีขยะสิบอัน (โควตาสูงสุด 1,000 อัน/บัญชี)
 */
export const RICH_MENU_NAME = "hrapp-main";

/** ข้อความบนแถบที่ครูกดเพื่อเปิดเมนู */
export const RICH_MENU_CHAT_BAR_TEXT = "เมนู";

/** ปุ่มที่ตอบด้วย postback — id ตัวนี้คือค่าที่วิ่งกลับมาใน event */
export type MenuActionId =
  | "activity_report"
  | "review_records"
  | "gallery"
  | "leave_check"
  | "hr_forms";

/** postback ของเมนูส่งมาในรูป "menu=<id>" */
export const POSTBACK_PREFIX = "menu=";

export function parseMenuPostback(data: string): MenuActionId | undefined {
  if (!data.startsWith(POSTBACK_PREFIX)) return undefined;
  const id = data.slice(POSTBACK_PREFIX.length);
  return MENU_ACTION_IDS.has(id) ? (id as MenuActionId) : undefined;
}

/**
 * leave_check ยังอยู่ทั้งที่ไม่มีปุ่มแล้ว — เมนูรุ่นเก่าค้างอยู่ในเครื่องครูที่ยัง
 * ไม่ได้ดึงหน้าจอรีเฟรช กดแล้วต้องได้คำตอบ ไม่ใช่เงียบหรือขึ้นว่าไม่รู้จักปุ่ม
 */
const MENU_ACTION_IDS = new Set<string>([
  "activity_report",
  "review_records",
  "gallery",
  "leave_check",
  "hr_forms",
]);

export type LineRichMenuAction =
  | { type: "postback"; label: string; data: string; displayText?: string }
  | { type: "cameraRoll"; label: string }
  | { type: "camera"; label: string }
  | { type: "message"; label: string; text: string }
  | { type: "uri"; label: string; uri: string };

export interface RichMenuBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RichMenuArea {
  bounds: RichMenuBounds;
  action: LineRichMenuAction;
}

/** สิ่งที่วาดในช่องหนึ่งช่อง — ใช้ทั้งวาดภาพและสร้างพิกัด */
export interface MenuTile {
  bounds: RichMenuBounds;
  label: string;
  /** บรรทัดเล็กใต้ป้าย เว้นได้ */
  hint?: string;
  icon: "certificate" | "camera" | "clipboard" | "calendar" | "gallery" | "form";
  /** primary = ช่องเด่นสีเข้ม (ช่องบนซ้าย ที่มีโลโก้อยู่ด้วย) */
  tone: "primary" | "accent" | "plain";
  /** วางโลโก้โรงเรียนไว้มุมบนซ้ายของช่องนี้ */
  withLogo?: boolean;
  /** ใช้หน้าน้องมุดสังแทนไอคอนเส้นตรงกลางช่อง — ไม่มีวงกลมรอง */
  face?: boolean;
  /**
   * ไม่มี action = ช่องนั้นไม่ถูกลงทะเบียนเป็นพื้นที่กดบน LINE เลย
   *
   * ต่างจากการใส่ action ที่ไม่ทำอะไร — แบบนั้นครูกดแล้วมีอะไรบางอย่างเกิดขึ้น
   * (ข้อความของตัวเองโผล่ในแชท หรือระบบตอบว่าไม่รู้จัก) ซึ่งอ่านออกว่า "พัง"
   * ส่วนช่องที่กดแล้วเงียบสนิทอ่านออกว่า "ยังไม่เปิด" ซึ่งตรงกับความจริง
   */
  action?: LineRichMenuAction;
  /** วาดหน้าน้องมุดสังเต็มช่องแทนไอคอนกับป้าย — ใช้กับช่องที่ยังไม่มีหน้าที่ */
  portrait?: boolean;
}

/**
 * ผัง 2 ปุ่มบน / 3 ปุ่มล่าง ตามที่เจ้าของระบบสั่ง
 * มุมบนซ้ายเป็นบริเวณโลโก้ ซ้อนอยู่ในช่อง "ส่งเกียรติบัตร" ซึ่งเป็นงานหลักของระบบ
 */
export const MENU_TILES: readonly MenuTile[] = [
  {
    bounds: { x: 0, y: 0, width: 1250, height: ROW_HEIGHT },
    label: "ส่งเกียรติบัตร",
    hint: "เลือกรูปจากคลังภาพ ระบบอ่านและบันทึกให้",
    icon: "certificate",
    tone: "primary",
    /**
     * หน้าน้องมุดสังอยู่ตรงกลางช่องแทนไอคอนเหรียญ ไม่มีตราเล็กที่มุมอีกแล้ว
     * ช่องนี้เป็นงานหลักของระบบ ตัวการ์ตูนจึงอยู่ตรงที่สายตาไปก่อน
     */
    face: true,
    // เปิดคลังภาพให้เลย ไม่ต้องวิ่งผ่านเซิร์ฟเวอร์ — ครูกดครั้งเดียวถึงรูปที่จะส่ง
    action: { type: "cameraRoll", label: "ส่งเกียรติบัตร" },
  },
  {
    bounds: { x: 1250, y: 0, width: 1250, height: ROW_HEIGHT },
    label: "รายงานโดยใช้\nรูปกิจกรรม",
    hint: "ภาพกิจกรรมที่ไม่ใช่เกียรติบัตร",
    icon: "camera",
    tone: "accent",
    action: {
      type: "postback",
      // ตรงกับชื่อหน้าที่เปิดขึ้นมา และอยู่ในเพดาน ๒๐ ตัวของ LINE
      // (ของเดิม ๒๒ ตัว รอดมาได้เพราะ LINE บังคับเพดานเฉพาะ action แบบ postback
      //  ส่วนปุ่มนี้ถูกแปลงเป็น uri เมื่อตั้ง LIFF_ID แล้ว — พึ่งช่องโหว่นั้นไม่ได้)
      label: "รายงานกรอกข้อมูลเอง",
      data: `${POSTBACK_PREFIX}activity_report`,
    },
  },
  {
    bounds: { x: 0, y: ROW_HEIGHT, width: 833, height: ROW_HEIGHT },
    label: "สรุปรายงานของฉัน\nตรวจสอบแก้ไข",
    icon: "clipboard",
    tone: "plain",
    action: {
      type: "postback",
      label: "ตรวจสอบแก้ไขรายงาน",
      data: `${POSTBACK_PREFIX}review_records`,
    },
  },
  {
    bounds: { x: 833, y: ROW_HEIGHT, width: 834, height: ROW_HEIGHT },
    label: "เข้า Drive เก็บภาพ\nและฟอร์มงานบุคคล",
    icon: "gallery",
    tone: "plain",
    action: {
      type: "postback",
      // LINE จำกัด label ของ action ไว้ ๒๐ ตัวอักษร — ข้อความที่ครูเห็นจริงคือ
      // ตัวหนังสือในภาพเมนู (ช่อง label ด้านบน) ตัวนี้เป็นแค่ชื่อกำกับให้ LINE
      label: "คลังภาพเกียรติบัตร",
      data: `${POSTBACK_PREFIX}gallery`,
    },
  },
  {
    /**
     * ช่องรูปน้องมุดสัง — **ยังไม่มีหน้าที่ ตามที่เจ้าของระบบสั่ง**
     * ฟอร์มงานบุคคลย้ายไปรวมกับปุ่ม Drive ข้าง ๆ แล้ว
     */
    bounds: { x: 1667, y: ROW_HEIGHT, width: 833, height: ROW_HEIGHT },
    label: "",
    icon: "form",
    tone: "plain",
    portrait: true,
  },
];

/**
 * ปุ่มที่มีหน้าเว็บรองรับแล้ว ชี้ไปหน้า LIFF เมื่อตั้ง LIFF_ID แล้ว
 *
 * ยังไม่ได้ตั้ง = คงเป็น postback ที่ตอบด้วยข้อความไปก่อน ไม่ใช่ปุ่มตายที่กดแล้วเงียบ
 * ภาพเมนูไม่ต้องเปลี่ยนตาม เพราะปุ่มเดิมเขียนว่าอะไรก็ยังทำสิ่งนั้น
 *
 * ทั้งสองปุ่มไปหน้าเดียวกัน ต่างกันที่พารามิเตอร์ — ที่อยู่ของหน้า LIFF ตั้งไว้ใน
 * console ของ LINE ซึ่งโค้ดเปลี่ยนให้เองไม่ได้ การเพิ่ม path ใหม่จึงต้องไปตั้งฝั่งนั้น
 * ด้วยมือทุกครั้ง ลืมเมื่อไหร่ครูทั้งโรงเรียนกดแล้วเจอ 404
 */
const LIFF_TILES: Partial<Record<MenuActionId, string>> = {
  review_records: "",
  activity_report: "?view=report",
};

function actionFor(tile: MenuTile): LineRichMenuAction {
  // ผู้เรียกกรองช่องที่ไม่มี action ออกไปแล้ว — เช็คซ้ำเพื่อให้ตัวตรวจชนิดพอใจ
  if (!tile.action) throw new Error("ช่องนี้ไม่มีการกระทำ ไม่ควรถูกเรียก");
  if (tile.action.type !== "postback") return tile.action;

  const id = parseMenuPostback(tile.action.data);

  /**
   * ปุ่มคลังภาพ "พูดแทนครู" แล้วปล่อยให้ LINE ตอบการ์ดเอง ไม่เปิดลิงก์ตรง
   *
   * เปิดลิงก์ตรงเร็วที่สุดก็จริง แต่ไม่เหลืออะไรไว้ในห้องแชท — **เมนูลัดไม่มีบน
   * LINE ในคอม** ครูที่นั่งทำงานหน้าคอมจึงเข้าคลังภาพไม่ได้เลย ส่วนการ์ดที่ค้าง
   * อยู่ในประวัติแชทซิงก์ไปเครื่องคอมด้วย กดจากตรงนั้นได้
   *
   * **ยังไม่มีเซิร์ฟเวอร์อยู่ในเส้นทางเหมือนเดิม** คนตอบคือ LINE เอง ไม่ใช่เรา
   * ต่างจาก postback ที่ต้องวิ่งไป LINE → webhook เรา → ตอบกลับ → LINE ส่งให้ครู
   * ซึ่งเงียบสนิทระหว่างทางจนครูกดซ้ำแล้วได้คำตอบมาพร้อมกันหลายอัน
   */
  if (id === "gallery") {
    return { type: "message", label: tile.action.label, text: GALLERY_KEYWORD };
  }
  const suffix = id ? LIFF_TILES[id] : undefined;
  if (suffix === undefined) return tile.action;

  const { liffId } = config.teacher;
  if (!liffId) return tile.action;
  return {
    type: "uri",
    label: tile.action.label,
    uri: `https://liff.line.me/${liffId}${suffix}`,
  };
}

/**
 * คำที่ปุ่มคลังภาพส่งเข้าแชทแทนครู
 *
 * **ต้องตรงเป๊ะกับคำหลักใน LINE OA Manager → ตอบกลับอัตโนมัติ** ไม่ตรงเมื่อไหร่
 * ปุ่มนี้กลายเป็นการส่งข้อความเปล่าที่ไม่มีใครตอบ และไม่มีอะไรฟ้องให้รู้เลย
 * — คำหลักอยู่คนละระบบกับโค้ด เปลี่ยนฝั่งโน้นแล้วต้องมาเปลี่ยนที่นี่ด้วยเสมอ
 */
export const GALLERY_KEYWORD = "คลัง";

/** LINE ปฏิเสธทั้งคำขอถ้ามี label ไหนยาวเกินนี้ */
export const MAX_ACTION_LABEL = 20;

export interface RichMenuDefinition {
  size: { width: number; height: number };
  selected: boolean;
  name: string;
  chatBarText: string;
  areas: RichMenuArea[];
}

/** โครงเมนูที่ส่งให้ LINE — พิกัดมาจาก MENU_TILES ชุดเดียวกับที่ใช้วาดภาพ */
export function buildRichMenuDefinition(): RichMenuDefinition {
  return {
    size: { width: RICH_MENU_WIDTH, height: RICH_MENU_HEIGHT },
    // true = เปิดเมนูค้างไว้ตั้งแต่ครูเข้าห้องแชท ไม่ต้องกดแถบเอง
    selected: true,
    name: RICH_MENU_NAME,
    chatBarText: RICH_MENU_CHAT_BAR_TEXT,
    // ช่องที่ไม่มี action ไม่ถูกลงทะเบียนเป็นพื้นที่กด — LINE ไม่บังคับให้พื้นที่ครอบทั้งภาพ
    areas: MENU_TILES.filter((tile) => tile.action !== undefined).map((tile) => ({
      bounds: tile.bounds,
      action: actionFor(tile),
    })),
  };
}
