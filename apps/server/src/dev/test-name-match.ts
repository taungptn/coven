/**
 * ตรวจตัวจับคู่ชื่อไทย โดยไม่ต้องต่อฐานข้อมูล
 *
 * ให้คะแนนกับชื่อในทะเบียนจริงจาก data/roster/บุคลากร.csv แล้วเทียบกับสิ่งที่ควรได้
 * ตัวจับคู่นี้เป็นจุดที่ผิดแล้วบันทึกผลงานผิดคน จึงต้องมีชุดทดสอบยืนพื้นไว้
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-name-match.ts
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { PROJECT_ROOT } from "../config.js";
import { scoreName, stripPrefix } from "../db/staff.js";

/** ต้องตรงกับ MIN_SCORE ใน db/staff.ts */
const MIN_SCORE = 0.82;

interface Person {
  prefix: string;
  first: string;
  last: string;
}

async function loadRoster(): Promise<Person[]> {
  const raw = await readFile(
    join(PROJECT_ROOT, "data/roster/บุคลากร.csv"),
    "utf8",
  );
  return raw
    .replace(/^﻿/, "")
    .split("\n")
    .slice(1)
    .map((line) => line.split(","))
    .filter((cells) => (cells[2] ?? "").trim() && (cells[3] ?? "").trim())
    .map((cells) => ({
      prefix: (cells[1] ?? "").trim(),
      first: (cells[2] ?? "").trim(),
      last: (cells[3] ?? "").trim(),
    }));
}

/** เลียนแบบ matchStaffByThaiName แต่รับรายชื่อมาตรง ๆ ไม่ผ่านฐานข้อมูล */
function match(input: string, roster: Person[]): Person[] {
  const query = stripPrefix(input);
  if (query.length < 2) return [];

  const scored = roster
    .map((person) => ({
      person,
      score: scoreName(query, `${person.first} ${person.last}`),
    }))
    .filter((row) => row.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);

  const exact = scored.filter((row) => row.score === 1);
  return (exact.length > 0 ? exact : scored).map((row) => row.person);
}

async function main(): Promise<void> {
  const roster = await loadRoster();
  console.log(`ทะเบียนบุคลากร ${roster.length} คน\n`);

  const results: Array<{ name: string; ok: boolean; detail: string }> = [];
  const expect = (name: string, ok: boolean, detail: string): void => {
    results.push({ name, ok, detail });
  };

  // ทุกคนในทะเบียนต้องหาตัวเองเจอ ทั้งแบบใส่และไม่ใส่คำนำหน้า
  let plainMiss = 0;
  let prefixMiss = 0;
  let ambiguous = 0;
  for (const person of roster) {
    const plain = match(`${person.first} ${person.last}`, roster);
    const withPrefix = match(
      `${person.prefix}${person.first} ${person.last}`,
      roster,
    );
    if (plain.length !== 1 || plain[0]?.first !== person.first) {
      plainMiss += 1;
      if (plain.length > 1) ambiguous += 1;
      console.log(
        `   ⚠️ ${person.first} ${person.last} → ${plain.length} ผลลัพธ์`,
      );
    }
    if (withPrefix.length !== 1 || withPrefix[0]?.first !== person.first) {
      prefixMiss += 1;
      console.log(
        `   ⚠️ ${person.prefix}${person.first} ${person.last} → ${withPrefix.length} ผลลัพธ์`,
      );
    }
  }
  expect(
    "ทุกคนหาตัวเองเจอ (ไม่ใส่คำนำหน้า)",
    plainMiss === 0,
    `พลาด ${plainMiss} คน`,
  );
  expect(
    "ทุกคนหาตัวเองเจอ (ใส่คำนำหน้า)",
    prefixMiss === 0,
    `พลาด ${prefixMiss} คน`,
  );
  expect("ไม่มีใครจับคู่กำกวม", ambiguous === 0, `กำกวม ${ambiguous} คน`);

  // ตัดคำนำหน้า — "นางสาว" ต้องไม่โดน "นาง" กินไปครึ่งคำ
  const prefixCases: Array<[string, string]> = [
    ["นางสาวราศรี แป๊ะป๋อง", "ราศรี แป๊ะป๋อง"],
    ["น.ส.ราศรี แป๊ะป๋อง", "ราศรี แป๊ะป๋อง"],
    ["นายพุทธินันท์ ศิริยงค์", "พุทธินันท์ ศิริยงค์"],
    ["นางภัทรภร พุทธรัตน์", "ภัทรภร พุทธรัตน์"],
    ["ว่าที่ ร.ต.หญิงสมศรี ใจดี", "สมศรี ใจดี"],
    ["ดร.สมชาย มีสุข", "สมชาย มีสุข"],
    ["MS. ELLYSA T DELOS REYES", "ELLYSA T DELOS REYES"],
    ["พุทธินันท์ ศิริยงค์", "พุทธินันท์ ศิริยงค์"],
  ];
  for (const [input, want] of prefixCases) {
    const got = stripPrefix(input);
    expect(`ตัดคำนำหน้า "${input}"`, got === want, `ได้ "${got}"`);
  }

  // ตัวสะกดเพี้ยนแบบที่ OCR กับการพิมพ์บนมือถือทำให้เกิดจริง
  const fuzzy: Array<[string, string, boolean]> = [
    ["ราศรี เเป๊ะป๋อง", "ราศรี", true], // แ กลายเป็น เเ สองตัว
    ["พุทธินันท์ศิริยงค์", "พุทธินันท์", true], // ไม่เว้นวรรค
    ["  พุทธินันท์   ศิริยงค์  ", "พุทธินันท์", true], // ช่องว่างเกิน
    ["ราศี แป๊ะป๋อง", "ราศรี", true], // ตกตัวอักษร
    ["สมชาย ไม่มีในทะเบียน", "", false],
    ["ก", "", false],
  ];
  for (const [input, wantFirst, shouldFind] of fuzzy) {
    const got = match(input, roster);
    const ok = shouldFind
      ? got.length === 1 && got[0]?.first === wantFirst
      : got.length === 0;
    expect(
      `จับคู่ "${input}"`,
      ok,
      shouldFind
        ? `ได้ ${got.length} ผลลัพธ์: ${got.map((p) => p.first).join(", ") || "—"}`
        : `ได้ ${got.length} ผลลัพธ์ (ต้องได้ 0)`,
    );
  }

  // ชื่อคนละคนต้องไม่ถูกจับว่าเป็นคนเดียวกัน
  const a = roster[0];
  const b = roster[1];
  if (a && b) {
    const cross = scoreName(`${a.first} ${a.last}`, `${b.first} ${b.last}`);
    expect(
      "คนละคนได้คะแนนต่ำกว่าเกณฑ์",
      cross < MIN_SCORE,
      `${a.first} vs ${b.first} = ${cross.toFixed(2)}`,
    );
  }

  console.log();
  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
