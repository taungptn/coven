/**
 * ตรวจวันที่ที่อ่านได้จากเกียรติบัตร ก่อนบันทึก
 *
 * เลขไทยหลายตัวหน้าตาใกล้กันจนโมเดลมองสลับได้ โดยเฉพาะ ๔ กับ ๙ — ๒๕๖๙ กลายเป็น
 * ๒๕๖๔ แล้วผลงานไปอยู่ผิดปีงบโดยไม่มีอะไรฟ้อง ตัวใบก็ถูกลบจากดิสก์ไปแล้วหลังอัป Drive
 *
 * **การเทียบ dateText กับ startDate จับ "มองผิด" ไม่ได้** เพราะถ้าโมเดลมองเห็น ๔
 * มันเขียนผิดทั้งสองช่องเหมือนกัน ที่จับได้คือความผิดพลาดตอน **แปลง** (ลืมลบ ๕๔๓
 * สลับวันกับเดือน พิมพ์ปีผิดหลัก) ซึ่งเป็นคนละกลุ่มแต่เกิดบ่อยพอกัน
 *
 * ส่วนการมองผิดจับด้วยความเป็นไปได้: ใบลงวันที่ล่วงหน้าไม่ได้
 */

/** ตัวแปลงอยู่ที่ db/text.ts เพราะที่นั่นเป็นจุดที่ทุกอย่างถูกทำให้เป็นแบบเดียวก่อนเก็บ */
export { arabicDigits as thaiToArabic } from "../db/text.js";
import { arabicDigits as thaiToArabic } from "../db/text.js";

/** ชื่อเดือนไทย ทั้งเต็มและย่อ — เรียงตามลำดับเดือน */
const MONTHS = [
  ["มกราคม", "ม.ค."],
  ["กุมภาพันธ์", "ก.พ."],
  ["มีนาคม", "มี.ค."],
  ["เมษายน", "เม.ย."],
  ["พฤษภาคม", "พ.ค."],
  ["มิถุนายน", "มิ.ย."],
  ["กรกฎาคม", "ก.ค."],
  ["สิงหาคม", "ส.ค."],
  ["กันยายน", "ก.ย."],
  ["ตุลาคม", "ต.ค."],
  ["พฤศจิกายน", "พ.ย."],
  ["ธันวาคม", "ธ.ค."],
];

export interface ParsedDateText {
  /** วันแรกที่พบ — งานหลายวัน ("๑๙–๒๑ ก.ค.") เอาตัวแรก */
  day?: number;
  /** ๑–๑๒ */
  month?: number;
  /** ปี พ.ศ. ตามที่พิมพ์บนใบ */
  buddhistYear?: number;
}

/**
 * อ่านวัน เดือน ปี จากข้อความไทยแบบหลวม ๆ
 *
 * หลวมโดยตั้งใจ — ข้อความบนใบมีได้ทุกแบบ ("ให้ไว้ ณ วันที่ ๒๔ เดือนสิงหาคม
 * พุทธศักราช ๒๕๖๙") ไม่ต้องเข้าใจทั้งประโยค แค่หยิบสามตัวเลขที่ต้องใช้
 * อ่านไม่ออกคืนค่าว่างไป ไม่ใช่เดา — เดาแล้วผิดแย่กว่าไม่ตรวจ
 */
export function parseThaiDateText(text: string): ParsedDateText {
  const value = thaiToArabic(text);
  const result: ParsedDateText = {};

  for (let i = 0; i < MONTHS.length; i++) {
    if (MONTHS[i]!.some((name) => value.includes(name))) {
      result.month = i + 1;
      break;
    }
  }

  /**
   * ปีคือเลขสี่หลักที่ขึ้นต้นด้วย ๒๔–๒๕ — จำกัดช่วงไว้เพราะบนใบมีเลขสี่หลักอื่น
   * ปนอยู่เสมอ (เลขที่หนังสือ จำนวนชั่วโมง รหัสหลักสูตร)
   */
  const year = value.match(/\b(2[45]\d{2})\b/);
  if (year) result.buddhistYear = Number(year[1]);

  /**
   * วันคือเลข ๑–๒ หลักตัวแรกที่ไม่ใช่ส่วนของปี — ตัดปีออกก่อนค่อยหา
   * ไม่งั้น "๒๕๖๙" จะถูกอ่านเป็นวันที่ ๒๕
   */
  const withoutYear = year ? value.replace(year[1]!, " ") : value;
  const day = withoutYear.match(/\b(\d{1,2})\b/);
  if (day) {
    const n = Number(day[1]);
    if (n >= 1 && n <= 31) result.day = n;
  }

  return result;
}

