import { createHash } from "node:crypto";

import type { Indicator, PortfolioEntry } from "../db/portfolio.js";
import { halfLabel } from "../db/portfolio.js";
import type { AgentNoteRow, MonitoredDocumentRow, ProjectNoteRow } from "../db/schema.js";
import { describeStaff, type StaffProfile } from "../db/staff.js";
import { fiscalYearFolderName } from "../integrations/drive/folders.js";
import { PORTFOLIO_ROOT_NAME } from "../integrations/drive/portfolio.js";

/**
 * Vault — ไฟล์ markdown ที่ ChatGPT / Codex บนคอมที่ทำงานอ่านแล้วรู้เรื่องเดียวกับเอเจ้นท์
 *
 * ไฟล์นี้ประกอบเนื้อหาอย่างเดียว ไม่แตะฐานข้อมูลหรือ Drive — เทสต์ได้ฟรี (dev/test-vault.ts)
 *
 * **ทางเดียว:** ฐานข้อมูลคือตัวจริง ไฟล์พวกนี้เป็นสำเนาให้อ่าน แก้ใน Drive แล้วถูกเขียนทับ
 * ถ้าให้ระบบอ่านกลับ วันหนึ่งจะมีความจริงสองชุดที่ขัดกัน (เหตุผลเดียวกับที่ไม่ให้เอเจ้นท์จำข้อเท็จจริงเอง)
 *
 * **ห้ามมีผลงาน/เกียรติบัตร/รางวัลของครู** — เจ้าของระบบบอกชัดว่าไม่เกี่ยวกับ Vault
 * และ ChatGPT บัญชีงานส่งข้อมูลไปอยู่ใต้นโยบายขององค์กร ไม่ควรมีข้อมูลผลงานของคนอื่นปน
 *
 * ไม่ใส่เวลาที่เขียนลงในเนื้อไฟล์ — ไม่งั้นทุกไฟล์ "เปลี่ยน" ทุกครึ่งชั่วโมง แล้ว Drive for desktop
 * ดาวน์โหลดใหม่ทั้งชุดเปล่า ๆ เนื้อเปลี่ยนเมื่อข้อมูลเปลี่ยนจริงเท่านั้น (ดู planWrites)
 */

export const VAULT_FOLDER_NAME = "Vault";

export interface VaultFile {
  /** path ภายในโฟลเดอร์ เช่น "portfolio/2570-H1.md" — ชื่ออังกฤษ พิมพ์ใน Codex/เชลล์ได้ไม่สะดุด */
  path: string;
  content: string;
}

const NOTICE =
  "> ระบบ Coven เขียนไฟล์นี้เองจากฐานข้อมูล — แก้ที่นี่แล้วจะถูกเขียนทับ · " +
  "จะจดหรือแก้อะไร ให้สั่งโฟ้ดโฟ้ดในห้อง #office บน Discord";

/**
 * หัวไฟล์แบบ YAML (properties) — ChatGPT/Codex อ่านเป็นข้อความธรรมดาได้ และถ้าวันหนึ่งเปิดโฟลเดอร์นี้
 * ใน Obsidian จะได้คุณสมบัติให้กรอง/ค้นได้ทันที โดยไม่ต้องแก้อะไร
 */
type Props = Record<string, string | number>;

function frontmatter(props: Props): string {
  const lines = Object.entries(props).map(([key, value]) =>
    typeof value === "number" ? `${key}: ${value}` : `${key}: "${value.replace(/"/g, '\\"')}"`,
  );
  return `---\n${lines.join("\n")}\n---\n\n`;
}

function page(title: string, body: string, props: Props): string {
  return `${frontmatter({ source: "coven", ...props })}# ${title}\n\n${NOTICE}\n\n${body.trim()}\n`;
}

