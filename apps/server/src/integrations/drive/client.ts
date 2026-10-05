import { createSign } from "node:crypto";

import { config } from "../../config.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";

/**
 * scope drive.file ให้สิทธิ์เฉพาะไฟล์ที่แอปนี้สร้างเอง
 * แคบที่สุดเท่าที่ทำงานได้ — อัปเข้าโฟลเดอร์ที่คนแชร์ให้ได้อยู่แล้ว
 * และถ้าคีย์รั่ว คนได้คีย์ไปก็อ่านไฟล์อื่นใน Drive ของโรงเรียนไม่ได้
 */
const SCOPE = "https://www.googleapis.com/auth/drive.file";

function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export interface UploadedFile {
  fileId: string;
  webViewLink: string;
}

/**
 * ตัวเชื่อม Google Drive ด้วย service account
 *
 * ไม่ลง googleapis เพราะใช้แค่ ๓ คำสั่ง (ขอ token, ค้นโฟลเดอร์, อัปไฟล์)
 * ส่วน JWT ของ service account เป็น RS256 ซึ่ง node:crypto เซ็นได้ตรง ๆ
 * — ตามแนวเดียวกับ integrations/myoffice/client.ts ที่ใช้ fetch ล้วน
 */
export class GoogleDriveClient {
  private token?: { value: string; expiresAt: number };
  /** จำ id ของโฟลเดอร์ที่เคยหา/สร้างแล้ว ลดจำนวนคำขอต่อการอัปหนึ่งไฟล์ */
  private readonly folderCache = new Map<string, string>();

  constructor(
    private readonly clientEmail: string,
    private readonly privateKey: string,
    private readonly sharedDriveId?: string,
    /**
     * อีเมลของคนที่ให้ service account สวมสิทธิ์แทน (domain-wide delegation)
     *
     * จำเป็นเมื่อไม่ได้ใช้ Shared Drive — service account ไม่มีโควตาพื้นที่
     * และเป็นเจ้าของไฟล์ไม่ได้ อัปเข้าโฟลเดอร์ธรรมดาตรง ๆ จะได้ storageQuotaExceeded
     * การสวมสิทธิ์ทำให้ไฟล์ไปเป็นของคนคนนั้น นับพื้นที่จากโควตาของเขา
     */
    private readonly impersonateEmail?: string,
  ) {}