export interface DateVerdict {
  /** ข้อความบอกโมเดลให้แก้แล้วเรียกใหม่ — null = ผ่าน */
  retry: string | null;
  /** เรื่องที่ควรให้คนดู แต่ไม่ถึงกับห้ามบันทึก */
  warn: string | null;
}

/** ใบที่เก่ากว่านี้ยังบันทึกได้ แต่ติดธงให้เจ้าของระบบดู */
const OLD_YEARS = 3;

export function checkCertificateDate(args: {
  dateText: string | null | undefined;
  /** ค.ศ. รูปแบบ YYYY-MM-DD */
  startDate: string;
  today?: Date;
}): DateVerdict {
  const today = args.today ?? new Date();
  const todayIso = toIso(today);

  /**
   * เกียรติบัตรลงวันที่ล่วงหน้าไม่ได้ — จับการมองเลขผิดที่ดันปีให้โตขึ้น
   * (๔→๙, ๖→๘, ๑→๗) ซึ่งเป็นครึ่งหนึ่งของความผิดพลาดกลุ่มนี้
   *
   * เช็คหลังแปลงเป็น ค.ศ. แล้ว จึงไม่ขัดกับกฎในไฟล์สกิลที่ห้ามทักท้วงว่า
   * ปี พ.ศ. บนใบเป็นอนาคต (พ.ศ. ล้ำ ค.ศ. อยู่ ๕๔๓ ปี เป็นเรื่องปกติ)
   */
  if (args.startDate > todayIso) {
    return {
      retry:
        `วันที่ ${args.startDate} อยู่ในอนาคต (วันนี้ ${todayIso}) ` +
        "เกียรติบัตรลงวันที่ล่วงหน้าไม่ได้ — ดูเลขปีบนใบอีกครั้ง " +
        "เลขไทยที่มักสลับกันคือ ๔ กับ ๙ · ๖ กับ ๘ · ๑ กับ ๗",
      warn: null,
    };
  }

  const startYear = Number(args.startDate.slice(0, 4));
  const startMonth = Number(args.startDate.slice(5, 7));
  const startDay = Number(args.startDate.slice(8, 10));

  if (args.dateText) {
    const printed = parseThaiDateText(args.dateText);

    if (printed.buddhistYear !== undefined) {
      const expected = printed.buddhistYear - 543;
      if (expected !== startYear) {
        return {
          retry:
            `ปีไม่ตรงกัน — ข้อความบนใบว่า "${args.dateText}" (พ.ศ. ${printed.buddhistYear} = ค.ศ. ${expected}) ` +
            `แต่ startDate เป็น ${args.startDate} แก้ให้ตรงกันแล้วเรียกใหม่`,
          warn: null,
        };
      }
    }

    if (printed.month !== undefined && printed.month !== startMonth) {
      return {
        retry:
          `เดือนไม่ตรงกัน — ข้อความบนใบว่า "${args.dateText}" (เดือนที่ ${printed.month}) ` +
          `แต่ startDate เป็น ${args.startDate} แก้ให้ตรงกันแล้วเรียกใหม่`,
        warn: null,
      };
    }

    /**
     * วันไม่ตรงเตือนอย่างเดียว ไม่ให้แก้ — งานหลายวันเขียน "๑๙–๒๑ กรกฎาคม"
     * ซึ่งตัวอ่านหยิบ ๑๙ มา ส่วน startDate อาจเป็นวันอื่นในช่วงนั้นโดยตั้งใจ
     */
    if (printed.day !== undefined && printed.day !== startDay) {
      return {
        retry: null,
        warn: `วันที่บนใบ "${args.dateText}" ไม่ตรงกับที่บันทึก ${args.startDate}`,
      };
    }
  }

  /**
   * ใบเก่าบันทึกได้ ไม่ตีตก — ครูตามเก็บเกียรติบัตรเก่าหลายปีเป็นเรื่องปกติ
   * กฎที่ปฏิเสธปีเก่าจะทำให้ใบจริงหายโดยครูไม่รู้ตัว (เหตุผลเดียวกับ TITLE_SIMILARITY)
   * แต่ถ้ามาจากการมองเลขผิด ธงนี้คือสิ่งเดียวที่จะทำให้มีคนเห็น
   */
  if (startYear < today.getFullYear() - OLD_YEARS) {
    return {
      retry: null,
      warn: `ใบลงวันที่ ${args.startDate} ซึ่งเก่ากว่า ${OLD_YEARS} ปี — เช็คเลขปีอีกครั้งว่าอ่านถูก`,
    };
  }

  return { retry: null, warn: null };
}

function toIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
