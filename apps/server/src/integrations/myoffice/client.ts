import { config } from "../../config.js";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ai-office-scout/0.1";

/** เก็บ cookie เท่าที่จำเป็นสำหรับ PHP session */
class CookieJar {
  private jar = new Map<string, string>();

  absorb(response: Response): void {
    for (const raw of response.headers.getSetCookie()) {
      const pair = raw.split(";")[0];
      const eq = pair?.indexOf("=") ?? -1;
      if (!pair || eq <= 0) continue;
      this.jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }

  header(): string {
    return [...this.jar].map(([key, value]) => `${key}=${value}`).join("; ");
  }

  clear(): void {
    this.jar.clear();
  }
}

/**
 * ล็อกอินไม่ผ่าน — แยกชนิดออกมาเพราะเป็นความผิดพลาดชนิดเดียวที่ **ห้ามลองซ้ำ**
 *
 * บัญชีเคยถูกบล็อกมาแล้วจากการล็อกอินผิดซ้ำ ๆ (Docker Compose กลืน `$` ในรหัสผ่าน
 * แล้วตารางตรวจก็ล็อกอินผิดทุกชั่วโมงโดยไม่มีใครรู้) เน็ตล่มหรือหน้าเว็บเปลี่ยนลองรอบหน้าได้
 * แต่รหัสผิดลองกี่รอบก็ผิด และทุกรอบคือก้าวเข้าใกล้การถูกบล็อกอีกครั้ง
 */
export class MyOfficeLoginError extends Error {}

/**
 * ต่อเว็บไม่ติด / เว็บล่ม — ไม่เกี่ยวกับบัญชีเลย เพราะคำขอไปไม่ถึงหรือเว็บตอบไม่ได้
 *
 * แยกจาก MyOfficeLoginError ให้ขาด: เว็บล่มแล้วส่งหน้า error กลับมา ถ้าปล่อยให้ไหลไปถึง
 * ขั้นตรวจว่าล็อกอินสำเร็จไหม จะถูกนับเป็น "รหัสผิด" แล้วดึงเบรกผิดชนิด
 * (เจอจริงเมื่อ ๒๙ ก.ย. ๖๙ 16:30 — ต่อไม่ติด ๑๐ วินาที แล้วสิบนาทีต่อมาก็กลับมาเอง)
 */
export class MyOfficeNetworkError extends Error {}

/** รหัสความผิดพลาดของเครือข่ายที่ undici แนบมาใน cause — ไว้บอกคนอ่านว่าล้มแบบไหน */
function networkCode(error: unknown): string {
  const cause = (error as { cause?: { code?: unknown } } | undefined)?.cause;
  return typeof cause?.code === "string" ? cause.code : "ไม่ทราบสาเหตุ";
}

/**
 * ตัวเชื่อมต่อระบบ MyOffice ของโรงเรียน
 *
 * จุดที่ต้องระวังเป็นพิเศษ: ต้องตามรีไดเรกต์เอง (redirect: "manual")
 * เพราะ PHP ออก session id ใหม่ตอนล็อกอินสำเร็จโดยแนบมากับ response 302
 * ถ้าปล่อยให้ fetch ตามให้ จะอ่าน Set-Cookie ได้แค่จากหน้าปลายทาง
 * session ใหม่หลุดหาย แล้วล็อกอินไม่ติดโดยไม่มี error ใด ๆ
 */
export class MyOfficeClient {
  private jar = new CookieJar();
  private loggedIn = false;

  constructor(
    private readonly baseUrl: string,
    private readonly username: string,
    private readonly password: string,
  ) {}

