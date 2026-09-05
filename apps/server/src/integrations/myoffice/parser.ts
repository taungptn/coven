// ค้างไว้: ตัวแยกข้อมูล "หน้ารายละเอียด" และการโหลด PDF ยังไม่ได้ทำ
// สำรวจเส้นทางและออกแบบไว้ครบแล้วที่ docs/backlog/myoffice-อ่านไฟล์แนบ.md

/**
 * แฟ้มที่ระบบเฝ้าดู — ดูสองหน้าต่อหนึ่งแฟ้ม
 *
 * `inbox` = "เข้าใหม่" คือหน้าที่หนังสือมาถึงจริง ๆ ก่อนใคร ใช้เป็นสัญญาณหลัก
 * `archive` = "แฟ้มรับ" หนังสือจะเข้าหน้านี้ต่อเมื่อผู้ใช้กดลงทะเบียนรับแล้ว
 *             ใช้เป็นตัวสำรองกันพลาด เผื่อผู้ใช้กดรับตอนระบบเราไม่ได้รัน
 *
 * ⚠️ ห้ามส่งฟอร์ม "ลงทะเบียนรับ" ในหน้า inbox เด็ดขาด
 * นั่นเป็นการรับหนังสือแทนผู้ใช้ ซึ่งเปลี่ยนสถานะทางราชการจริง — เราแค่อ่านเท่านั้น
 */
export const MYOFFICE_SOURCES = {
  tkk2: {
    label: "หนังสือราชการ",
    inboxPath: "?name=tkk2&op=tkk2_read&category={category}",
    archivePath: "?name=tkk2&file=indexperson&op=tkk2_read&cat={category}",
    archiveStyle: "official",
    idField: "TKK2_ID",
    /** เข้าใหม่: เลขหนังสือ | เรื่อง | จาก | การปฏิบัติ */
    inboxColumns: { title: 1, sender: 2, regNumber: 0, sentAt: -1 },
  },
  tkk3: {
    label: "หนังสือเวียน",
    inboxPath: "?name=tkk3&op=tkk3_read&category={category}",
    archivePath: "?name=tkk3&file=tabainperson",
    archiveStyle: "circular",
    idField: "TKK3_ID",
    /** เข้าใหม่: เรื่อง | วันที่ส่ง | เจ้าของเรื่อง | ลงทะเบียนรับ */
    inboxColumns: { title: 0, sender: 2, regNumber: -1, sentAt: 1 },
  },
  tkk9: {
    label: "เอกสารส่วนตัว",
    inboxPath: "?name=tkk9&op=tkk9_read&category={category}",
    archivePath: "?name=tkk9&file=tabainperson",
    // MyOffice ใช้เทมเพลตเดียวกับหนังสือเวียนทั้งสองหน้า
    archiveStyle: "circular",
    idField: "TKK9_ID",
    inboxColumns: { title: 0, sender: 2, regNumber: -1, sentAt: 1 },
  },
  tkk1: {
    label: "บันทึกข้อความ",
    inboxPath: "?name=tkk1&op=tkk1_read&category={category}",
    // แฟ้มของ tkk1 คือบันทึกที่ "เราส่งออก" ไม่ใช่ที่ส่งเข้ามา จึงไม่ใช้เป็นตัวสำรอง
    archivePath: null,
    archiveStyle: null,
    idField: "TKK1_ID",
    /** เข้าใหม่: ทะเบียน | เรื่อง | เจ้าของเรื่อง | ผู้ผ่านแฟ้ม | สถานะ | การปฏิบัติ */
    inboxColumns: { title: 1, sender: 2, regNumber: 0, sentAt: -1 },
  },
} as const;

export type MyOfficeSource = keyof typeof MYOFFICE_SOURCES;

