/**
 * ตรวจ Vault โดยไม่เรียกโมเดล และไม่แตะ Google Drive
 *
 * ของที่ผิดแล้วไม่มี error ให้เห็น มีแต่ ChatGPT/Codex รู้ผิด หรือรู้มากเกิน:
 *   ผลงาน/เกียรติบัตรของครูหลุดเข้า vault (เจ้าของระบบบอกชัดว่าไม่เกี่ยว และ ChatGPT บัญชีงาน
 *   ส่งข้อมูลไปอยู่ใต้นโยบายขององค์กร)
 *   LINE user id ของครูหลุดเข้าทะเบียน
 *   พอร์ตตกผิดครึ่งปี · ตาราง ✅/⬜ ไม่ตรงกับรายการจริง
 *   เขียน Drive ซ้ำทุกครึ่งชั่วโมงทั้งที่ไม่มีอะไรเปลี่ยน
 *
 * รายการทดสอบลงปี 1999 และเก็บกวาดทุกครั้ง
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-vault.ts
 */
import { eq, inArray } from "drizzle-orm";

import { createRecord } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import { addEntry, vpaIndicators } from "../db/portfolio.js";
import { portfolioEntries, recordKinds, staff, teacherRecords } from "../db/schema.js";
import { describeStaff, staffProfiles } from "../db/staff.js";
import {
  planWrites,
  renderPortfolioHalf,
  schoolBasicsFrom,
  sha1,
  type VaultFile,
} from "../vault/render.js";
import { buildVaultFiles } from "../vault/sync.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail });
};

const STAMP = Date.now();
const SECRET_CERT = `[VAULT-LEAK-${STAMP}] เกียรติบัตรครูห้ามหลุด`;
const ENTRY_TITLE = `ทดสอบ vault ${STAMP}`;