  private async request(
    url: string,
    init: { method?: string; body?: URLSearchParams } = {},
    maxHops = 5,
  ): Promise<string> {
    let current = url;

    for (let hop = 0; hop <= maxHops; hop += 1) {
      let response: Response;
      try {
        response = await fetch(current, {
          method: init.method ?? "GET",
          body: hop === 0 ? init.body : undefined,
          redirect: "manual",
          headers: {
            cookie: this.jar.header(),
            "user-agent": UA,
            referer: `${this.baseUrl}/`,
            ...(hop === 0 && init.body
              ? { "content-type": "application/x-www-form-urlencoded" }
              : {}),
          },
        });
      } catch (error) {
        // fetch ปฏิเสธเฉพาะตอนเครือข่ายล้ม (HTTP error ไม่ทำให้ปฏิเสธ) — ทุกกรณีที่นี่คือต่อไม่ติด
        throw new MyOfficeNetworkError(`ต่อเว็บ MyOffice ไม่ติด (${networkCode(error)})`, {
          cause: error,
        });
      }

      // เว็บล่มหรือยุ่ง — ห้ามอ่านหน้า error นี้ต่อ ไม่งั้นขั้นล็อกอินจะเข้าใจว่ารหัสผิด
      if (response.status >= 500) {
        throw new MyOfficeNetworkError(`เว็บ MyOffice ขัดข้อง (HTTP ${response.status})`);
      }

      this.jar.absorb(response);

      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        current = new URL(location, current).toString();
        continue;
      }

      return response.text();
    }

    throw new Error(`ตามรีไดเรกต์เกิน ${maxHops} ครั้งที่ ${url}`);
  }

  private static isLoggedIn(html: string): boolean {
    return html.includes("ออกจากระบบ");
  }

  async login(): Promise<void> {
    this.jar.clear();
    await this.request(`${this.baseUrl}/`); // รับ session ตั้งต้น

    await this.request(`${this.baseUrl}/?name=user&file=login`, {
      method: "POST",
      body: new URLSearchParams({
        username: this.username,
        password: this.password,
        submit: "เข้าระบบ",
      }),
    });

    const home = await this.request(`${this.baseUrl}/`);
    if (!MyOfficeClient.isLoggedIn(home)) {
      throw new MyOfficeLoginError(
        "ล็อกอิน MyOffice ไม่สำเร็จ — ตรวจ MYOFFICE_USER / MYOFFICE_PASSWORD ใน .env",
      );
    }
    this.loggedIn = true;
  }

  /** ดึงหน้าเว็บ ถ้า session หมดอายุจะล็อกอินใหม่ให้อัตโนมัติหนึ่งครั้ง */
  async fetchPage(path: string): Promise<string> {
    if (!this.loggedIn) await this.login();

    const url = new URL(path, `${this.baseUrl}/`).toString();
    let html = await this.request(url);

    if (!MyOfficeClient.isLoggedIn(html)) {
      // session หมดอายุ (ระบบให้เวลาราว 3 ชั่วโมง) — ล็อกอินใหม่แล้วลองอีกครั้ง
      this.loggedIn = false;
      await this.login();
      html = await this.request(url);
    }

    return html;
  }
}

let shared: MyOfficeClient | undefined;

/**
 * ใช้ตัวเชื่อมต่อตัวเดียวตลอดอายุ process — session ของ MyOffice อยู่ได้ราวสามชั่วโมง
 *
 * เดิมสร้างใหม่ทุกรอบตรวจ = ล็อกอินใหม่ทุกรอบ ตรวจทุกครึ่งชั่วโมงก็ล็อกอินวันละ ๑๘ ครั้ง
 * ใช้ตัวเดิมแล้วล็อกอินแค่ตอน session หมด (วันละราวสามครั้ง) — ยิ่งล็อกอินน้อย
 * ยิ่งห่างจากการถูกมองว่าผิดปกติ (บัญชีนี้เคยถูกบล็อกมาแล้ว)
 */
export function createMyOfficeClient(): MyOfficeClient {
  const { baseUrl, username, password } = config.myoffice;
  if (!username || !password) {
    throw new Error("ยังไม่ได้ตั้ง MYOFFICE_USER / MYOFFICE_PASSWORD ใน .env");
  }
  shared ??= new MyOfficeClient(baseUrl, username, password);
  return shared;
}
