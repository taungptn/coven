import { posix } from "node:path";

import { listAgents } from "../agents/registry.js";
import { loadSkill } from "../agents/skills.js";
import { config } from "../config.js";
import { listNotes } from "../db/memory.js";
import {
  halfOf,
  periodsAround,
  searchEntries,
  todayIso,
  vpaIndicators,
  vpaIndicatorsMarkdown,
  type PortfolioEntry,
} from "../db/portfolio.js";
import { listProjectNotes, listProjects } from "../db/projects.js";
import { halfRange } from "../db/reports.js";
import { listRecentDocuments } from "../db/repo.js";
import { schoolContextText } from "../db/school.js";
import { getSetting, setSetting } from "../db/settings.js";
import { staffProfiles } from "../db/staff.js";
import { getDiscordClient } from "../discord/bot.js";
import { getDriveClient } from "../integrations/drive/client.js";
import {
  planWrites,
  renderIndicators,
  renderMyOfficeInbox,
  renderPortfolioHalf,
  renderProjects,
  renderReadme,
  renderSchool,
  renderStaff,
  renderTeamMemory,
  schoolBasicsFrom,
  VAULT_FOLDER_NAME,
  type VaultFile,
  type VaultManifest,
} from "./render.js";

/**
 * เขียน Vault ลง Google Drive — เฉพาะไฟล์ที่เนื้อเปลี่ยน
 *
 * โฟลเดอร์อยู่ระดับบนสุดของ Shared Drive ข้างคลังภาพครู
 * ⚠ **ห้ามเรียก shareWithLinkViewer กับโฟลเดอร์นี้** — คลังภาพเปิดได้เพราะแชร์ลิงก์
 * โฟลเดอร์นี้ไม่แชร์ เห็นได้เฉพาะสมาชิก Shared Drive (เจ้าของระบบ + บัญชีบริการ)
 *
 * ไม่เรียกโมเดลเลย — ประกอบข้อความจากฐานข้อมูลด้วยโค้ด
 */

const ROOT_SETTING = "drive.vault_root_id";
const MANIFEST_SETTING = "vault.manifest";

/** หนังสือ MyOffice ย้อนหลังกี่วัน — พอให้รู้ว่าช่วงนี้มีอะไรเข้ามา โดยไม่ยาวจนไฟล์ไม่มีใครอ่าน */
const INBOX_DAYS = 90;

let rootId: string | undefined;

async function ensureVaultRoot(): Promise<string | undefined> {
  if (rootId) return rootId;
  const saved = await getSetting(ROOT_SETTING).catch(() => undefined);
  if (saved) {
    rootId = saved;
    /*
     * ตั้งชื่อให้ตรงครั้งเดียวต่อการบูต — ชื่อโฟลเดอร์เปลี่ยนได้ (Second Brain → Vault ๕ ต.ค. ๖๙)
     * เปลี่ยนชื่อด้วย id เดิม ลิงก์ที่แจกไปแล้วกับโฟลเดอร์ที่ซิงก์ลงคอมจึงใช้ต่อได้
     * ล้มก็ไม่เป็นไร ชื่อเก่ายังใช้งานได้ทุกอย่าง
     */
    await getDriveClient()
      ?.renameFile(saved, VAULT_FOLDER_NAME)
      .catch((error: unknown) => console.error("[vault] ตั้งชื่อโฟลเดอร์ไม่สำเร็จ:", error));
    return rootId;
  }

  const client = getDriveClient();
  const driveId = config.googleDrive.folderId;
  if (!client || !driveId) return undefined;

  rootId = await client.ensureFolder(driveId, VAULT_FOLDER_NAME);
  await setSetting(ROOT_SETTING, rootId).catch(() => undefined);
  return rootId;
}

export function vaultFolderUrl(id: string): string {
  return `https://drive.google.com/drive/folders/${id}`;
}

