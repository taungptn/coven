import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { db } from "./client.js";
import { fiscalYear } from "./records.js";
import { halfRange } from "./reports.js";
import {
  taskFiles,
  portfolioEntries,
  portfolioFiles,
  type PortfolioEntryRow,
} from "./schema.js";

/**
 * พอร์ตงานของเจ้าของระบบ — ข้อเท็จจริงไว้เขียนรายงาน วPA และรายงานอื่นระหว่างปี
 *
 * **เป็นตาราง ไม่ใช่ความจำของเอเจ้นท์** — ความจำเอเจ้นท์เก็บวิธีทำงาน ต้องรออนุมัติ
 * และแนบได้จำกัด ถ้าใช้เก็บผลงานทั้งปี ถึงสิ้นปีจะหายไปครึ่งหนึ่ง ส่วนตารางค้นตามช่วงวันที่
 * และตัวชี้วัดได้ตรง ๆ ทุกตัวอ่านชุดเดียวกัน
 *
 * ข้อมูลส่วนตัวของเจ้าของระบบ — tool ที่แตะตารางนี้ให้เฉพาะเอเจ้นท์ที่คุยทาง Discord
 * (บังคับที่ allowedTools) น้องมุดสังกับหน้าครูไม่มีทางเข้าถึง
 */

// ── ตัวชี้วัด วPA ────────────────────────────────────────────────

export interface Indicator {
  code: string;
  name: string;
  /** ชื่อด้าน เช่น "1. ด้านการจัดการเรียนรู้" */
  group: string;
}

/**
 * อ่านจากไฟล์ context ของสกิลโฟ้ดโฟ้ด — **ไฟล์เดียวกับที่โมเดลอ่าน**
 *
 * ถ้าเขียนรายการไว้ในโค้ดอีกชุด วันที่ตัวชี้วัดเปลี่ยน (เกณฑ์ วPA ปรับเกือบทุกรอบ)
 * จะแก้ที่เดียวแล้วอีกที่ค้าง โมเดลเลือกรหัสใหม่แล้วโค้ดตีกลับ หรือกลับกัน
 */
const INDICATOR_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "../skills/fodfod-dispatcher/context/vpa-indicators.md",
);

let indicatorCache: Indicator[] | undefined;

export function parseIndicators(markdown: string): Indicator[] {
  const out: Indicator[] = [];
  let group = "";
  for (const line of markdown.split("\n")) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      group = heading[1].trim();
      continue;
    }
    const item = /^\s*-\s+\*\*(\d+\.\d+)\*\*\s+(.+?)(?:\s+—.*)?$/.exec(line);
    if (item?.[1] && item[2]) out.push({ code: item[1], name: item[2].trim(), group });
  }
  return out;
}

/** เนื้อไฟล์ตัวชี้วัดทั้งไฟล์ — Vault คัดลอกไปทั้งก้อน ให้ ChatGPT/Codex เห็นชุดเดียวกับโฟ้ดโฟ้ด */
export function vpaIndicatorsMarkdown(): Promise<string> {
  return readFile(INDICATOR_FILE, "utf8");
}

export async function vpaIndicators(): Promise<Indicator[]> {
  if (indicatorCache) return indicatorCache;
  indicatorCache = parseIndicators(await readFile(INDICATOR_FILE, "utf8"));
  return indicatorCache;
}

/** แยกรหัสที่มีจริงกับที่ไม่มี — ไม่เดาแก้ให้ ("1.9" อาจหมายถึง 1.8 หรือ 3.1 ก็ได้) */
export async function checkIndicators(
  codes: readonly string[],
): Promise<{ ok: string[]; unknown: string[] }> {
  const known = new Set((await vpaIndicators()).map((row) => row.code));
  const cleaned = [...new Set(codes.map((code) => code.trim()).filter(Boolean))];
  return {
    ok: cleaned.filter((code) => known.has(code)).sort(),
    unknown: cleaned.filter((code) => !known.has(code)),
  };
}

// ── วันที่ ─────────────────────────────────────────────────────────

