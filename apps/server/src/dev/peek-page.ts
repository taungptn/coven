/**
 * สคริปต์สำรวจ (dev only) — ดึงหน้าใดหน้าหนึ่งจาก MyOffice มาเซฟไว้ดูโครงสร้าง
 *   pnpm --filter @ai-office/server exec tsx src/dev/peek-page.ts "?name=tkk3&op=tkk3_read&category=28" /tmp/out.html
 */
import { writeFile } from "node:fs/promises";

import { createMyOfficeClient } from "../integrations/myoffice/client.js";

const path = process.argv[2];
const out = process.argv[3] ?? "/tmp/peek.html";

if (!path) {
  console.error('ต้องระบุ path เช่น "?name=tkk3&op=tkk3_read&category=28"');
  process.exit(1);
}

const html = await createMyOfficeClient().fetchPage(path);
await writeFile(out, html, "utf8");
console.log(`เซฟแล้ว ${out} (${html.length} ตัวอักษร)`);