export interface ParsedDocument {
  source: MyOfficeSource;
  /** id จากลิงก์ popup — คงที่ ต่างจากเลขลำดับในตารางที่เลื่อนได้ */
  externalId: string;
  title: string;
  sender: string | null;
  regNumber: string | null;
  receiptNo: string | null;
  sentAtText: string | null;
  detailUrl: string;
}

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function toText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/g, (m) => ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCharCode(Number(code)),
    )
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cellsOf(row: string): string[] {
  return [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
    toText(m[1] ?? ""),
  );
}

function rowsOf(html: string): string[] {
  const body = html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  return [...body.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1] ?? "");
}

/**
 * แถวข้อมูลคือแถวที่มีลิงก์ popup อ่านเอกสาร
 *
 * ยึดลิงก์เป็นหลักแทนการนับคอลัมน์ เพราะทนต่อการเปลี่ยนหน้าตาตารางมากกว่า
 * และ id ในลิงก์เป็นตัวระบุที่คงที่จริง
 */
function findDocLink(
  row: string,
  ...candidates: MyOfficeSource[]
): { id: string; href: string; source: MyOfficeSource } | undefined {
  const clean = row.replace(/&amp;/g, "&");

  // ลองหลายชื่อโมดูล เพราะบางแฟ้ม (tkk9) ใช้เทมเพลตร่วมกับ tkk3
  // จึงไม่แน่ว่าลิงก์ในหน้าจะเป็น readtkk9 หรือ readtkk3
  for (const candidate of candidates) {
    const pattern = new RegExp(
      `popup\\.php\\?name=${candidate}&file=read${candidate}&id=(\\d+)`,
      "i",
    );
    const match = pattern.exec(clean);
    if (match?.[1]) {
      return {
        id: match[1],
        href: `popup.php?name=${candidate}&file=read${candidate}&id=${match[1]}`,
        source: candidate,
      };
    }
  }
  return undefined;
}

function toUrl(baseUrl: string, href: string): string {
  return new URL(href, `${baseUrl}/`).toString();
}

/** แฟ้มรับหนังสือราชการ — คอลัมน์: ปี | เลขรับ | เลขทะเบียน | เรื่อง | จาก | อ่าน */
export function parseOfficialDocuments(
  html: string,
  baseUrl: string,
): ParsedDocument[] {
  const docs: ParsedDocument[] = [];

  for (const row of rowsOf(html)) {
    const link = findDocLink(row, "tkk2");
    if (!link) continue;

    const cells = cellsOf(row);
    const title = cells[3];
    if (!title) continue;

    docs.push({
      source: "tkk2",
      externalId: link.id,
      title,
      sender: cells[4] || null,
      regNumber: cells[2] || null,
      receiptNo: cells[1] || null,
      sentAtText: cells[0] || null, // ปี พ.ศ.
      detailUrl: toUrl(baseUrl, link.href),
    });
  }

  return docs;
}

/** แฟ้มรับหนังสือเวียน — คอลัมน์: ที่ | เรื่อง | ผู้ส่ง | วันที่ส่ง | นำส่ง | ดู */
export function parseCirculars(
  html: string,
  baseUrl: string,
  source: MyOfficeSource = "tkk3",
): ParsedDocument[] {
  const docs: ParsedDocument[] = [];

  for (const row of rowsOf(html)) {
    const link = source === "tkk3"
      ? findDocLink(row, "tkk3")
      : findDocLink(row, source, "tkk3");
    if (!link) continue;

    const cells = cellsOf(row);
    const title = cells[1];
    if (!title) continue;

    docs.push({
      source,
      externalId: link.id,
      title,
      sender: cells[2] || null,
      regNumber: null,
      receiptNo: null,
      sentAtText: cells[3] || null,
      detailUrl: toUrl(baseUrl, link.href),
    });
  }

  return docs;
}

