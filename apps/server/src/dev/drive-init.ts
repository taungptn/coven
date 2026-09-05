/**
 * สร้างโฟลเดอร์หลักสำหรับเก็บเกียรติบัตรบน Google Drive แล้วพิมพ์ id ออกมา
 *
 * ทำไมต้องให้แอปสร้างเอง ไม่ให้คนสร้างด้วยมือแล้วเอา id มาใส่:
 * scope drive.file ให้สิทธิ์เฉพาะไฟล์ที่แอปนี้สร้างเองเท่านั้น โฟลเดอร์ที่คนสร้าง
 * ผ่านหน้าเว็บ Drive แอปจะมองไม่เห็นเลย ต้องขยาย scope เป็น drive (อ่าน-เขียนได้ทั้งไดรฟ์)
 * ซึ่งกว้างเกินจำเป็นสำหรับงานนี้มาก
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/drive-init.ts
 */
import { config } from "../config.js";
import { GoogleDriveClient } from "../integrations/drive/client.js";

const ROOT_FOLDER_NAME = "เกียรติบัตรครู";

async function main(): Promise<void> {
  const { serviceAccountEmail, privateKey, sharedDriveId, impersonateEmail } =
    config.googleDrive;

  if (!serviceAccountEmail || !privateKey) {
    console.error(
      "ต้องตั้ง GOOGLE_SERVICE_ACCOUNT_EMAIL กับ GOOGLE_PRIVATE_KEY ใน .env ก่อน\n" +
        "  pnpm --filter @ai-office/server exec tsx src/dev/drive-setup.ts <ไฟล์.json>",
    );
    process.exitCode = 1;
    return;
  }

  if (!sharedDriveId && !impersonateEmail) {
    console.error(
      "ต้องตั้งอย่างใดอย่างหนึ่งใน .env:\n" +
        "  GOOGLE_DRIVE_SHARED_DRIVE_ID  (ถ้ามี Shared Drive)\n" +
        "  GOOGLE_IMPERSONATE_EMAIL      (ถ้าไม่มี — อีเมลของคนที่จะเป็นเจ้าของไฟล์)\n" +
        "\nservice account ไม่มีโควตาพื้นที่และเป็นเจ้าของไฟล์ไม่ได้ จึงต้องมีอย่างใดอย่างหนึ่ง",
    );
    process.exitCode = 1;
    return;
  }

  const client = new GoogleDriveClient(
    serviceAccountEmail,
    privateKey,
    sharedDriveId,
    impersonateEmail,
  );

  // Shared Drive ใช้ id ของไดรฟ์เป็นโฟลเดอร์ราก ส่วน My Drive ใช้คำว่า "root"
  const parent = sharedDriveId ?? "root";

  console.log(`service account: ${serviceAccountEmail}`);
  console.log(
    impersonateEmail
      ? `สวมสิทธิ์เป็น: ${impersonateEmail} (ไฟล์จะไปอยู่ใน My Drive ของบัญชีนี้)`
      : `Shared Drive: ${sharedDriveId}`,
  );
  console.log(`กำลังสร้าง/หาโฟลเดอร์ "${ROOT_FOLDER_NAME}"...\n`);

  try {
    const folderId = await client.ensureFolder(parent, ROOT_FOLDER_NAME);

    console.log(`✅ เรียบร้อย\n`);
    console.log("─".repeat(70));
    console.log(`GOOGLE_DRIVE_FOLDER_ID=${folderId}`);
    console.log("─".repeat(70));
    console.log(
      `\nคัดลอกบรรทัดนี้ไปใส่ใน .env (แทนที่บรรทัดเดิมที่ว่างอยู่)\n` +
        `เปิดดูโฟลเดอร์ได้ที่ https://drive.google.com/drive/folders/${folderId}\n` +
        `\nเสร็จแล้วตรวจด้วย:\n` +
        `  pnpm --filter @ai-office/server exec tsx src/dev/drive-ping.ts`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`❌ ล้มเหลว: ${message}\n`);

    if (message.includes("unauthorized_client")) {
      console.error(
        "ยังไม่ได้เปิด domain-wide delegation ให้ service account นี้\n" +
          "  admin.google.com → Security → Access and data control →\n" +
          "  API controls → Domain-wide delegation → Add new\n" +
          "    Client ID    : เลขยาว ๆ จากหน้า service account ใน Google Cloud\n" +
          "    OAuth scopes : https://www.googleapis.com/auth/drive.file",
      );
    } else if (message.includes("invalid_grant")) {
      console.error(
        "GOOGLE_IMPERSONATE_EMAIL อาจไม่มีอยู่จริง หรืออยู่คนละโดเมนกับที่อนุญาตไว้\n" +
          "หรือ GOOGLE_PRIVATE_KEY ผิดรูปแบบ (ใช้ drive-setup.ts สร้างให้)",
      );
    } else if (message.includes("storageQuotaExceeded")) {
      console.error(
        "ยังไม่ได้สวมสิทธิ์เป็นคนจริง — ตั้ง GOOGLE_IMPERSONATE_EMAIL ใน .env",
      );
    }
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