  /** ขอ access token ด้วย JWT bearer flow แล้วแคชไว้จนใกล้หมดอายุ */
  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) {
      return this.token.value;
    }

    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = base64url(
      JSON.stringify({
        iss: this.clientEmail,
        scope: SCOPE,
        aud: TOKEN_URL,
        iat: now,
        exp: now + 3600,
        // sub = สวมสิทธิ์เป็นคนนี้ ต้องเปิด domain-wide delegation ในหน้าแอดมินก่อน
        ...(this.impersonateEmail ? { sub: this.impersonateEmail } : {}),
      }),
    );

    const signature = base64url(
      createSign("RSA-SHA256")
        .update(`${header}.${claims}`)
        .sign(this.privateKey),
    );

    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${header}.${claims}.${signature}`,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `ขอ token จาก Google ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 300)}`,
      );
    }

    const data = (await response.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.token = {
      value: data.access_token,
      // เผื่อไว้ ๕ นาที กันหมดอายุกลางคำขอ
      expiresAt: Date.now() + (data.expires_in - 300) * 1000,
    };
    return this.token.value;
  }

  private driveParams(): string {
    // includeItemsFromAllDrives ต้องส่งเสมอ ไม่ใช่เฉพาะตอนรู้ id ของ Shared Drive
    //
    // ถ้าไม่ส่ง การค้นหาจะมองไม่เห็นไฟล์ใน Shared Drive เลย ensureFolder จึงหา
    // โฟลเดอร์เดิมไม่เจอแล้วสร้างใหม่ทุกครั้งที่เรียก — ปีเดียวได้โฟลเดอร์ซ้ำเป็นร้อยอัน
    // ส่วนกับ My Drive การส่งไปด้วยไม่มีผลเสีย
    const params = new URLSearchParams({
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
    });
    // จำกัดขอบเขตการค้นให้แคบลงเมื่อรู้ว่าอยู่ไดรฟ์ไหน — เร็วขึ้นและไม่ไปเจอของไดรฟ์อื่น
    if (this.sharedDriveId) {
      params.set("driveId", this.sharedDriveId);
      params.set("corpora", "drive");
    }
    return params.toString();
  }

  /** หาโฟลเดอร์ในโฟลเดอร์แม่ ไม่เจอก็สร้างให้ */
  async ensureFolder(parentId: string, name: string): Promise<string> {
    const cacheKey = `${parentId}/${name}`;
    const cached = this.folderCache.get(cacheKey);
    if (cached) return cached;

    const token = await this.accessToken();
    // ชื่อโฟลเดอร์เป็นชื่อครูซึ่งอาจมีเครื่องหมายคำพูดปน ต้อง escape ก่อนใส่ใน query
    const safeName = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const query = [
      "mimeType='application/vnd.google-apps.folder'",
      `name='${safeName}'`,
      `'${parentId}' in parents`,
      "trashed=false",
    ].join(" and ");

    const search = await fetch(
      `${FILES_URL}?${this.driveParams()}&q=${encodeURIComponent(query)}&fields=files(id)`,
      { headers: { authorization: `Bearer ${token}` } },
    );

    if (search.ok) {
      const data = (await search.json()) as { files?: Array<{ id: string }> };
      const found = data.files?.[0]?.id;
      if (found) {
        this.folderCache.set(cacheKey, found);
        return found;
      }
    }

    const created = await fetch(`${FILES_URL}?supportsAllDrives=true&fields=id`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
      }),
    });

    if (!created.ok) {
      const detail = await created.text().catch(() => "");
      throw new Error(
        `สร้างโฟลเดอร์ "${name}" บน Drive ไม่สำเร็จ (HTTP ${created.status}): ${detail.slice(0, 300)}`,
      );
    }

    const { id } = (await created.json()) as { id: string };
    this.folderCache.set(cacheKey, id);
    return id;
  }

  /**
   * อัปไฟล์เข้าโฟลเดอร์ที่ระบุ
   *
   * ใช้ uploadType=multipart ไม่ใช่ media เพราะ media ตั้ง parents ตอนสร้างไม่ได้
   * ไฟล์จะไปตกในไดรฟ์ของ service account เองซึ่งไม่มีใครเห็น
   */
  async uploadFile(args: {
    folderId: string;
    filename: string;
    mimeType: string;
    data: Buffer;
  }): Promise<UploadedFile> {
    const token = await this.accessToken();
    const boundary = `aioffice-${Date.now().toString(16)}`;

    const metadata = JSON.stringify({
      name: args.filename,
      parents: [args.folderId],
    });

    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
        "utf8",
      ),
      Buffer.from(
        `--${boundary}\r\ncontent-type: ${args.mimeType}\r\n\r\n`,
        "utf8",
      ),
      args.data,
      Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
    ]);

    const response = await fetch(
      `${UPLOAD_URL}?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": `multipart/related; boundary=${boundary}`,
        },
        body: new Uint8Array(body),
      },
    );

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `อัปไฟล์ขึ้น Drive ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 300)}`,
      );
    }

    const data = (await response.json()) as {
      id: string;
      webViewLink?: string;
    };
    return {
      fileId: data.id,
      webViewLink:
        data.webViewLink ?? `https://drive.google.com/file/d/${data.id}/view`,
    };
  }

  /**
   * เขียนเนื้อไฟล์ใหม่ทับไฟล์เดิม — id เดิม ลิงก์เดิม
   *
   * ใช้กับ Vault ที่ระบบเขียนไฟล์ชุดเดิมซ้ำทุกครั้งที่ข้อมูลเปลี่ยน ถ้าอัปเป็นไฟล์ใหม่
   * Drive จะมีไฟล์ชื่อซ้ำกันเต็มโฟลเดอร์ (Drive ยอมให้ชื่อซ้ำ) และ Drive for desktop บนคอม
   * จะเห็นเป็น "README (1).md" "README (2).md" แทนที่จะเป็นไฟล์เดิมที่ถูกแก้
   *
   * คืน false เมื่อไฟล์ไม่อยู่แล้ว (มีคนลบบน Drive) — ผู้เรียกสร้างใหม่ได้เอง
   */
  async updateFileContent(fileId: string, mimeType: string, data: Buffer): Promise<boolean> {
    const token = await this.accessToken();
    const response = await fetch(
      `${UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=id`,
      {
        method: "PATCH",
        headers: { authorization: `Bearer ${token}`, "content-type": mimeType },
        body: new Uint8Array(data),
      },
    );
    if (response.status === 404) return false;
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `เขียนทับไฟล์บน Drive ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 300)}`,
      );
    }
    return true;
  }

  /** เปลี่ยนชื่อไฟล์/โฟลเดอร์ — id เดิม ลิงก์เดิม ของข้างในไม่ขยับ */
  async renameFile(fileId: string, name: string): Promise<void> {
    const token = await this.accessToken();
    const response = await fetch(
      `${FILES_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id`,
      {
        method: "PATCH",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ name }),
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `เปลี่ยนชื่อบน Drive ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 300)}`,
      );
    }
  }

  /**
   * เปิดให้ "ใครมีลิงก์ก็เปิดดูได้" — ใช้กับโฟลเดอร์รากของคลังภาพเท่านั้น
   *
   * Shared Drive ทั้งไดรฟ์แชร์ด้วยลิงก์ไม่ได้ เปิดได้เฉพาะสมาชิกไดรฟ์
   * แต่ **โฟลเดอร์ข้างในแชร์ได้** จึงต้องมีโฟลเดอร์จริงไว้เป็นชั้นสูงสุด
   * แล้วแชร์ตัวนั้น ลูกทุกชั้นได้สิทธิ์ตามเอง รวมถึงปีงบที่เกิดทีหลัง
   *
   * ตั้งซ้ำได้ไม่เป็นไร — ถ้ามีสิทธิ์แบบนี้อยู่แล้ว Google ตอบว่าซ้ำ ซึ่งถือว่าสำเร็จ
   */
  async shareWithLinkViewer(fileId: string): Promise<void> {
    const token = await this.accessToken();
    const response = await fetch(
      `${FILES_URL}/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true&fields=id`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ role: "reader", type: "anyone" }),
      },
    );

    if (response.ok) return;

    const detail = await response.text().catch(() => "");
    // มีอยู่แล้ว = สำเร็จ ไม่ใช่ความผิดพลาด
    if (detail.includes("duplicate") || detail.includes("alreadyExists")) return;
    throw new Error(
      `ตั้งสิทธิ์ "ใครมีลิงก์ก็ดูได้" ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 300)}`,
    );
  }

  /** ทุกอย่างในโฟลเดอร์หนึ่ง ทั้งไฟล์และโฟลเดอร์ — ใช้ตอนเดินสำรวจทั้งคลัง */
  async listChildren(
    parentId: string,
  ): Promise<{ id: string; name: string; mimeType: string }[]> {
    const token = await this.accessToken();
    const items: { id: string; name: string; mimeType: string }[] = [];
    let pageToken: string | undefined;

    /** ต้องวนหน้า — โฟลเดอร์ครูคนหนึ่งเกิน ๑๐๐ ไฟล์ได้สบายเมื่อสะสมหลายปี */
    do {
      const params = new URLSearchParams({
        q: `'${parentId}' in parents and trashed=false`,
        fields: "nextPageToken,files(id,name,mimeType)",
        pageSize: "200",
      });
      if (pageToken) params.set("pageToken", pageToken);

      const response = await fetch(
        `${FILES_URL}?${this.driveParams()}&${params.toString()}`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      if (!response.ok) break;

      const data = (await response.json()) as {
        files?: { id: string; name: string; mimeType: string }[];
        nextPageToken?: string;
      };
      items.push(...(data.files ?? []));
      pageToken = data.nextPageToken;
    } while (pageToken);

    return items;
  }

  /** โฟลเดอร์ลูกทั้งหมดของโฟลเดอร์หนึ่ง — ใช้ตอนย้ายของเก่าเข้าโครงใหม่ */
  async listChildFolders(parentId: string): Promise<{ id: string; name: string }[]> {
    const token = await this.accessToken();
    const query = [
      "mimeType='application/vnd.google-apps.folder'",
      `'${parentId}' in parents`,
      "trashed=false",
    ].join(" and ");
    const response = await fetch(
      `${FILES_URL}?${this.driveParams()}&q=${encodeURIComponent(query)}&fields=files(id,name)`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    if (!response.ok) return [];
    const data = (await response.json()) as { files?: { id: string; name: string }[] };
    return data.files ?? [];
  }

  /**
   * ย้ายไฟล์ไปอยู่อีกโฟลเดอร์ — ไม่ได้อัปใหม่ ตัวไฟล์กับ id เดิมทั้งหมด
   *
   * Drive ผูกไฟล์กับโฟลเดอร์ด้วย parents ซึ่งเป็น **รายการ** ไม่ใช่ค่าเดียว
   * ถ้าเติม parent ใหม่โดยไม่ถอดของเดิม ไฟล์จะโผล่สองที่พร้อมกัน จึงต้องอ่าน
   * parents ปัจจุบันมาถอดออกให้หมดในคำขอเดียวกัน
   *
   * คืน false เมื่อไฟล์ไม่อยู่แล้ว — ลบไปเองจาก Drive เกิดขึ้นได้ และไม่ควร
   * ทำให้การแก้หมวดของรายการล้มตามไปด้วย
   */
  async moveFile(
    fileId: string,
    toFolderId: string,
  ): Promise<{ moved: boolean; from: string[] }> {
    const token = await this.accessToken();
    const base = `${FILES_URL}/${encodeURIComponent(fileId)}`;

    const current = await fetch(
      `${base}?supportsAllDrives=true&fields=parents`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    if (current.status === 404) return { moved: false, from: [] };
    if (!current.ok) {
      const detail = await current.text().catch(() => "");
      throw new Error(`อ่านโฟลเดอร์เดิมของไฟล์ไม่ได้ (HTTP ${current.status}): ${detail.slice(0, 200)}`);
    }

    const { parents } = (await current.json()) as { parents?: string[] };
    const from = (parents ?? []).filter((id) => id !== toFolderId);
    if (from.length === 0 && (parents ?? []).includes(toFolderId)) {
      return { moved: true, from: [] };
    }

    const params = new URLSearchParams({
      supportsAllDrives: "true",
      addParents: toFolderId,
      fields: "id",
    });
    if (from.length > 0) params.set("removeParents", from.join(","));

    const response = await fetch(`${base}?${params.toString()}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: "{}",
    });

    if (response.status === 404) return { moved: false, from: [] };
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`ย้ายไฟล์บน Drive ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 200)}`);
    }
    // คืนโฟลเดอร์เดิมไปด้วย — ผู้เรียกต้องรู้ว่าต้องไปเก็บกวาดที่ไหน
    return { moved: true, from };
  }

  /**
   * ลบโฟลเดอร์ทิ้งถ้าไม่มีอะไรอยู่ข้างในแล้ว
   *
   * ย้ายไฟล์ออกจนหมดแล้วโฟลเดอร์เปล่ายังอยู่ — ตอนผสานสองงานเข้าด้วยกัน คนที่
   * เปิด Drive จะเห็นชื่องานเดิมค้างอยู่ทั้งที่ในฐานข้อมูลผสานไปแล้ว แล้วเข้าใจ
   * ว่าผสานไม่สำเร็จ
   *
   * คืน true เมื่อลบจริง — ไม่ว่างก็ไม่ถือว่าผิดพลาด
   */
  async trashIfEmpty(folderId: string): Promise<boolean> {
    const children = await this.listChildren(folderId);
    if (children.length > 0) return false;
    await this.trashFile(folderId);
    return true;
  }

  /**
   * ย้ายไฟล์ลงถังขยะของ Drive
   *
   * ไม่ใช้ files.delete (ลบถาวร) เพราะ service account เป็น Content Manager
   * ของ Shared Drive ซึ่ง `canDelete` เป็น false — สิทธิ์ลบถาวรมีเฉพาะ Manager
   * และ Google รายงานการห้ามลบเป็น **404 File not found** ไม่ใช่ 403
   * เคยเขียนโค้ดนับ 404 ว่าสำเร็จ ผลคือระบบบอกว่าลบแล้วทั้งที่ไฟล์ยังอยู่ครบ
   *
   * ลงถังขยะเหมาะกว่าอยู่แล้ว — ไฟล์หายจากโฟลเดอร์ทันที Google เก็บกวาดเองใน ๓๐ วัน
   * และถ้าเจ้าของระบบกดลบผิดรายการ ยังกู้คืนจากถังขยะได้
   */
  /**
   * โหลดไฟล์กลับลงมาเป็นไบต์
   *
   * จำเป็นเพราะสำเนาบนดิสก์ถูกลบทิ้งทันทีหลังอัปขึ้น Drive สำเร็จ
   * (ดู discardLocalCopy) รูปทุกใบจึงอยู่บน Drive ที่เดียว การทำรายงานที่มีรูป
   * ต้องดึงกลับมาทุกครั้ง — คืน undefined เมื่อไฟล์หาย ไม่โยนทิ้ง เพราะรายงาน
   * ที่ขาดรูปไปใบหนึ่งยังใช้ได้ ส่วนรายงานที่สร้างไม่สำเร็จทั้งฉบับใช้ไม่ได้เลย
   */
  async downloadFile(fileId: string): Promise<Buffer | undefined> {
    const token = await this.accessToken();
    const url = `${FILES_URL}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.status === 404 || response.status === 403) return undefined;
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `โหลดไฟล์จาก Drive ไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 200)}`,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }

  async trashFile(fileId: string): Promise<void> {
    const token = await this.accessToken();
    const url = `${FILES_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id`;
    const response = await fetch(url, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ trashed: true }),
    });

    if (response.ok) return;

    // 404 กำกวม — เป็นได้ทั้ง "ไฟล์หายไปแล้ว" (ลบซ้ำ ถือว่าสำเร็จ) และ "ไม่มีสิทธิ์"
    // ต้องถามซ้ำด้วย GET ถึงจะแยกออก ห้ามเดาข้างที่สบายใจกว่า
    if (response.status === 404) {
      const probe = await fetch(url, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (probe.status === 404) return; // หายไปแล้วจริง
      throw new Error(
        `ย้ายไฟล์ลงถังขยะไม่สำเร็จ — ไฟล์ยังอยู่แต่บัญชีนี้ไม่มีสิทธิ์ ` +
          `(ต้องให้สิทธิ์ Content Manager ขึ้นไปใน Shared Drive)`,
      );
    }

    const detail = await response.text().catch(() => "");
    throw new Error(
      `ย้ายไฟล์บน Drive ลงถังขยะไม่สำเร็จ (HTTP ${response.status}): ${detail.slice(0, 300)}`,
    );
  }
}

export function createDriveClient(): GoogleDriveClient {
  const { serviceAccountEmail, privateKey, sharedDriveId, impersonateEmail } =
    config.googleDrive;
  if (!serviceAccountEmail || !privateKey) {
    throw new Error(
      "ยังไม่ได้ตั้ง GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY / GOOGLE_DRIVE_FOLDER_ID ใน .env",
    );
  }
  return new GoogleDriveClient(
    serviceAccountEmail,
    privateKey,
    sharedDriveId,
    impersonateEmail,
  );
}

let cached: GoogleDriveClient | undefined;

/** คืน undefined เมื่อยังไม่ได้ตั้งค่า Drive — ผู้เรียกข้ามไปได้เลย */
export function getDriveClient(): GoogleDriveClient | undefined {
  if (!config.googleDrive.enabled) return undefined;
  cached ??= createDriveClient();
  return cached;
}