export function parseArchive(
  source: MyOfficeSource,
  html: string,
  baseUrl: string,
): ParsedDocument[] {
  const style = MYOFFICE_SOURCES[source].archiveStyle;
  if (!style) return [];
  const docs =
    style === "official"
      ? parseOfficialDocuments(html, baseUrl)
      : parseCirculars(html, baseUrl, source);
  // parseCirculars ตั้ง source เป็น tkk3 เสมอ — แก้ให้ตรงกับแฟ้มที่ดึงมาจริง
  return docs.map((doc) => ({ ...doc, source }));
}


/**
 * หน้า "เข้าใหม่" — หนังสือที่ส่งถึงเราแล้วแต่ยังไม่ได้กดลงทะเบียนรับ
 *
 * ตัวระบุอยู่ใน hidden input ของฟอร์มลงทะเบียนรับ (เช่น TKK3_ID)
 * เป็น id ชุดเดียวกับที่แฟ้มรับใช้ จึงกันแจ้งซ้ำข้ามสองหน้าได้เอง
 *
 * ⚠️ อ่านค่าจากฟอร์มเท่านั้น ห้ามส่งฟอร์มนั้นกลับไป
 */
export function parseInbox(
  source: MyOfficeSource,
  html: string,
  baseUrl: string,
): ParsedDocument[] {
  const meta = MYOFFICE_SOURCES[source];
  const docs: ParsedDocument[] = [];
  const idPattern = new RegExp(
    `name=["']${meta.idField}["'][^>]*value=["'](\\d+)["']`,
    "i",
  );

  for (const row of rowsOf(html)) {
    const idMatch = idPattern.exec(row);
    if (!idMatch?.[1]) continue;

    const cells = cellsOf(row);
    const pick = (index: number): string | null =>
      index >= 0 ? (cells[index] || null) : null;

    const title = pick(meta.inboxColumns.title);
    if (!title) continue;

    docs.push({
      source,
      externalId: idMatch[1],
      title,
      sender: pick(meta.inboxColumns.sender),
      regNumber: pick(meta.inboxColumns.regNumber),
      receiptNo: null,
      sentAtText: pick(meta.inboxColumns.sentAt),
      detailUrl: toUrl(
        baseUrl,
        `popup.php?name=${source}&file=read${source}&id=${idMatch[1]}`,
      ),
    });
  }

  return docs;
}

/** หา category (รหัสบุคคล) จากลิงก์ในหน้าแรก แทนการฝังเลขไว้ในโค้ด */
export function findCategory(homeHtml: string): string | undefined {
  const match = /op=tkk3_read&(?:amp;)?category=(\d+)/i.exec(homeHtml);
  return match?.[1];
}


/**
 * อ่านป้ายนับ "เอกสารรอดำเนินการ" จากหน้าแรก
 *
 * แต่ละประเภทมีลิงก์ของตัวเองใน <div id="pending-documents-section">
 * ลิงก์ว่าง = ไม่มีของค้าง ลิงก์ที่มีข้อความ = มีของค้างพร้อมจำนวน
 *
 * ใช้สองอย่าง: ข้ามการดึงหน้าที่ไม่มีของ และเทียบกับจำนวนที่แยกได้จริง
 * เพื่อจับกรณีตัวแยกข้อมูลพัง (ป้ายบอกว่ามี แต่เราแยกได้ 0)
 */
export function parsePendingBadges(homeHtml: string): Record<string, number> {
  const counts: Record<string, number> = {};

  const sectionMatch = /<div id="pending-documents-section">([\s\S]*?)<\/div>/i.exec(
    homeHtml,
  );
  const section = sectionMatch?.[1];
  if (!section) return counts;

  for (const anchor of section.matchAll(
    /<a[^>]*href="\?name=(\w+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const module = anchor[1];
    const inner = anchor[2] ?? "";
    if (!module) continue;

    const text = toText(inner);
    if (!text) {
      counts[module] = 0;
      continue;
    }
    const numberMatch = /(\d+)\s*เรื่อง/.exec(text);
    counts[module] = numberMatch?.[1] ? Number(numberMatch[1]) : 0;
  }

  return counts;
}