/** วันนี้ตามเวลาเครื่อง (คอนเทนเนอร์ตั้ง Asia/Bangkok) — ไม่ใช้ toISOString ซึ่งเป็นเวลา UTC */
export function todayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00`);
  return !Number.isNaN(parsed.getTime()) && todayIso(parsed) === value;
}

// ── ครึ่งปีงบ ──────────────────────────────────────────────────────

/**
 * พอร์ตงานแบ่งตาม **ครึ่งปีงบประมาณ** — ๑ ต.ค.–๓๑ มี.ค. กับ ๑ เม.ย.–๓๐ ก.ย.
 *
 * เจ้าของระบบสั่งให้แบ่งแบบนี้ เพราะรอบประเมิน (เลื่อนเงินเดือน · รายงาน วPA ระหว่างทาง)
 * ตัดรอบทีละครึ่งปี — ดูพอร์ตทั้งปีรวดเดียวแล้วต้องมานั่งแยกเองทุกรอบ
 * ขอบเขตวันที่ใช้ halfRange ตัวเดียวกับรายงานของครู (ครึ่งแรกคร่อมปี ค.ศ. เขียนผิดง่ายที่สุด)
 */
export interface FiscalHalf {
  fiscalYear: number;
  half: "h1" | "h2";
}

export function halfOf(isoDate: string): FiscalHalf {
  const month = Number(isoDate.slice(5, 7));
  return { fiscalYear: fiscalYear(isoDate), half: month >= 10 || month <= 3 ? "h1" : "h2" };
}

export function halfLabel(half: "h1" | "h2"): string {
  return half === "h1" ? "ครึ่งปีแรก (1 ต.ค.–31 มี.ค.)" : "ครึ่งปีหลัง (1 เม.ย.–30 ก.ย.)";
}

/** ช่วงวันที่ของครึ่งปีที่วันนี้อยู่ ครึ่งก่อนหน้า และทั้งปีงบ — ให้โมเดลและคำสั่งใช้ชุดเดียวกัน */
export function periodsAround(today: string): {
  thisHalf: FiscalHalf & { from: string; to: string };
  lastHalf: FiscalHalf & { from: string; to: string };
  thisYear: { fiscalYear: number; from: string; to: string };
} {
  const current = halfOf(today);
  const previous: FiscalHalf =
    current.half === "h2"
      ? { fiscalYear: current.fiscalYear, half: "h1" }
      : { fiscalYear: current.fiscalYear - 1, half: "h2" };
  return {
    thisHalf: { ...current, ...halfRange(current.fiscalYear, current.half) },
    lastHalf: { ...previous, ...halfRange(previous.fiscalYear, previous.half) },
    thisYear: { fiscalYear: current.fiscalYear, ...halfRange(current.fiscalYear, "all") },
  };
}

// ── เขียน ─────────────────────────────────────────────────────────

export interface EntryFields {
  title: string;
  detail?: string;
  happenedOn?: string;
  indicators?: string[];
  tags?: string[];
}

export async function addEntry(
  fields: EntryFields & {
    sourceTaskId?: string | null;
    sourceRef?: string | null;
    sourceMessageId?: string | null;
  },
): Promise<PortfolioEntryRow> {
  const [row] = await db
    .insert(portfolioEntries)
    .values({
      title: fields.title.trim(),
      detail: fields.detail?.trim() ?? "",
      happenedOn: fields.happenedOn ?? todayIso(),
      indicators: fields.indicators ?? [],
      tags: fields.tags ?? [],
      sourceTaskId: fields.sourceTaskId ?? null,
      sourceRef: fields.sourceRef ?? null,
      sourceMessageId: fields.sourceMessageId ?? null,
    })
    .returning();
  if (!row) throw new Error("จดพอร์ตงานไม่สำเร็จ");
  return row;
}

/** แก้เฉพาะช่องที่ส่งมา — ช่องที่ไม่ส่งคงค่าเดิม (แก้ชื่ออย่างเดียวต้องไม่ล้างตัวชี้วัดทิ้ง) */
export async function updateEntry(
  id: string,
  fields: Partial<EntryFields>,
): Promise<PortfolioEntryRow | undefined> {
  const [row] = await db
    .update(portfolioEntries)
    .set({
      ...(fields.title !== undefined ? { title: fields.title.trim() } : {}),
      ...(fields.detail !== undefined ? { detail: fields.detail.trim() } : {}),
      ...(fields.happenedOn !== undefined ? { happenedOn: fields.happenedOn } : {}),
      ...(fields.indicators !== undefined ? { indicators: fields.indicators } : {}),
      ...(fields.tags !== undefined ? { tags: fields.tags } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(portfolioEntries.id, id), isNull(portfolioEntries.deletedAt)))
    .returning();
  return row;
}

/** ซ่อน ไม่ลบ — ของที่จดผิดวันนี้อาจเป็นของที่ต้องใช้ตอนสิ้นปี */
export async function softDeleteEntry(id: string): Promise<boolean> {
  const rows = await db
    .update(portfolioEntries)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(portfolioEntries.id, id), isNull(portfolioEntries.deletedAt)))
    .returning({ id: portfolioEntries.id });
  return rows.length > 0;
}

export async function restoreEntry(id: string): Promise<boolean> {
  const rows = await db
    .update(portfolioEntries)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(and(eq(portfolioEntries.id, id), isNotNull(portfolioEntries.deletedAt)))
    .returning({ id: portfolioEntries.id });
  return rows.length > 0;
}

/**
 * หารายการจากรหัสแปดตัวหน้าที่คนเห็นในแชท
 *
 * เจอมากกว่าหนึ่งให้คืน undefined ไม่เลือกตัวแรก — ลบผิดรายการคือของหายตอนสิ้นปี
 */
export async function findEntryByPrefix(
  prefix: string,
  options: { includeDeleted?: boolean } = {},
): Promise<PortfolioEntryRow | undefined> {
  const key = prefix.replace(/[[\]`]/g, "").trim().toLowerCase();
  if (!/^[0-9a-f-]{4,36}$/.test(key)) return undefined;
  const rows = await db
    .select()
    .from(portfolioEntries)
    .where(
      and(
        sql`${portfolioEntries.id}::text LIKE ${`${key}%`}`,
        ...(options.includeDeleted ? [] : [isNull(portfolioEntries.deletedAt)]),
      ),
    )
    .limit(2);
  return rows.length === 1 ? rows[0] : undefined;
}

