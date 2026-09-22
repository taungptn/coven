import { matchStaffByThaiName } from "../db/staff.js";
import {
  createGroupRecords,
  ensureOrder,
  getOrder,
  setOrderStaff,
  updateOrder,
  type OrderFields,
  type TravelOrderWithStaff,
} from "../db/travel-orders.js";

/**
 * รายงานไปราชการหนึ่งครั้ง — แกนกลางที่ทั้งผู้ดูแลและครูใช้ร่วมกัน
 *
 * ต้องอยู่ที่เดียวเพราะลำดับของมันมีเหตุผลอยู่ทุกขั้น และถ้าสองฝั่งทำคนละลำดับ
 * ครูที่รายงานเองกับผู้ดูแลที่รายงานแทนจะได้ผลไม่เหมือนกันโดยไม่มีใครรู้
 *
 * ลำดับคือ: หาคำสั่ง (ไม่มีก็สร้างค้างไว้เป็นฉบับร่าง) → เติมรายละเอียดที่กรอกมา →
 * ผูกรายชื่อผู้ไปเพิ่มเข้าไป → สร้างรายการให้ทุกคนในคำสั่ง
 */

/** แปลงชื่อที่พิมพ์มาเป็นรหัสครู — ห้ามเดาเมื่อตรงหลายคน */
export async function resolveStaffNames(
  typedNames: string[],
): Promise<number[] | { error: string }> {
  const ids: number[] = [];

  for (const typed of typedNames) {
    const found = await matchStaffByThaiName(typed);
    if (found.length === 0) {
      return { error: `ไม่พบชื่อ "${typed}" ในทะเบียนครู` };
    }
    /**
     * ตรงหลายคนแล้วเดาคือความผิดพลาดที่ตรวจย้อนยากที่สุด — ผลงานไปขึ้นชื่อคนอื่น
     * และไม่มีใครรู้จนกว่าเจ้าตัวจะมาไล่ดูรายการของตัวเอง
     */
    if (found.length > 1) {
      return {
        error:
          `ชื่อ "${typed}" ตรงกับหลายคน: ` +
          found.slice(0, 5).map((r) => `${r.firstName} ${r.lastName}`).join(" · ") +
          " — พิมพ์ให้ครบกว่านี้",
      };
    }
    ids.push(found[0]!.id);
  }

  return ids;
}

export interface TravelReportResult {
  orderId: number;
  created: number;
  order: TravelOrderWithStaff | undefined;
}

export async function reportTravelOrder(args: {
  orderNo: string;
  orderYear: number;
  kindId: number;
  /** ทุกคนที่อยู่ในรายงานนี้ — ตัวแรกคือคนที่กดรายงาน */
  staffIds: number[];
  /** รายละเอียดของ **คำสั่ง** ไม่ใช่ของรายการ — ล้างค่าว่างมาแล้ว */
  fields: OrderFields;
  createdByStaffId?: number;
  /** ครูรายงานเองด้วยภาพกิจกรรม */
  isCertificate?: boolean;
  /**
   * เติมเฉพาะช่องที่คำสั่งยังว่าง ไม่ทับของเดิม — ใช้กับฝั่งครู
   *
   * คำสั่งหนึ่งใบใช้ร่วมกันทุกคนที่ไป ถ้าครูคนที่สิบพิมพ์ชื่อเรื่องต่างไปนิดเดียว
   * แล้วทับของเดิม รายการของอีกเก้าคนที่รายงานไปแล้วจะอ้างเรื่องคนละอย่างทันที
   * ฝั่งผู้ดูแลทับได้เพราะนั่นคือหน้าที่ของเขา — เติมข้อมูลให้คำสั่งที่ครูสร้างค้างไว้
   */
  fillMissingOnly?: boolean;
}): Promise<TravelReportResult> {
  /**
   * คำสั่งที่ยังไม่มีในระบบถูกสร้างค้างไว้เป็นฉบับร่าง ไม่ใช่ปฏิเสธไป
   *
   * เพราะคนที่ถือคำสั่งอยู่ในมือคือครู ส่วนผู้ดูแลเป็นคนบันทึกคำสั่งเข้าระบบทีหลัง
   * ถ้ารอให้มีคำสั่งก่อนถึงรายงานได้ ครูจะรายงานไม่ได้เลยในวันที่กลับจากราชการ
   */
  const order = await ensureOrder({
    orderNo: args.orderNo,
    orderYear: args.orderYear,
    fields: { ...args.fields, isDraft: true },
    createdByStaffId: args.createdByStaffId,
  });

  // คำสั่งที่มีอยู่แล้วก็เติมรายละเอียดตามที่กรอกมาด้วย — อาจกำลังเติมให้ฉบับร่างที่ค้างอยู่
  await updateOrder(
    order.id,
    args.fillMissingOnly ? onlyMissing(order, args.fields) : args.fields,
  );

  await setOrderStaff(order.id, [
    ...new Set([...order.staff.map((p) => p.id), ...args.staffIds]),
  ]);

  const created = await createGroupRecords({
    orderId: order.id,
    kindId: args.kindId,
    staffIds: args.staffIds,
    submittedByStaffId: args.staffIds[0]!,
    isCertificate: args.isCertificate,
  });

  return { orderId: order.id, created, order: await getOrder(order.id) };
}

/** เก็บเฉพาะช่องที่ของเดิมยังว่าง — ว่างคือ null หรือสตริงเปล่า */
function onlyMissing(
  order: TravelOrderWithStaff,
  fields: OrderFields,
): OrderFields {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === "") continue;
    const existing = (order as unknown as Record<string, unknown>)[key];
    if (existing === null || existing === undefined || existing === "") {
      kept[key] = value;
    }
  }
  return kept as OrderFields;
}
