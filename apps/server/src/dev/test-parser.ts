/** ทดสอบตัวแยกข้อมูลกับไฟล์ HTML จริงที่เซฟไว้ใน tmp/ (ไม่ต้องต่อเน็ต) */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { PROJECT_ROOT } from "../config.js";
import {
  parseCirculars,
  parseOfficialDocuments,
} from "../integrations/myoffice/parser.js";

const BASE = "https://myoffice-mpp3.org";

async function main(): Promise<void> {
  const official = await readFile(
    join(PROJECT_ROOT, "tmp/แฟ้มรับหนังสือราชการ.html"),
    "utf8",
  );
  const circular = await readFile(
    join(PROJECT_ROOT, "tmp/แฟ้มรับหนังสือเวียน.html"),
    "utf8",
  );

  const docs = parseOfficialDocuments(official, BASE);
  console.log(`\n=== หนังสือราชการ: ${docs.length} ฉบับ ===`);
  for (const d of docs) {
    console.log(`  [${d.externalId}] เลขรับ ${d.receiptNo} · ${d.regNumber}`);
    console.log(`      ${d.title.slice(0, 70)}`);
    console.log(`      จาก ${d.sender} · ${d.detailUrl}`);
  }

  const circs = parseCirculars(circular, BASE);
  console.log(`\n=== หนังสือเวียน: ${circs.length} ฉบับ ===`);
  for (const d of circs.slice(0, 5)) {
    console.log(`  [${d.externalId}] ${d.sentAtText}`);
    console.log(`      ${d.title.slice(0, 70)}`);
    console.log(`      ผู้ส่ง ${d.sender}`);
  }
  if (circs.length > 5) console.log(`  ... อีก ${circs.length - 5} ฉบับ`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
