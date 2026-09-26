import { config } from "../config.js";
import type { LineOutgoingMessage } from "./types.js";

const API_BASE = "https://api.line.me/v2/bot";
/** ไฟล์แนบอยู่คนละโฮสต์กับ API ปกติ */
const DATA_BASE = "https://api-data.line.me/v2/bot";

/**
 * ตัวเชื่อม LINE Messaging API
 *
 * ใช้ fetch ของ Node ตรง ๆ ตามแบบเดียวกับ integrations/myoffice/client.ts
 * ไม่ลง @line/bot-sdk เพราะใช้แค่ไม่กี่คำสั่ง (ตอบ ส่ง โหลดไฟล์ และติดตั้งเมนูลัด)
 */
export class LineClient {
  constructor(private readonly accessToken: string) {}

  private async request(path: string, body: unknown): Promise<void> {
    await this.call("POST", `${API_BASE}${path}`, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /**
   * เรียก API แล้วคืน body เป็นข้อความดิบ — ผู้เรียกแปลงเป็น JSON เอง
   * แยกออกมาเพราะ rich menu ต้องใช้ทั้ง GET, DELETE และ POST แบบส่งไบต์รูป
   * ซึ่ง request() เดิม (POST + JSON อย่างเดียว) ทำไม่ได้
   */
  private async call(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: string | Uint8Array } = {},
  ): Promise<string> {
    const response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${this.accessToken}`,
        ...init.headers,
      },
      body: init.body,
    });

    const text = await response.text().catch(() => "");
    if (!response.ok) {
      const path = new URL(url).pathname;
      throw new Error(
        `LINE API ${path} ล้มเหลว (HTTP ${response.status}): ${text.slice(0, 300)}`,
      );
    }
    return text;
  }

  // ── เมนูลัดด้านล่างแชท (rich menu) ────────────────────────
  // ใช้เฉพาะตอนติดตั้งเมนู (dev/setup-rich-menu.ts) ไม่ได้ถูกเรียกตอนทำงานปกติ

  /** สร้างโครงเมนู คืน id ที่ต้องใช้อัปโหลดรูปและตั้งเป็นเมนูเริ่มต้น */
  async createRichMenu(definition: unknown): Promise<string> {
    const text = await this.call("POST", `${API_BASE}/richmenu`, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(definition),
    });
    const parsed = JSON.parse(text) as { richMenuId?: string };
    if (!parsed.richMenuId) {
      throw new Error(`LINE ไม่ได้คืน richMenuId กลับมา: ${text.slice(0, 200)}`);
    }
    return parsed.richMenuId;
  }

  /** รูปเมนูอยู่คนละโฮสต์กับ API ปกติ และส่งเป็นไบต์ตรง ๆ ไม่ใช่ JSON */
  async uploadRichMenuImage(
    richMenuId: string,
    image: Buffer,
    contentType = "image/png",
  ): Promise<void> {
    await this.call("POST", `${DATA_BASE}/richmenu/${richMenuId}/content`, {
      headers: { "content-type": contentType },
      body: new Uint8Array(image),
    });
  }

  /** ตั้งเป็นเมนูของผู้ใช้ทุกคน — คนที่ยังไม่ได้ผูกบัญชีก็เห็น */
  async setDefaultRichMenu(richMenuId: string): Promise<void> {
    await this.call("POST", `${API_BASE}/user/all/richmenu/${richMenuId}`);
  }

  async listRichMenus(): Promise<{ richMenuId: string; name: string }[]> {
    const text = await this.call("GET", `${API_BASE}/richmenu/list`);
    const parsed = JSON.parse(text) as {
      richmenus?: { richMenuId: string; name: string }[];
    };
    return parsed.richmenus ?? [];
  }

  async deleteRichMenu(richMenuId: string): Promise<void> {
    await this.call("DELETE", `${API_BASE}/richmenu/${richMenuId}`);
  }

  /**
   * ตอบกลับด้วย replyToken — ฟรี ไม่กินโควตาข้อความของ OA
   * แต่โทเคนอายุราว ๓๐ วินาที และใช้ได้ครั้งเดียว
   */
  async reply(
    replyToken: string,
    messages: LineOutgoingMessage[],
  ): Promise<void> {
    await this.request("/message/reply", { replyToken, messages });
  }

  /**
   * ชื่อที่ครูตั้งไว้ในโปรไฟล์ LINE ของตัวเอง
   *
   * เหตุการณ์ webhook ไม่ได้แนบชื่อมาด้วย มีแต่ userId ต้องถามเอา — ฟรี
   * ไม่กินโควตาข้อความ แต่เป็นอีกหนึ่ง round trip จึงถามเฉพาะตอนที่ยังไม่รู้จักคน
   *
   * **ชื่อนี้ไม่ใช่ชื่อจริง** ครูตั้งเป็นอะไรก็ได้ ("🌸ครูแอน🌸" / "Ann") ใช้ทักทาย
   * ได้ แต่ห้ามใช้แทนชื่อในทะเบียนบุคลากรเด็ดขาด ผลงานต้องผูกกับทะเบียนเท่านั้น
   */
  async profileName(userId: string): Promise<string | undefined> {
    const text = await this.call("GET", `${API_BASE}/profile/${userId}`);
    const parsed: unknown = JSON.parse(text);
    const name =
      parsed && typeof parsed === "object" && "displayName" in parsed
        ? (parsed as { displayName?: unknown }).displayName
        : undefined;
    return typeof name === "string" && name.trim() ? name.trim() : undefined;
  }

  /** ส่งแบบ push — ใช้ได้ตลอดเวลา แต่กินโควตาข้อความรายเดือน */
  async push(to: string, messages: LineOutgoingMessage[]): Promise<void> {
    await this.request("/message/push", { to, messages });
  }

  /**
   * แสดงจุดสามจุด "กำลังพิมพ์" ในแชทของครู — ฟรี ไม่กินโควตา
   * loadingSeconds ต้องอยู่ระหว่าง 5–60 และหารด้วย 5 ลงตัว
   */
  async showLoading(chatId: string, seconds = 30): Promise<void> {
    const clamped = Math.min(60, Math.max(5, Math.round(seconds / 5) * 5));
    await this.request("/chat/loading/start", {
      chatId,
      loadingSeconds: clamped,
    });
  }

  /**
   * ดาวน์โหลดไฟล์ที่ครูส่งมา
   *
   * ใช้ /content ไม่ใช่ /content/preview — preview ถูกย่อจนตัวหนังสือเล็ก ๆ
   * บนเกียรติบัตรอ่านไม่ออก
   */
  async fetchContent(
    messageId: string,
  ): Promise<{ data: Buffer; mimeType: string }> {
    const response = await fetch(`${DATA_BASE}/message/${messageId}/content`, {
      headers: { authorization: `Bearer ${this.accessToken}` },
    });

    if (!response.ok) {
      throw new Error(
        `ดาวน์โหลดไฟล์จาก LINE ไม่สำเร็จ (HTTP ${response.status})`,
      );
    }

    return {
      data: Buffer.from(await response.arrayBuffer()),
      mimeType: response.headers.get("content-type") ?? "image/jpeg",
    };
  }
}

let cached: LineClient | undefined;

export function createLineClient(): LineClient {
  const { channelAccessToken } = config.line;
  if (!channelAccessToken) {
    throw new Error(
      "ยังไม่ได้ตั้ง LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN ใน .env",
    );
  }
  return new LineClient(channelAccessToken);
}

/** คืน undefined เมื่อยังไม่ได้ตั้งค่า LINE — ผู้เรียกข้ามไปได้เลย */
export function getLineClient(): LineClient | undefined {
  if (!config.line.enabled) return undefined;
  cached ??= createLineClient();
  return cached;
}