/** ผูกไฟล์ของงานเข้ากับรายการ — ผูกซ้ำไม่เป็นไร (ส่งรูปเพิ่มให้รายการเดิม) */
export async function attachTaskFiles(
  entryId: string,
  taskFileIds: readonly string[],
): Promise<number> {
  if (taskFileIds.length === 0) return 0;
  const rows = await db
    .insert(portfolioFiles)
    .values(taskFileIds.map((taskFileId) => ({ entryId, taskFileId })))
    .onConflictDoNothing()
    .returning({ id: portfolioFiles.id });
  return rows.length;
}

// ── อ่าน ──────────────────────────────────────────────────────────

export interface PortfolioFile {
  id: string;
  filename: string;
  driveUrl: string | null;
  /** ชื่อบน Drive — ตั้งจากดัชนี มีความหมายกว่าชื่อตอนส่งมา (มักเป็น IMG_1234 หรือเลขรหัส) */
  driveName: string | null;
  /** ดัชนีว่าไฟล์นี้เกี่ยวกับอะไร — null ยังไม่สรุป · "" อ่านไม่ได้ */
  summary: string | null;
}

export type PortfolioEntry = PortfolioEntryRow & { files: PortfolioFile[] };

async function withFiles(rows: PortfolioEntryRow[]): Promise<PortfolioEntry[]> {
  if (rows.length === 0) return [];
  const files = await db
    .select({
      entryId: portfolioFiles.entryId,
      id: portfolioFiles.id,
      filename: taskFiles.filename,
      driveUrl: portfolioFiles.driveUrl,
      driveName: portfolioFiles.driveName,
      summary: portfolioFiles.summary,
    })
    .from(portfolioFiles)
    .innerJoin(taskFiles, eq(taskFiles.id, portfolioFiles.taskFileId))
    .where(inArray(portfolioFiles.entryId, rows.map((row) => row.id)))
    .orderBy(asc(portfolioFiles.createdAt));

  return rows.map((row) => ({
    ...row,
    files: files
      .filter((file) => file.entryId === row.id)
      .map(({ id, filename, driveUrl, driveName, summary }) => ({ id, filename, driveUrl, driveName, summary })),
  }));
}

export async function getEntry(id: string): Promise<PortfolioEntry | undefined> {
  const rows = await db.select().from(portfolioEntries).where(eq(portfolioEntries.id, id));
  return (await withFiles(rows))[0];
}

