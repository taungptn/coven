/**
 * ชนิดข้อมูลของ LINE Messaging API เท่าที่ระบบนี้ใช้จริง
 *
 * เขียนเองแทนการลง @line/bot-sdk เพราะใช้แค่ 4 คำสั่ง (reply, push, loading, content)
 * และ VPS มีแรม 2GB — ไม่คุ้มที่จะแบก dependency tree ทั้งก้อนเข้ามา
 * อ้างอิง: https://developers.line.biz/en/reference/messaging-api/
 */

/** ต้นทางของ event — ระบบนี้รับเฉพาะ user (แชทตัวต่อตัว) */
export interface LineEventSource {
  type: "user" | "group" | "room";
  userId?: string;
  groupId?: string;
  roomId?: string;
}

export interface LineTextMessage {
  id: string;
  type: "text";
  text: string;
}

export interface LineImageMessage {
  id: string;
  type: "image";
  contentProvider?: { type: "line" | "external" };
  /** รูปที่ส่งพร้อมกันหลายใบจะมี imageSet เดียวกัน — ระบบนี้ยังทำทีละใบ */
  imageSet?: { id: string; index: number; total: number };
}

export interface LineOtherMessage {
  id: string;
  type: "sticker" | "video" | "audio" | "file" | "location";
}

export type LineMessageContent =
  | LineTextMessage
  | LineImageMessage
  | LineOtherMessage;

export interface LineWebhookEvent {
  type:
    | "message"
    | "follow"
    | "unfollow"
    | "join"
    | "leave"
    | "postback"
    | string;
  /** ไม่มีใน unfollow/leave เพราะตอบกลับไม่ได้อยู่แล้ว */
  replyToken?: string;
  source: LineEventSource;
  timestamp: number;
  message?: LineMessageContent;
  /** มีเฉพาะ event ชนิด postback — data คือค่าที่เราฝังไว้ในปุ่มของเมนูลัด */
  postback?: { data: string; params?: Record<string, string> };
  /** true = LINE ส่งซ้ำเพราะรอบก่อนไม่สำเร็จ ต้องทิ้ง ไม่งั้นบันทึกซ้ำ */
  deliveryContext?: { isRedelivery: boolean };
}

export interface LineWebhookBody {
  destination?: string;
  events: LineWebhookEvent[];
}

export interface LineOutgoingTextMessage {
  type: "text";
  text: string;
}

/**
 * การ์ด Flex — ใช้เฉพาะที่ลิงก์ล้วนอ่านยากจริง ๆ (ปุ่มคลังภาพ)
 *
 * ไม่ประกาศโครง Flex ทั้งก้อนเป็นชนิด เพราะสเปกของ LINE ใหญ่มากและเปลี่ยนได้
 * การไล่ประกาศตามจะกลายเป็นงานดูแลที่ไม่ได้อะไรกลับมา — ที่ต้องถูกคือ altText
 * ซึ่งเป็นสิ่งเดียวที่ครูเห็นในรายการแชทและในการแจ้งเตือน
 */
export interface LineOutgoingFlexMessage {
  type: "flex";
  altText: string;
  contents: Record<string, unknown>;
}

export type LineOutgoingMessage =
  | LineOutgoingTextMessage
  | LineOutgoingFlexMessage;

/** replyToken ปลอมที่ LINE ยิงมาตอนกดปุ่ม Verify ในหน้า console */
export const LINE_VERIFY_REPLY_TOKEN = "00000000000000000000000000000000";
