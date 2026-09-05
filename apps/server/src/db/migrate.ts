import { realpathSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { closeDb, pool } from "./client.js";

const thisFile = fileURLToPath(import.meta.url);
const migrationsDir = join(dirname(thisFile), "migrations");

/**
 * ตัว migration runner แบบง่าย: ไล่ไฟล์ .sql ตามชื่อ แล้วจดไว้ว่ารันอันไหนไปแล้ว
 * แต่ละไฟล์รันใน transaction เดียว — พังกลางคันแล้ว rollback ทั้งไฟล์
 */
export async function runMigrations(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name        text PRIMARY KEY,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `);

  const applied = await pool.query<{ name: string }>(
    "SELECT name FROM _migrations",
  );
  const appliedNames = new Set(applied.rows.map((row) => row.name));

  const files = (await readdir(migrationsDir))
    .filter((name) => name.endsWith(".sql"))
    .sort();

  let count = 0;
  for (const file of files) {
    if (appliedNames.has(file)) continue;

    const sql = await readFile(join(migrationsDir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO _migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`[migrate] applied ${file}`);
      count += 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(
        `migration ${file} ล้มเหลว: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      client.release();
    }
  }

  console.log(
    count === 0
      ? "[migrate] ฐานข้อมูลเป็นเวอร์ชันล่าสุดอยู่แล้ว"
      : `[migrate] รันไป ${count} migration`,
  );
}

// รันตรงจาก CLI: pnpm db:migrate
const invokedDirectly =
  process.argv[1] !== undefined && realpathSync(process.argv[1]) === thisFile;

if (invokedDirectly) {
  runMigrations()
    .then(() => closeDb())
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
      return closeDb();
    });
}