export interface SearchArgs {
  from?: string;
  to?: string;
  indicator?: string;
  tag?: string;
  text?: string;
  limit?: number;
  /** "old" = เก่าไปใหม่ (ใช้เขียนรายงาน) · "new" = ใหม่ไปเก่า (ดูล่าสุด) */
  order?: "old" | "new";
}

export async function searchEntries(args: SearchArgs = {}): Promise<PortfolioEntry[]> {
  const text = args.text?.trim();
  const rows = await db
    .select()
    .from(portfolioEntries)
    .where(
      and(
        isNull(portfolioEntries.deletedAt),
        ...(args.from ? [gte(portfolioEntries.happenedOn, args.from)] : []),
        ...(args.to ? [lte(portfolioEntries.happenedOn, args.to)] : []),
        ...(args.indicator
          ? [sql`${args.indicator} = ANY(${portfolioEntries.indicators})`]
          : []),
        ...(args.tag ? [sql`${args.tag} = ANY(${portfolioEntries.tags})`] : []),
        ...(text
          ? [
              or(
                ilike(portfolioEntries.title, `%${text}%`),
                ilike(portfolioEntries.detail, `%${text}%`),
                // ค้นในดัชนีของไฟล์ด้วย — "คำสั่งที่ 123" อาจอยู่ในเนื้อ PDF ไม่ได้อยู่ในที่พิมพ์
                sql`EXISTS (SELECT 1 FROM ${portfolioFiles}
                  WHERE ${portfolioFiles.entryId} = ${portfolioEntries.id}
                    AND ${portfolioFiles.summary} ILIKE ${`%${text}%`})`,
              ),
            ]
          : []),
      ),
    )
    .orderBy(
      ...(args.order === "new"
        ? [desc(portfolioEntries.happenedOn), desc(portfolioEntries.createdAt)]
        : [asc(portfolioEntries.happenedOn), asc(portfolioEntries.createdAt)]),
    )
    .limit(args.limit ?? 50);
  return withFiles(rows);
}

export function listRecent(n = 10): Promise<PortfolioEntry[]> {
  return searchEntries({ limit: n, order: "new" });
}

/**
 * จำนวนรายการต่อตัวชี้วัดในช่วงหนึ่ง — ตอบ "ข้อไหนยังว่าง" โดยไม่ต้องดึงทุกรายการมาให้โมเดลนับ
 * (โมเดลนับของยาว ๆ พลาดได้ ฐานข้อมูลนับไม่พลาด)
 */
export async function countByIndicator(
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const rows = await db.execute<{ code: string; n: number }>(sql`
    SELECT code, count(*)::int AS n
    FROM ${portfolioEntries}, unnest(${portfolioEntries.indicators}) AS code
    WHERE ${portfolioEntries.deletedAt} IS NULL
      AND ${portfolioEntries.happenedOn} BETWEEN ${from} AND ${to}
    GROUP BY code
  `);
  return new Map(rows.rows.map((row) => [row.code, Number(row.n)]));
}

/** ไฟล์ที่ยังไม่ขึ้น Drive — รอบหน้าที่จดจะหยิบไปอัปต่อ */
export async function pendingPortfolioUploads(limit = 10) {
  return db
    .select({
      id: portfolioFiles.id,
      happenedOn: portfolioEntries.happenedOn,
      title: portfolioEntries.title,
      label: portfolioFiles.label,
      filename: taskFiles.filename,
      mimeType: taskFiles.mimeType,
      storagePath: taskFiles.storagePath,
    })
    .from(portfolioFiles)
    .innerJoin(portfolioEntries, eq(portfolioEntries.id, portfolioFiles.entryId))
    .innerJoin(taskFiles, eq(taskFiles.id, portfolioFiles.taskFileId))
    .where(and(isNull(portfolioFiles.driveFileId), isNull(portfolioEntries.deletedAt)))
    .orderBy(asc(portfolioFiles.createdAt))
    .limit(limit);
}

/**
 * ไฟล์ที่ยังไม่มีดัชนี — เฉพาะชนิดที่โมเดลอ่านได้ (PDF กับรูป)
 * ชนิดอื่น (docx ฯลฯ) ไม่ถูกหยิบเลย จึงไม่วนลองซ้ำไปเรื่อย ๆ
 */
