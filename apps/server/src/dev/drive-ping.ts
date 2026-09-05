/**
 * ตรวจว่าตั้งค่า Google Drive ถูกต้องไหม โดยอัปไฟล์ทดสอบเล็ก ๆ ขึ้นไปหนึ่งไฟล์
 *
 * รันอันนี้ให้ผ่านก่อนเสมอ ก่อนจะเอาการอัป Drive ไปผูกกับการยืนยันของครู
 * — จะได้แยกออกว่าปัญหาอยู่ที่ credential หรืออยู่ที่โค้ดบันทึกผลงาน
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/drive-ping.ts
 */
import { config } from "../config.js";
import { createDriveClient } from "../integrations/drive/client.js";

/** PNG ขนาด ๑ พิกเซล สีโปร่งใส — เล็กที่สุดที่ยังเป็นไฟล์ภาพจริง */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function main(): Promise<void> {
  if (!config.googleDrive.enabled) {
    console.error(
      "ยังไม่ได้ตั้งค่า Google Drive ใน .env — ต้องมีครบสามค่า:\n" +
        `  GOOGLE_SERVICE_ACCOUNT_EMAIL  ${config.googleDrive.serviceAccountEmail ? "✅" : "❌"}\n` +
        `  GOOGLE_PRIVATE_KEY            ${config.googleDrive.privateKey ? "✅" : "❌"}\n` +
        `  GOOGLE_DRIVE_FOLDER_ID        ${config.googleDrive.folderId ? "✅" : "❌"}\n` +
        "\nสร้างสามค่านี้ด้วย: tsx src/dev/drive-setup.ts <ไฟล์.json>",
    );
    process.exitCode = 1;
    return;
  }

  const folderId = config.googleDrive.folderId;
  if (!folderId) return;

  console.log(`service account: ${config.googleDrive.serviceAccountEmail}`);
  console.log(`โฟลเดอร์ปลายทาง: ${folderId}`);
  console.log(
    `Shared Drive: ${config.googleDrive.sharedDriveId ?? "(ไม่ได้ตั้ง — ใช้ My Drive)"}\n`,
  );

  const client = createDriveClient();

  try {
    console.log("๑. ขอ access token...");
    const subfolder = await client.ensureFolder(folderId, "ทดสอบระบบ");
    console.log(`๒. สร้าง/หาโฟลเดอร์ "ทดสอบระบบ" ได้: ${subfolder}`);

    const uploaded = await client.uploadFile({
      folderId: subfolder,
      filename: `ping-${Date.now()}.png`,
      mimeType: "image/png",
      data: TINY_PNG,
    });
    console.log(`๓. อัปไฟล์สำเร็จ: ${uploaded.fileId}`);
    console.log(`\n✅ ใช้งานได้ ดูไฟล์ที่:\n   ${uploaded.webViewLink}`);
    console.log(
      "\nลบไฟล์ทดสอบทิ้งได้เลย (โฟลเดอร์ 'ทดสอบระบบ' ใน Shared Drive)",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n❌ ล้มเหลว: ${message}\n`);

    if (message.includes("storageQuotaExceeded")) {
      console.error(
        "service account ไม่มีโควตาพื้นที่ และเป็นเจ้าของไฟล์ไม่ได้\n" +
          "อัปเข้าโฟลเดอร์ธรรมดาตรง ๆ จึงไม่ได้ ต้องเลือกทางใดทางหนึ่ง:\n" +
          "  • ใช้ Shared Drive (พื้นที่เป็นขององค์กร) แล้วตั้ง GOOGLE_DRIVE_SHARED_DRIVE_ID\n" +
          "  • หรือเปิด domain-wide delegation แล้วตั้ง GOOGLE_IMPERSONATE_EMAIL\n" +
          "    เป็นอีเมลของคนที่จะเป็นเจ้าของไฟล์ (ไฟล์จะไปอยู่ใน My Drive ของเขา)",
      );
    } else if (message.includes("unauthorized_client")) {
      console.error(
        "ยังไม่ได้เปิด domain-wide delegation ให้ service account นี้\n" +
          "  • admin.google.com → Security → Access and data control →\n" +
          "    API controls → Domain-wide delegation → Add new\n" +
          `  • Client ID: ดูใน Google Cloud หน้า service account (ตัวเลขยาว ๆ)\n` +
          `  • OAuth scopes: https://www.googleapis.com/auth/drive.file\n` +
          `  • และ GOOGLE_IMPERSONATE_EMAIL ต้องเป็นอีเมลในโดเมนเดียวกัน`,
      );
    } else if (message.includes("invalid_grant")) {
      console.error(
        "เป็นได้สองอย่าง:\n" +
          "  ๑. GOOGLE_PRIVATE_KEY ผิดรูปแบบ — ต้องครอบด้วยเครื่องหมายคำพูดและคง \\n ไว้\n" +
          "     (ใช้ tsx src/dev/drive-setup.ts สร้างบรรทัดให้ จะไม่พลาดตรงนี้)\n" +
          "  ๒. GOOGLE_IMPERSONATE_EMAIL ไม่มีอยู่จริง หรืออยู่คนละโดเมนกับที่อนุญาตไว้",
      );
    } else if (message.includes("404")) {
      console.error(
        "สาเหตุที่พบบ่อย: ยังไม่ได้แชร์โฟลเดอร์ให้ service account\n" +
          `  • เปิด Shared Drive → จัดการสมาชิก → เพิ่ม ${config.googleDrive.serviceAccountEmail}\n` +
          "  • สิทธิ์ต้องเป็น ผู้จัดการเนื้อหา (Content manager) ขึ้นไป\n" +
          "  • หรือ GOOGLE_DRIVE_FOLDER_ID ผิด (คัดลอกจาก URL หลัง /folders/)",
      );
    } else if (message.includes("403")) {
      console.error(
        "สาเหตุที่พบบ่อย: ยังไม่ได้เปิด Google Drive API ในโปรเจกต์\n" +
          "  • console.cloud.google.com → ค้นหา 'Google Drive API' → Enable\n" +
          "  • หรือสิทธิ์ใน Shared Drive ต่ำเกินไป (ต้อง Content manager)",
      );
    }
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
