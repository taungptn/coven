/**
 * แปลงไฟล์ JSON ของ service account เป็นบรรทัดที่พร้อมวางใน .env
 *
 * private_key ในไฟล์ JSON มีขึ้นบรรทัดใหม่จริง ๆ อยู่ข้างใน ซึ่งวางลง .env ตรง ๆ ไม่ได้
 * สคริปต์นี้แปลงให้เป็น \n สองตัวอักษรและครอบเครื่องหมายคำพูดให้เรียบร้อย
 * — คัดลอกด้วยมือมักพลาดตรงนี้แล้วมาไล่หาสาเหตุกันนาน
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/drive-setup.ts ~/Downloads/xxxx.json
 *
 * ไม่ต้องส่งไฟล์ JSON หรือคีย์ให้ใครดู วางผลลัพธ์ลง .env ด้วยตัวเองเท่านั้น
 */
import { readFile } from "node:fs/promises";

interface ServiceAccountKey {
  type?: string;
  project_id?: string;
  client_email?: string;
  client_id?: string;
  private_key?: string;
}

async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) {
    console.error(
      "ใส่ path ของไฟล์ JSON ที่ดาวน์โหลดจาก Google Cloud มาด้วย\n" +
        "  pnpm --filter @ai-office/server exec tsx src/dev/drive-setup.ts ~/Downloads/xxxx.json",
    );
    process.exitCode = 1;
    return;
  }

  let key: ServiceAccountKey;
  try {
    key = JSON.parse(await readFile(path, "utf8")) as ServiceAccountKey;
  } catch (error) {
    console.error(
      `อ่านไฟล์ไม่ได้: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }

  if (key.type !== "service_account") {
    console.error(
      `ไฟล์นี้ไม่ใช่คีย์ของ service account (type = ${key.type ?? "ไม่ระบุ"})\n` +
        "ต้องเป็นไฟล์จาก Service Accounts > Keys > Add key > JSON",
    );
    process.exitCode = 1;
    return;
  }

  if (!key.client_email || !key.private_key) {
    console.error("ไฟล์ JSON ไม่มี client_email หรือ private_key");
    process.exitCode = 1;
    return;
  }

  // \n จริงในไฟล์ JSON ต้องกลายเป็นตัวอักษร \ ตามด้วย n เพื่อให้อยู่ในบรรทัดเดียวได้
  const escaped = key.private_key.replace(/\n/g, "\\n");

  console.log("โปรเจกต์:", key.project_id ?? "ไม่ระบุ");
  console.log("อีเมล service account:");
  console.log(`\n    ${key.client_email}\n`);
  if (key.client_id) {
    // เลขนี้ใช้ตอนเปิด domain-wide delegation ในหน้าแอดมิน หาในหน้าเว็บยาก
    console.log("Client ID (ใช้ใส่ในหน้าแอดมิน Workspace ตอนเปิด domain-wide delegation):");
    console.log(`\n    ${key.client_id}\n`);
  }
  console.log(
    "─".repeat(70) +
      "\nคัดลอกสามบรรทัดนี้ไปวางต่อท้าย .env (แล้วเติม FOLDER_ID เอง)\n" +
      "─".repeat(70),
  );
  console.log(`GOOGLE_SERVICE_ACCOUNT_EMAIL=${key.client_email}`);
  console.log(`GOOGLE_PRIVATE_KEY="${escaped}"`);
  console.log("GOOGLE_IMPERSONATE_EMAIL=      # อีเมลของคนที่จะเป็นเจ้าของไฟล์");
  console.log("GOOGLE_DRIVE_FOLDER_ID=        # เว้นว่างไว้ก่อน drive-init.ts จะบอกให้");
  console.log("─".repeat(70));
  console.log(
    "\nขั้นต่อไป\n" +
      "  ๑. เปิด domain-wide delegation ในหน้าแอดมิน ด้วย Client ID ข้างบน\n" +
      "     scope: https://www.googleapis.com/auth/drive.file\n" +
      "  ๒. เติม GOOGLE_IMPERSONATE_EMAIL ใน .env\n" +
      "  ๓. สร้างโฟลเดอร์หลัก:\n" +
      "     pnpm --filter @ai-office/server exec tsx src/dev/drive-init.ts\n" +
      "  ๔. ตรวจว่าใช้ได้:\n" +
      "     pnpm --filter @ai-office/server exec tsx src/dev/drive-ping.ts",
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