export async function pendingPortfolioSummaries(limit = 10) {
  return db
    .select({
      id: portfolioFiles.id,
      title: portfolioEntries.title,
      detail: portfolioEntries.detail,
      sourceTaskId: portfolioEntries.sourceTaskId,
      filename: taskFiles.filename,
      mimeType: taskFiles.mimeType,
      sizeBytes: taskFiles.sizeBytes,
      storagePath: taskFiles.storagePath,
      driveFileId: portfolioFiles.driveFileId,
    })
    .from(portfolioFiles)
    .innerJoin(portfolioEntries, eq(portfolioEntries.id, portfolioFiles.entryId))
    .innerJoin(taskFiles, eq(taskFiles.id, portfolioFiles.taskFileId))
    .where(
      and(
        isNull(portfolioFiles.summary),
        isNull(portfolioEntries.deletedAt),
        or(
          eq(taskFiles.mimeType, "application/pdf"),
          sql`${taskFiles.mimeType} LIKE 'image/%'`,
        ),
      ),
    )
    .orderBy(asc(portfolioFiles.createdAt))
    .limit(limit);
}

/**
 * label ไม่ส่ง = ไม่แตะ · อ่านไม่ออก (summary ว่าง) = ชื่อว่างด้วย ใช้ชื่อสำรอง ไม่ต้องตั้งซ้ำ
 */
export async function savePortfolioFileSummary(
  id: string,
  summary: string,
  label?: string | null,
): Promise<void> {
  const nextLabel = summary === "" ? "" : label;
  await db
    .update(portfolioFiles)
    .set({ summary, summarizedAt: new Date(), ...(nextLabel !== undefined ? { label: nextLabel } : {}) })
    .where(eq(portfolioFiles.id, id));
}

/**
 * ไฟล์ที่มีดัชนีแล้วแต่ยังไม่มีชื่อ — ของที่สรุปไว้ก่อนมีการตั้งชื่อ หรือโมเดลลืมบรรทัดชื่อ
 * ตั้งจากข้อความดัชนีได้เลย ไม่ต้องอ่านไฟล์ซ้ำ
 */
export async function pendingPortfolioLabels(limit = 20) {
  return db
    .select({
      id: portfolioFiles.id,
      summary: portfolioFiles.summary,
      title: portfolioEntries.title,
      sourceTaskId: portfolioEntries.sourceTaskId,
    })
    .from(portfolioFiles)
    .innerJoin(portfolioEntries, eq(portfolioEntries.id, portfolioFiles.entryId))
    .where(
      and(
        isNull(portfolioFiles.label),
        isNotNull(portfolioFiles.summary),
        sql`${portfolioFiles.summary} <> ''`,
        isNull(portfolioEntries.deletedAt),
      ),
    )
    .orderBy(asc(portfolioFiles.createdAt))
    .limit(limit);
}

export async function savePortfolioFileLabel(id: string, label: string): Promise<void> {
  await db.update(portfolioFiles).set({ label }).where(eq(portfolioFiles.id, id));
}

export async function markPortfolioFileUploaded(
  id: string,
  driveFileId: string,
  driveUrl: string,
  driveName?: string,
): Promise<void> {
  await db
    .update(portfolioFiles)
    .set({ driveFileId, driveUrl, ...(driveName !== undefined ? { driveName } : {}) })
    .where(eq(portfolioFiles.id, id));
}

/**
 * ไฟล์ที่ขึ้น Drive แล้วและรู้ชื่อที่ควรเป็นแล้ว (มีหรือไม่มีชื่อจากดัชนีก็ตัดสินแล้ว)
 *
 * ต้องเทียบทุกรอบเพราะการอัปกับการอ่านดัชนีรันคู่กัน — ไฟล์มักขึ้น Drive ก่อนได้ชื่อ
 * แล้วค่อยเปลี่ยนชื่อตาม (id เดิม ลิงก์ไม่เปลี่ยน) · แก้วันที่ของรายการก็ทำให้ชื่อเปลี่ยนด้วย
 */
export async function portfolioFilesToName() {
  return db
    .select({
      id: portfolioFiles.id,
      driveFileId: portfolioFiles.driveFileId,
      driveName: portfolioFiles.driveName,
      label: portfolioFiles.label,
      happenedOn: portfolioEntries.happenedOn,
      title: portfolioEntries.title,
      filename: taskFiles.filename,
      mimeType: taskFiles.mimeType,
    })
    .from(portfolioFiles)
    .innerJoin(portfolioEntries, eq(portfolioEntries.id, portfolioFiles.entryId))
    .innerJoin(taskFiles, eq(taskFiles.id, portfolioFiles.taskFileId))
    .where(
      and(
        isNotNull(portfolioFiles.driveFileId),
        isNotNull(portfolioFiles.label),
        isNull(portfolioEntries.deletedAt),
      ),
    )
    .orderBy(asc(portfolioFiles.createdAt));
}