async function main(): Promise<void> {
  // ── ฟังก์ชันล้วน ───────────────────────────────────────────────
  const basics = schoolBasicsFrom(
    "# x\n\n## ข้อมูลโรงเรียน\n\n- ชื่อเต็ม: ก\n- ที่อยู่: ข\n\nย่อหน้าอื่น\n\n## หัวข้อถัดไป\n- ไม่เอา",
  );
  expect(
    "ดึงข้อมูลโรงเรียนจากสกิลเฉพาะหัวข้อของมัน",
    basics.join("|") === "- ชื่อเต็ม: ก|- ที่อยู่: ข",
    basics.join(" | "),
  );

  const files: VaultFile[] = [
    { path: "a.md", content: "หนึ่ง" },
    { path: "b.md", content: "สอง" },
    { path: "c.md", content: "ใหม่" },
  ];
  const plan = planWrites(files, {
    "a.md": { fileId: "A", sha1: sha1("หนึ่ง") },
    "b.md": { fileId: "B", sha1: sha1("สองเดิม") },
  });
  expect(
    "เนื้อเดิมไม่เขียน · เนื้อเปลี่ยนเขียนทับ id เดิม · ไฟล์ใหม่สร้าง",
    plan.unchanged === 1 &&
      plan.write.map((file) => `${file.path}:${file.fileId ?? "new"}`).join(",") === "b.md:B,c.md:new",
    plan.write.map((file) => `${file.path}:${file.fileId ?? "new"}`).join(","),
  );

  const indicators = await vpaIndicators();
  const half = renderPortfolioHalf({
    fiscalYear: 2570,
    half: "h1",
    from: "2026-10-01",
    to: "2027-03-31",
    indicators,
    entries: [
      {
        id: "11111111-0000-0000-0000-000000000000",
        happenedOn: "2026-10-03",
        title: "แข่งหุ่นยนต์",
        detail: "",
        indicators: ["1.8", "2.3"],
        tags: [],
        files: [
          {
            id: "33333333-0000-0000-0000-000000000000",
            filename: "IMG_0001.jpg",
            driveUrl: "https://example.test/f",
            driveName: "20261003-รูปกิจกรรม-แข่งหุ่นยนต์.jpeg",
            summary: "รูปนักเรียนถือถ้วยรางวัล",
          },
        ],
      },
      {
        id: "22222222-0000-0000-0000-000000000000",
        happenedOn: "2026-11-01",
        title: "อบรม PLC",
        detail: "",
        indicators: ["1.8"],
        tags: [],
        files: [],
      },
    ] as never,
  });
  expect(
    "ตาราง ✅/⬜ นับจากรายการในไฟล์จริง",
    half.content.includes("✅ 1.8 ") &&
      half.content.includes("— 2 รายการ") &&
      half.content.includes("⬜ 1.1 ") &&
      half.path === "portfolio/2570-H1.md",
    half.path,
  );
  expect(
    "ไฟล์พอร์ตบอกโฟลเดอร์ไฟล์จริง และใช้ชื่อบน Drive (Codex หาไฟล์บนคอมด้วยชื่อนี้)",
    half.content.includes("`Files/ปีงบประมาณ 2570/ครึ่งปีแรก (1 ต.ค.–31 มี.ค.)/`") &&
      half.content.includes("📎 20261003-รูปกิจกรรม-แข่งหุ่นยนต์.jpeg — รูปนักเรียน") &&
      !half.content.includes("IMG_0001.jpg"),
    half.content.split("\n").find((line) => line.includes("📎")) ?? "ไม่มีบรรทัดไฟล์",
  );
  expect(
    "มีหัว properties ให้เปิดใน Obsidian ได้ และเตือนว่าแก้แล้วถูกเขียนทับ",
    half.content.startsWith("---\nsource: \"coven\"\ntype: \"portfolio\"") &&
      half.content.includes("ถูกเขียนทับ"),
    half.content.split("\n").slice(0, 4).join(" / "),
  );

  // ── ประกอบจากฐานข้อมูลจริงบนเครื่องนี้ ──────────────────────────────
  const person = (await db.select({ id: staff.id }).from(staff).where(eq(staff.isActive, true)).limit(1))[0];
  const kind = (await db.select({ id: recordKinds.id }).from(recordKinds).limit(1))[0];
  let recordId: string | undefined;
  const entryIds: string[] = [];

  try {
    if (person && kind) {
      recordId = await createRecord({
        staffId: person.id,
        kindId: kind.id,
        title: SECRET_CERT,
        organizer: "สพม.",
        venue: null,
        startDate: "1999-11-02",
        endDate: null,
        hours: null,
      });
    }
    const entry = await addEntry({
      title: ENTRY_TITLE,
      happenedOn: "1999-11-02",
      indicators: ["3.1"],
      tags: [`test-${STAMP}`],
    });
    entryIds.push(entry.id);

    const vault = await buildVaultFiles();
    const all = vault.map((file) => file.content).join("\n");
    const paths = vault.map((file) => file.path);

    expect(
      "มีไฟล์หลักครบ",
      ["README.md", "school.md", "staff.md", "vpa-indicators.md", "projects.md", "myoffice-inbox.md", "team-memory.md"].every(
        (path) => paths.includes(path),
      ),
      paths.join(", "),
    );
    expect(
      "ผลงาน/เกียรติบัตรของครูไม่หลุดเข้า vault เลย",
      Boolean(recordId) && !all.includes(SECRET_CERT),
      recordId ? "สร้างใบทดสอบแล้ว ไม่พบในไฟล์ไหน" : "ไม่มีครู/ชนิดกิจกรรมให้ทดสอบบนเครื่องนี้",
    );
    expect(
      "ไม่มี LINE user id ในไฟล์ไหน",
      !/U[0-9a-f]{32}/.test(all),
      "",
    );
    expect(
      "พอร์ตลงไฟล์ครึ่งปีที่ถูก (2 พ.ย. 1999 = ปีงบ 2543 ครึ่งแรก)",
      vault.find((file) => file.path === "portfolio/2543-H1.md")?.content.includes(ENTRY_TITLE) === true,
      paths.filter((path) => path.startsWith("portfolio/")).join(", "),
    );
    expect(
      "README ชี้ไปไฟล์พอร์ตทุกไฟล์",
      paths
        .filter((path) => path.startsWith("portfolio/"))
        .every((path) => vault[0]?.content.includes(`(${path})`)),
      "",
    );

    const profiles = await staffProfiles();
    const staffFile = vault.find((file) => file.path === "staff.md")?.content ?? "";
    expect(
      "ทะเบียนบุคลากรใช้บรรทัดเดียวกับ find_staff ทุกคน",
      profiles.length > 0 && profiles.every((row) => staffFile.includes(describeStaff(row))),
      `${profiles.length} คน`,
    );

    const again = await buildVaultFiles();
    const stable = planWrites(
      again,
      Object.fromEntries(vault.map((file) => [file.path, { fileId: "x", sha1: sha1(file.content) }])),
    );
    expect(
      "ประกอบซ้ำโดยข้อมูลไม่เปลี่ยน = ไม่มีไฟล์ต้องเขียน (ไม่มีเวลาปนในเนื้อ)",
      stable.write.length === 0,
      stable.write.map((file) => file.path).join(", ") || "ไม่มี",
    );
  } finally {
    if (entryIds.length > 0) {
      await db.delete(portfolioEntries).where(inArray(portfolioEntries.id, entryIds));
    }
    if (recordId) await db.delete(teacherRecords).where(eq(teacherRecords.id, recordId));
  }
}

function report(): void {
  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .then(report)
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
