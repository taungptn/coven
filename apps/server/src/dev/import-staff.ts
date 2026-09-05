/**
 * นำเข้าบุคลากรจาก data/roster/บุคลากร.csv เข้าฐานข้อมูล
 *
 * รันซ้ำได้ — จับคู่คนเดิมด้วยชื่อ+สกุล แล้วอัปเดตแทนการเพิ่มซ้ำ
 *   pnpm --filter @ai-office/server exec tsx src/dev/import-staff.ts
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { PROJECT_ROOT } from "../config.js";
import { closeDb, pool } from "../db/client.js";

/** แยก CSV แบบรองรับเครื่องหมายคำพูด */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** หา id ในตารางรหัส ถ้ายังไม่มีให้เพิ่มให้ */
async function lookupId(table: string, name: string): Promise<number | null> {
  const value = name.trim();
  if (!value) return null;

  const found = await pool.query<{ id: number }>(
    `SELECT id FROM ${table} WHERE name = $1`,
    [value],
  );
  if (found.rows[0]) return found.rows[0].id;

  const created = await pool.query<{ id: number }>(
    `INSERT INTO ${table} (name) VALUES ($1) RETURNING id`,
    [value],
  );
  return created.rows[0]?.id ?? null;
}

/** ค่าที่ไม่ใช่กลุ่มสาระจริง — เก็บเป็นหน้าที่เฉพาะแทน */
const REAL_SUBJECT_GROUPS = new Set([
  "ภาษาไทย", "คณิตศาสตร์", "วิทยาศาสตร์และเทคโนโลยี",
  "สังคมศึกษา ศาสนาและวัฒนธรรม", "สุขศึกษาและพลศึกษา",
  "ศิลปะ", "การงานอาชีพ", "ภาษาต่างประเทศ",
]);

async function main(): Promise<void> {
  const csvPath = join(PROJECT_ROOT, "data/roster/บุคลากร.csv");
  const rows = parseCsv((await readFile(csvPath, "utf8")).replace(/^﻿/, ""));
  const header = rows[0];
  if (!header) throw new Error("ไฟล์ว่าง");

  const col = (name: string): number => header.indexOf(name);
  const idx = {
    category: col("ประเภท"), prefix: col("คำนำหน้า"),
    first: col("ชื่อ"), last: col("สกุล"),
    position: col("ตำแหน่ง"), standing: col("วิทยฐานะ"),
    level: col("อันดับ"), group: col("กลุ่มสาระ"), phone: col("โทรศัพท์"),
    headSubject: col("หัวหน้ากลุ่มสาระการเรียนรู้"),
    headDept: col("หัวหน้ากลุ่มบริหารงาน"),
  };

  /** เก็บไว้ผูกหัวหน้าหลังจากทุกคนมี id แล้ว */
  const heads: Array<{ first: string; last: string; subject?: string; dept?: string }> = [];

  let created = 0;
  let updated = 0;

  for (const row of rows.slice(1)) {
    const first = row[idx.first]?.trim() ?? "";
    const last = row[idx.last]?.trim() ?? "";
    if (!first) continue;

    const rawGroup = row[idx.group]?.trim() ?? "";
    // แยก "ภาษาต่างประเทศ/ครูหอพัก" เป็นกลุ่มสาระ + หน้าที่เฉพาะ
    const [groupPart, ...extra] = rawGroup.split("/");
    const groupName = (groupPart ?? "").trim();
    const isRealGroup = REAL_SUBJECT_GROUPS.has(groupName);

    const jobTitle = isRealGroup
      ? extra.join("/").trim() || null
      : rawGroup || null;

    const values = [
      row[idx.prefix]?.trim() || null,
      first,
      last,
      await lookupId("staff_categories", row[idx.category] ?? ""),
      await lookupId("positions", row[idx.position] ?? ""),
      await lookupId("academic_standings", row[idx.standing] ?? ""),
      await lookupId("salary_levels", row[idx.level] ?? ""),
      isRealGroup ? await lookupId("subject_groups", groupName) : null,
      jobTitle,
      row[idx.phone]?.trim() || null,
    ];

    const existing = await pool.query<{ id: number }>(
      "SELECT id FROM staff WHERE first_name = $1 AND last_name = $2",
      [first, last],
    );

    const headSubject = idx.headSubject >= 0 ? row[idx.headSubject]?.trim() : "";
    const headDept = idx.headDept >= 0 ? row[idx.headDept]?.trim() : "";
    if (headSubject || headDept) {
      heads.push({
        first, last,
        ...(headSubject ? { subject: headSubject } : {}),
        ...(headDept ? { dept: headDept } : {}),
      });
    }

    if (existing.rows[0]) {
      await pool.query(
        `UPDATE staff SET prefix=$1, first_name=$2, last_name=$3, category_id=$4,
           position_id=$5, standing_id=$6, salary_level_id=$7, subject_group_id=$8,
           job_title=$9, phone=$10, updated_at=now() WHERE id=$11`,
        [...values, existing.rows[0].id],
      );
      updated += 1;
    } else {
      await pool.query(
        `INSERT INTO staff (prefix, first_name, last_name, category_id, position_id,
           standing_id, salary_level_id, subject_group_id, job_title, phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        values,
      );
      created += 1;
    }
  }

  // ผูกหัวหน้าหลังจากทุกคนมี id แล้ว
  let linked = 0;
  for (const head of heads) {
    const found = await pool.query<{ id: number }>(
      "SELECT id FROM staff WHERE first_name = $1 AND last_name = $2",
      [head.first, head.last],
    );
    const staffId = found.rows[0]?.id;
    if (!staffId) continue;

    if (head.subject) {
      const r = await pool.query(
        "UPDATE subject_groups SET head_staff_id = $1 WHERE name = $2",
        [staffId, head.subject],
      );
      if (r.rowCount) linked += 1;
      else console.warn(`  ⚠️ ไม่มีกลุ่มสาระชื่อ "${head.subject}"`);
    }
    if (head.dept) {
      // ค่าในไฟล์เขียนว่า "หัวหน้ากลุ่มบริหารงานบุคคล" — ตัดคำว่าหัวหน้าออกให้ตรงชื่อฝ่าย
      const dept = head.dept.replace(/^หัวหน้า/, "").trim();
      const r = await pool.query(
        "UPDATE departments SET head_staff_id = $1 WHERE name = $2",
        [staffId, dept],
      );
      if (r.rowCount) linked += 1;
      else console.warn(`  ⚠️ ไม่มีฝ่ายชื่อ "${dept}"`);
    }
  }

  console.log(
    `นำเข้าเสร็จ: เพิ่มใหม่ ${created} คน · อัปเดต ${updated} คน · ผูกหัวหน้า ${linked} ตำแหน่ง`,
  );
}

main()
  .then(() => closeDb())
  .catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    await closeDb();
  });