/** พอร์ตแยกตามครึ่งปีงบ — ครึ่งปีปัจจุบันมีไฟล์เสมอแม้ยังว่าง ให้ AI รู้ว่าตอนนี้อยู่รอบไหน */
async function portfolioFiles(today: string): Promise<VaultFile[]> {
  const [entries, indicators] = await Promise.all([
    searchEntries({ limit: 100_000, order: "old" }),
    vpaIndicators(),
  ]);

  const groups = new Map<string, { fiscalYear: number; half: "h1" | "h2"; entries: PortfolioEntry[] }>();
  const keyOf = (fiscalYear: number, half: "h1" | "h2") => `${fiscalYear}-${half}`;
  const current = periodsAround(today).thisHalf;
  groups.set(keyOf(current.fiscalYear, current.half), { ...current, entries: [] });

  for (const entry of entries) {
    const period = halfOf(entry.happenedOn);
    const key = keyOf(period.fiscalYear, period.half);
    const group = groups.get(key) ?? { ...period, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }

  return [...groups.values()]
    .sort((a, b) => a.fiscalYear - b.fiscalYear || a.half.localeCompare(b.half))
    .map((group) =>
      renderPortfolioHalf({
        fiscalYear: group.fiscalYear,
        half: group.half,
        ...halfRange(group.fiscalYear, group.half),
        entries: group.entries,
        indicators,
      }),
    );
}

/** ประกอบทุกไฟล์จากฐานข้อมูล — ไม่แตะ Drive (เทสต์เรียกตรงได้) */
export async function buildVaultFiles(): Promise<VaultFile[]> {
  const today = todayIso();
  const guildId = getDiscordClient()?.guilds.cache.first()?.id;

  const [skill, structure, staff, indicatorsMd, portfolio, projects, docs] = await Promise.all([
    loadSkill("thai-official-document"),
    schoolContextText(),
    staffProfiles(),
    vpaIndicatorsMarkdown(),
    portfolioFiles(today),
    listProjects(),
    listRecentDocuments(INBOX_DAYS),
  ]);

  const projectsWithNotes = await Promise.all(
    projects.map(async (project) => ({
      title: project.title,
      status: project.status,
      createdAt: project.createdAt,
      ...(guildId ? { link: `https://discord.com/channels/${guildId}/${project.sourceRef}` } : {}),
      notes: project.noteCount > 0 ? await listProjectNotes(project.sourceRef) : [],
    })),
  );

  // ความจำที่อนุมัติแล้วเท่านั้น — ของที่ยังรออนุมัติยังไม่ใช่สิ่งที่เจ้าของระบบยืนยัน
  const memory = await Promise.all(
    listAgents()
      .filter((agent) => agent.memory)
      .map(async (agent) => ({ name: agent.name, notes: await listNotes(agent.id, "approved") })),
  );

  return [
    renderReadme(portfolio.map((file) => file.path)),
    renderSchool(schoolBasicsFrom(skill.files[0]?.text ?? ""), structure),
    renderStaff(staff),
    renderIndicators(indicatorsMd),
    ...portfolio,
    renderProjects(projectsWithNotes),
    renderMyOfficeInbox(docs, INBOX_DAYS),
    renderTeamMemory(memory),
  ];
}

export interface VaultSyncResult {
  written: string[];
  unchanged: number;
  folderUrl?: string;
  /** Drive ยังไม่ได้ตั้งค่า — ไม่ใช่ความผิดพลาด แค่ไม่มีที่ให้เขียน */
  skipped?: boolean;
}

async function runVaultSync(): Promise<VaultSyncResult> {
  const client = getDriveClient();
  const root = await ensureVaultRoot();
  if (!client || !root) return { written: [], unchanged: 0, skipped: true };

  const manifest = JSON.parse(
    (await getSetting(MANIFEST_SETTING).catch(() => undefined)) ?? "{}",
  ) as VaultManifest;

  const plan = planWrites(await buildVaultFiles(), manifest);
  const written: string[] = [];

  try {
    for (const file of plan.write) {
      const data = Buffer.from(file.content, "utf8");
      const updated = file.fileId
        ? await client.updateFileContent(file.fileId, "text/markdown", data)
        : false;

      let fileId = file.fileId;
      if (!updated) {
        // ไม่เคยเขียน หรือมีคนลบไฟล์บน Drive ไปแล้ว — สร้างใหม่ในโฟลเดอร์ย่อยที่ตรง path
        const dir = posix.dirname(file.path);
        const folderId = dir === "." ? root : await client.ensureFolder(root, dir);
        fileId = (
          await client.uploadFile({
            folderId,
            filename: posix.basename(file.path),
            mimeType: "text/markdown",
            data,
          })
        ).fileId;
      }

      manifest[file.path] = { fileId: fileId!, sha1: file.sha1 };
      written.push(file.path);
    }
  } finally {
    // จำไว้แม้ล้มกลางทาง — ไฟล์ที่เขียนสำเร็จแล้วจะไม่ถูกเขียนซ้ำ หรือสร้างซ้ำเป็นไฟล์ชื่อเดียวกัน
    await setSetting(MANIFEST_SETTING, JSON.stringify(manifest));
  }

  return { written, unchanged: plan.unchanged, folderUrl: vaultFolderUrl(root) };
}

let running: Promise<VaultSyncResult> | undefined;

/** เขียนหนึ่งรอบ — กันรันซ้อน (ตารางกับคำสั่ง /สมอง ชนกันได้) */
export function syncVault(): Promise<VaultSyncResult> {
  running ??= runVaultSync().finally(() => {
    running = undefined;
  });
  return running;
}

let pending: NodeJS.Timeout | undefined;

/**
 * ขอให้เขียนเร็ว ๆ นี้ — รวบการขอหลายครั้งในหนึ่งนาทีเป็นรอบเดียว
 *
 * จดพอร์ตแล้วอยากให้ ChatGPT/Codex เห็นภายในนาทีเดียว ไม่ต้องรอตารางครึ่งชั่วโมง
 * แต่จดติดกันห้ารายการไม่ควรเขียน Drive ห้ารอบ
 */
export function requestVaultSync(delayMs = 60_000): void {
  if (pending) return;
  pending = setTimeout(() => {
    pending = undefined;
    void syncVault().catch((error: unknown) =>
      console.error("[vault] เขียน Vault ไม่สำเร็จ:", error),
    );
  }, delayMs);
  pending.unref?.();
}