/** ชื่อบน Drive ที่ใช้อยู่ → id ไฟล์บน Drive — กันตั้งชื่อซ้ำกับไฟล์อื่น */
export async function portfolioDriveNames(): Promise<Map<string, string>> {
  const rows = await db
    .select({ name: portfolioFiles.driveName, driveFileId: portfolioFiles.driveFileId })
    .from(portfolioFiles)
    .where(and(isNotNull(portfolioFiles.driveName), isNotNull(portfolioFiles.driveFileId)));
  return new Map(rows.map((row) => [row.name ?? "", row.driveFileId ?? ""]));
}

/** ทุกแถวที่ชี้ไฟล์เดียวกันบน Drive ได้ชื่อเดียวกัน */
export async function setPortfolioDriveName(driveFileId: string, driveName: string): Promise<void> {
  await db
    .update(portfolioFiles)
    .set({ driveName })
    .where(eq(portfolioFiles.driveFileId, driveFileId));
}

/**
 * แถวใหม่ที่ผูกไฟล์ซึ่งลบสำเนาบน VPS ไปแล้ว — ใช้ไฟล์บน Drive ตัวเดิมร่วมกัน
 *
 * เกิดได้เมื่อ log_work จดรายการที่สองในงานเดียวกันหลังจากไฟล์ขึ้น Drive และถูกลบจากเครื่องแล้ว
 * (มันผูกไฟล์ทุกไฟล์ของงาน) ถ้าไม่รับช่วงจากแถวเดิม แถวใหม่จะพยายามอัปไฟล์ที่ไม่มีบนเครื่อง
 * ล้มทุกรอบไปตลอด
 */
export async function adoptSharedCopies(): Promise<number> {
  const result = await db.execute(sql`
    UPDATE portfolio_files AS f SET
      drive_file_id = s.drive_file_id,
      drive_url = s.drive_url,
      drive_name = s.drive_name,
      summary = COALESCE(f.summary, s.summary),
      summarized_at = COALESCE(f.summarized_at, s.summarized_at),
      label = COALESCE(f.label, s.label),
      local_removed_at = s.local_removed_at
    FROM portfolio_files AS s
    WHERE s.task_file_id = f.task_file_id
      AND s.id <> f.id
      AND f.drive_file_id IS NULL
      AND s.drive_file_id IS NOT NULL
      AND s.local_removed_at IS NOT NULL
  `);
  return result.rowCount ?? 0;
}

/**
 * สำเนาบน VPS ที่ลบได้แล้ว — ทุกแถวที่ใช้ไฟล์นี้ขึ้น Drive แล้ว และอ่านทำดัชนีแล้ว
 * (ชนิดที่ทำดัชนีไม่ได้ เช่น docx ไม่ต้องรอ)
 *
 * ต้องรอดัชนีเพราะตัวอ่านอ่านจากดิสก์ — ลบก่อนก็ต้องดาวน์โหลดกลับมาเสียเวลาเปล่า
 * รายการที่ถูกซ่อนก่อนขึ้น Drive ไม่ถูกอัป สำเนาบนเครื่องจึงอยู่ต่อจนกว่าจะคืนรายการ
 */
export async function localCopiesToDiscard(): Promise<Array<{ taskFileId: string; storagePath: string }>> {
  const rows = await db.execute<{ task_file_id: string; storage_path: string }>(sql`
    SELECT tf.id AS task_file_id, tf.storage_path
    FROM portfolio_files pf
    JOIN task_files tf ON tf.id = pf.task_file_id
    GROUP BY tf.id, tf.storage_path, tf.mime_type
    HAVING bool_or(pf.local_removed_at IS NULL)
      AND bool_and(pf.drive_file_id IS NOT NULL)
      AND bool_and(
        pf.summary IS NOT NULL
        OR NOT (tf.mime_type = 'application/pdf' OR tf.mime_type LIKE 'image/%')
      )
  `);
  return rows.rows.map((row) => ({ taskFileId: row.task_file_id, storagePath: row.storage_path }));
}