/** เลื่อนหัวข้อลงหนึ่งชั้น — ข้อความที่ประกอบไว้ให้เอเจ้นท์ขึ้นต้นด้วย # ซ้ำกับหัวไฟล์ */
function demoteHeadings(markdown: string): string {
  return markdown.replace(/^(#{1,5}) /gm, "#$1 ");
}

export function portfolioFileName(fiscalYear: number, half: "h1" | "h2"): string {
  return `portfolio/${fiscalYear}-${half === "h1" ? "H1" : "H2"}.md`;
}

// ── README ────────────────────────────────────────────────────────

export function renderReadme(portfolioFiles: readonly string[]): VaultFile {
  const portfolio =
    portfolioFiles.length > 0
      ? portfolioFiles.map((path) => `  - [${path}](${path})`).join("\n")
      : "  - (ยังไม่มีรายการในพอร์ต)";

  return {
    path: "README.md",
    content: page(
      "Vault — อ่านไฟล์นี้ก่อน",
      [
        "โฟลเดอร์นี้คือความรู้ของเจ้าของ (ครูคนหนึ่ง) ที่ระบบผู้ช่วย Coven เก็บไว้",
        "ใช้เป็นบริบทตอนช่วยเขียนหนังสือ รายงาน หรือคิดงาน — **อ่านอย่างเดียว**",
        "",
        "## มีอะไรบ้าง",
        "",
        "- [school.md](school.md) — ข้อมูลโรงเรียน ผู้บริหาร ลำดับผู้รักษาการ หัวหน้าฝ่าย หัวหน้ากลุ่มสาระ",
        "- [staff.md](staff.md) — ทะเบียนบุคลากร: ชื่อเต็ม ตำแหน่ง วิทยฐานะ กลุ่มสาระ หน้าที่",
        "- [vpa-indicators.md](vpa-indicators.md) — ตัวชี้วัด วPA ๓ ด้าน ๑๕ ข้อ",
        "- `portfolio/` — พอร์ตงานของเจ้าของ แยกไฟล์ตามครึ่งปีงบประมาณ (รายการ ตัวชี้วัด ดัชนีของไฟล์):",
        portfolio,
        `- \`${PORTFOLIO_ROOT_NAME}/\` — ไฟล์หลักฐานตัวจริงของพอร์ต (PDF/รูป) แยกโฟลเดอร์ตามปีงบ/ครึ่งปี ` +
          "ชื่อไฟล์ตรงกับที่อยู่หลัง 📎 ในไฟล์พอร์ต",
        "- [projects.md](projects.md) — โปรเจกต์ที่กำลังทำ และสิ่งที่ตกลงกันไว้",
        "- [myoffice-inbox.md](myoffice-inbox.md) — หนังสือราชการที่เข้ามาล่าสุด",
        "- [team-memory.md](team-memory.md) — วิธีทำงานและความชอบของเจ้าของ ที่ทีมเอเจ้นท์จำไว้",
        "",
        "## กติกาเวลาใช้",
        "",
        "- **ชื่อและตำแหน่งคนในเอกสาร ให้คัดจาก `staff.md` / `school.md` เท่านั้น** อย่าเดาหรือสะกดเอง",
        "- ครึ่งปีงบประมาณ: ครึ่งแรก ๑ ต.ค.–๓๑ มี.ค. · ครึ่งหลัง ๑ เม.ย.–๓๐ ก.ย. " +
          "(ปีงบ ๒๕๗๐ เริ่ม ๑ ต.ค. ๒๕๖๙)",
        "- หาหลักฐานจากดัชนีในไฟล์พอร์ตก่อน ดัชนีไม่มีคำตอบ (คะแนนรายคน ข้อความในคำสั่ง) " +
          `ค่อยเปิดไฟล์จริงใน \`${PORTFOLIO_ROOT_NAME}/\` ตามชื่อหลัง 📎`,
        "- ลิงก์ [เปิด] ในพอร์ตชี้ไปที่ Google Drive — เปิดได้ด้วยบัญชีเดียวกับที่เห็นโฟลเดอร์นี้",
        "- ลิงก์หนังสือ MyOffice ต้องล็อกอิน MyOffice ก่อน",
        "- ไฟล์อัปเดตเองเมื่อข้อมูลเปลี่ยน (ตรวจทุกครึ่งชั่วโมง และทันทีหลังจดพอร์ต)",
        "",
        "## อยากเพิ่มหรือแก้ข้อมูล",
        "",
        "แก้ไฟล์ในโฟลเดอร์นี้ไม่มีผล — ให้เจ้าของสั่งโฟ้ดโฟ้ดในห้อง #office บน Discord เช่น",
        "เล่าผลงานที่ทำ (ระบบจดเข้าพอร์ตเอง) · `/ฟ <อธิบาย>` + ไฟล์ = จดลงพอร์ตแน่นอน · " +
          "`/พอร์ต` ดูพอร์ต · `/หนังสือ` ดูสถานะการเฝ้าดู MyOffice",
      ].join("\n"),
      { type: "index" },
    ),
  };
}

// ── โรงเรียน + บุคลากร ─────────────────────────────────────────────

/**
 * บรรทัดข้อมูลโรงเรียน (ชื่อ สังกัด ที่อยู่ โทรศัพท์) จากสกิลหนังสือราชการ
 *
 * อ่านจากสกิล ไม่เขียนซ้ำไว้ที่นี่ — ข้อมูลชุดนี้มีที่อยู่ที่เดียว (และแก้จากหน้าเว็บได้)
 */
export function schoolBasicsFrom(skillText: string): string[] {
  const start = skillText.indexOf("## ข้อมูลโรงเรียน");
  if (start === -1) return [];
  const rest = skillText.slice(start).split("\n").slice(1);
  const out: string[] = [];
  for (const line of rest) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("- ")) out.push(line);
  }
  return out;
}

export function renderSchool(basics: readonly string[], structure: string): VaultFile {
  return {
    path: "school.md",
    content: page(
      "โรงเรียน",
      [
        "## ข้อมูลทั่วไป",
        "",
        basics.length > 0 ? basics.join("\n") : "(ยังไม่มีข้อมูล)",
        "",
        demoteHeadings(structure),
      ].join("\n"),
      { type: "school" },
    ),
  };
}

export function renderStaff(profiles: readonly StaffProfile[]): VaultFile {
  return {
    path: "staff.md",
    content: page(
      "ทะเบียนบุคลากร",
      [
        `บุคลากรที่ยังปฏิบัติหน้าที่ ${profiles.length} คน — ชื่อเต็มพร้อมคำนำหน้าตามที่ต้องพิมพ์ในหนังสือ`,
        "",
        ...profiles.map((row) => `- ${describeStaff(row)}`),
      ].join("\n"),
      { type: "staff", count: profiles.length },
    ),
  };
}

export function renderIndicators(markdown: string): VaultFile {
  // ตัดหัวข้อแรกของไฟล์ต้นทางทิ้ง ใช้หัวของหน้านี้แทน — เนื้อที่เหลือเหมือนที่โฟ้ดโฟ้ดอ่านทุกตัวอักษร
  const body = markdown.replace(/^# .*\n+/, "");
  return {
    path: "vpa-indicators.md",
    content: page("ตัวชี้วัด วPA", body, { type: "indicators" }),
  };
}

// ── พอร์ต ─────────────────────────────────────────────────────────

export function renderPortfolioHalf(args: {
  fiscalYear: number;
  half: "h1" | "h2";
  from: string;
  to: string;
  entries: readonly PortfolioEntry[];
  indicators: readonly Indicator[];
}): VaultFile {
  const { entries, indicators } = args;

  // นับจากรายการที่อยู่ในไฟล์นี้เอง ไม่ถามฐานข้อมูลแยก — ตารางกับรายการข้างล่างตรงกันเสมอ
  const count = new Map<string, number>();
  for (const entry of entries) {
    for (const code of entry.indicators) count.set(code, (count.get(code) ?? 0) + 1);
  }

  const coverage: string[] = [];
  let group = "";
  for (const row of indicators) {
    if (row.group !== group) {
      group = row.group;
      coverage.push("", `**${group}**`, "");
    }
    const n = count.get(row.code) ?? 0;
    coverage.push(`- ${n > 0 ? "✅" : "⬜"} ${row.code} ${row.name}${n > 0 ? ` — ${n} รายการ` : ""}`);
  }

  const items = entries.map((entry) => {
    const lines = [`### ${entry.happenedOn} · ${entry.title}`, ""];
    const meta = [
      entry.indicators.length > 0 ? `ตัวชี้วัด ${entry.indicators.join(" ")}` : undefined,
      entry.tags.length > 0 ? entry.tags.map((tag) => `#${tag}`).join(" ") : undefined,
      `รหัส \`${entry.id.slice(0, 8)}\``,
    ].filter((part): part is string => Boolean(part));
    lines.push(meta.join(" · "));
    if (entry.detail) lines.push("", entry.detail);
    for (const file of entry.files) {
      const about = file.summary ? ` — ${file.summary.replace(/\n/g, " ")}` : "";
      const link = file.driveUrl ? ` ([เปิด](${file.driveUrl}))` : "";
      // ชื่อบน Drive ไม่ใช่ชื่อตอนส่งมา — Codex บนคอมหาไฟล์ในโฟลเดอร์ด้วยชื่อนี้
      lines.push(`- 📎 ${file.driveName ?? file.filename}${about}${link}`);
    }
    return lines.join("\n");
  });

  return {
    path: portfolioFileName(args.fiscalYear, args.half),
    content: page(
      `พอร์ตงาน ปีงบ ${args.fiscalYear} ${halfLabel(args.half)}`,
      [
        `ช่วง ${args.from} ถึง ${args.to} · ${entries.length} รายการ`,
        "",
        // บอกที่อยู่เต็ม — โฟลเดอร์ครึ่งปีชื่อไทยมีวงเล็บกับขีด เดาเองพิมพ์ผิดง่าย
        `ไฟล์หลักฐานของครึ่งปีนี้อยู่ที่ \`${PORTFOLIO_ROOT_NAME}/${fiscalYearFolderName(args.fiscalYear)}/${halfLabel(args.half)}/\` (ในโฟลเดอร์ Vault)`,
        "",
        "## ตัวชี้วัดที่มีแล้ว / ยังว่าง",
        "",
        "ชื่อเต็มและตัวอย่างของแต่ละข้ออยู่ที่ [vpa-indicators.md](../vpa-indicators.md)",
        ...coverage,
        "",
        "## รายการ (เรียงตามวันที่)",
        "",
        items.length > 0 ? items.join("\n\n") : "(ยังไม่มีรายการ)",
      ].join("\n"),
      {
        type: "portfolio",
        fiscal_year: args.fiscalYear,
        half: args.half === "h1" ? "ครึ่งปีแรก" : "ครึ่งปีหลัง",
        from: args.from,
        to: args.to,
        entries: entries.length,
      },
    ),
  };
}

// ── โปรเจกต์ · หนังสือเข้า · ความจำ ──────────────────────────────────

export interface ProjectForVault {
  title: string | null;
  status: string;
  createdAt: Date;
  link?: string;
  notes: readonly Pick<ProjectNoteRow, "title" | "body" | "createdAt">[];
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function renderProjects(projects: readonly ProjectForVault[]): VaultFile {
  const open = projects.filter((project) => project.status === "open");
  const closed = projects.filter((project) => project.status !== "open");

  const section = (project: ProjectForVault): string => {
    const lines = [
      `### ${project.title ?? "(ไม่มีชื่อ)"}`,
      "",
      `เริ่ม ${day(project.createdAt)}${project.link ? ` · [เธรดใน Discord](${project.link})` : ""}`,
    ];
    if (project.notes.length > 0) {
      lines.push("", "สิ่งที่ตกลง/รู้แล้ว:");
      for (const note of project.notes) {
        lines.push(`- ${note.title ? `**${note.title}** — ` : ""}${note.body.replace(/\n/g, " ")}`);
      }
    }
    return lines.join("\n");
  };

  return {
    path: "projects.md",
    content: page(
      "โปรเจกต์",
      [
        "หนึ่งโปรเจกต์ = หนึ่งเธรดใน Discord · บันทึกคือสิ่งที่เอเจ้นท์จดไว้ระหว่างทำงาน",
        "",
        `## กำลังทำ (${open.length})`,
        "",
        open.length > 0 ? open.map(section).join("\n\n") : "(ไม่มี)",
        "",
        `## ปิดแล้ว (${closed.length})`,
        "",
        closed.length > 0
          ? closed.map((project) => `- ${project.title ?? "(ไม่มีชื่อ)"} — เริ่ม ${day(project.createdAt)}`).join("\n")
          : "(ไม่มี)",
      ].join("\n"),
      { type: "projects", open: open.length },
    ),
  };
}

const SOURCE_LABELS: Record<string, string> = {
  tkk2: "หนังสือราชการ",
  tkk3: "หนังสือเวียน",
};

export function renderMyOfficeInbox(docs: readonly MonitoredDocumentRow[], days: number): VaultFile {
  const lines = docs.map((doc) => {
    const parts = [
      `**[${SOURCE_LABELS[doc.source] ?? doc.source}]** ${doc.title}`,
      doc.regNumber ? `เลข ${doc.regNumber}` : undefined,
      doc.sender ? `จาก ${doc.sender}` : undefined,
      doc.sentAtText ?? undefined,
      `[เปิดใน MyOffice](${doc.detailUrl})`,
    ].filter((part): part is string => Boolean(part));
    return `- ${parts.join(" · ")}`;
  });
  return {
    path: "myoffice-inbox.md",
    content: page(
      "หนังสือเข้าจาก MyOffice",
      [
        `หนังสือที่ระบบเห็นใน ${days} วันล่าสุด ${docs.length} ฉบับ (ใหม่ไปเก่า) — ระบบเห็นแค่รายการ ยังไม่ได้เปิดอ่านไฟล์แนบ`,
        "",
        lines.length > 0 ? lines.join("\n") : "(ไม่มี)",
      ].join("\n"),
      { type: "myoffice-inbox", days, count: docs.length },
    ),
  };
}

export function renderTeamMemory(
  agents: readonly { name: string; notes: readonly Pick<AgentNoteRow, "title" | "body">[] }[],
): VaultFile {
  const sections = agents
    .filter((agent) => agent.notes.length > 0)
    .map((agent) =>
      [
        `## ${agent.name}`,
        "",
        ...agent.notes.map((note) => `- **${note.title}** — ${note.body.replace(/\n/g, " ")}`),
      ].join("\n"),
    );
  return {
    path: "team-memory.md",
    content: page(
      "ความจำของทีม",
      [
        "วิธีทำงานและความชอบของเจ้าของที่ผ่านการอนุมัติแล้ว — ทำตามนี้ด้วยเวลาช่วยงาน",
        "",
        sections.length > 0 ? sections.join("\n\n") : "(ยังไม่มี)",
      ].join("\n"),
      { type: "team-memory" },
    ),
  };
}

// ── เขียนเฉพาะที่เปลี่ยน ─────────────────────────────────────────────

export interface ManifestEntry {
  fileId: string;
  sha1: string;
}

export type VaultManifest = Record<string, ManifestEntry>;

export function sha1(content: string): string {
  return createHash("sha1").update(content, "utf8").digest("hex");
}

/**
 * ไฟล์ไหนต้องเขียน — เทียบ hash ของเนื้อกับที่จำไว้ตอนเขียนครั้งก่อน
 *
 * เนื้อเดิม = ไม่แตะ Drive เลย · ไฟล์ที่ไม่เคยเขียน = สร้างใหม่ · เนื้อเปลี่ยน = เขียนทับ id เดิม
 */
export function planWrites(
  files: readonly VaultFile[],
  manifest: VaultManifest,
): { write: Array<VaultFile & { fileId?: string; sha1: string }>; unchanged: number } {
  const write: Array<VaultFile & { fileId?: string; sha1: string }> = [];
  let unchanged = 0;
  for (const file of files) {
    const hash = sha1(file.content);
    const known = manifest[file.path];
    if (known?.sha1 === hash) {
      unchanged += 1;
      continue;
    }
    write.push({ ...file, sha1: hash, ...(known ? { fileId: known.fileId } : {}) });
  }
  return { write, unchanged };
}