export async function markLocalCopyRemoved(taskFileId: string): Promise<void> {
  await db
    .update(portfolioFiles)
    .set({ localRemovedAt: new Date() })
    .where(eq(portfolioFiles.taskFileId, taskFileId));
}

/**
 * ไฟล์ในพอร์ตจากรหัส — รับทั้งรหัสไฟล์และรหัสรายการ (ได้ทุกไฟล์ของรายการนั้น)
 *
 * โมเดลเห็นทั้งสองรหัสในผลค้นและหยิบสลับกันได้ง่าย รับทั้งคู่ดีกว่าตอบว่าหาไม่เจอ
 */
export async function findPortfolioFiles(codes: readonly string[], limit = 8) {
  const keys = codes
    .map((code) => code.replace(/[[\]`]/g, "").trim().toLowerCase())
    .filter((key) => /^[0-9a-f-]{4,36}$/.test(key));
  if (keys.length === 0) return [];
  return db
    .select({
      id: portfolioFiles.id,
      filename: taskFiles.filename,
      mimeType: taskFiles.mimeType,
      sizeBytes: taskFiles.sizeBytes,
      storagePath: taskFiles.storagePath,
      driveFileId: portfolioFiles.driveFileId,
      driveName: portfolioFiles.driveName,
      summary: portfolioFiles.summary,
      title: portfolioEntries.title,
    })
    .from(portfolioFiles)
    .innerJoin(portfolioEntries, eq(portfolioEntries.id, portfolioFiles.entryId))
    .innerJoin(taskFiles, eq(taskFiles.id, portfolioFiles.taskFileId))
    .where(
      and(
        isNull(portfolioEntries.deletedAt),
        or(
          ...keys.flatMap((key) => [
            sql`${portfolioFiles.id}::text LIKE ${`${key}%`}`,
            sql`${portfolioFiles.entryId}::text LIKE ${`${key}%`}`,
          ]),
        ),
      ),
    )
    .orderBy(asc(portfolioFiles.createdAt))
    .limit(limit);
}

// ── แสดงผล ────────────────────────────────────────────────────────

/** บรรทัดสรุปหนึ่งรายการ — ใช้ทั้งในคำตอบ tool และ `/พอร์ต` ให้หน้าตาเดียวกัน */
export function entryLine(entry: PortfolioEntry): string {
  const parts = [`\`${entry.id.slice(0, 8)}\``, entry.happenedOn, entry.title];
  if (entry.indicators.length > 0) parts.push(entry.indicators.join(" "));
  if (entry.tags.length > 0) parts.push(entry.tags.map((tag) => `#${tag}`).join(" "));
  if (entry.files.length > 0) {
    const waiting = entry.files.filter((file) => !file.driveUrl).length;
    parts.push(`📷 ${entry.files.length}${waiting > 0 ? ` (⚠ ยังไม่ขึ้น Drive ${waiting})` : ""}`);
  }
  return parts.join(" · ");
}

/** สำหรับให้โมเดลอ่าน — มีรายละเอียดและลิงก์รูป ตัดรายละเอียดยาวไว้ไม่ให้กินพรอมป์ */
export function renderEntries(entries: readonly PortfolioEntry[]): string {
  return entries
    .map((entry) => {
      const lines = [`- ${entryLine(entry)}`];
      if (entry.detail) {
        const detail = entry.detail.length > 400 ? `${entry.detail.slice(0, 399)}…` : entry.detail;
        lines.push(`  ${detail.replace(/\n/g, " ")}`);
      }
      for (const file of entry.files) {
        // ดัชนีจากเนื้อในไฟล์จริง — ใช้เลือกหลักฐานตอนเขียนรายงาน ไม่ต้องเปิดไฟล์ทีละไฟล์
        // รหัสไฟล์ไว้ส่งให้ ask_portfolio_files เมื่อดัชนีตอบไม่ได้ (คะแนนรายคน ข้อความในคำสั่ง)
        const about = file.summary ? ` — ${file.summary.replace(/\n/g, " ")}` : "";
        const name = file.driveName ?? file.filename;
        lines.push(
          `  📎 ไฟล์ \`${file.id.slice(0, 8)}\` ${name}${about}${file.driveUrl ? ` ${file.driveUrl}` : ""}`,
        );
      }
      return lines.join("\n");
    })
    .join("\n");
}
