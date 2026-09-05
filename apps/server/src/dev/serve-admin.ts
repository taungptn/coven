/**
 * เปิดหน้า dashboard บนเครื่องตัวเอง เพื่อดูหน้าตาและลองกดจริง
 *
 * ไม่เปิด worker ไม่เปิด Discord ไม่แตะคิว — จึงรันคู่กับ VPS ได้โดยไม่ชนกัน
 *
 * ประกอบแอปด้วย buildServer ตัวจริง ไม่ประกอบเองทีละชิ้น — เคยประกอบเองแล้ว
 * ลืมลงทะเบียน multipart ทำให้อัปไฟล์ในพรีวิวได้ 415 ทั้งที่ของจริงใช้ได้
 * (เหตุผลเดียวกับที่ test-admin.ts เปลี่ยนมาใช้ buildServer)
 *
 *   ADMIN_PASSWORD=xxx pnpm --filter @ai-office/server exec tsx src/dev/serve-admin.ts
 */
import { buildServer } from "../api/server.js";
import { config } from "../config.js";
import { loadAgentOverrides, loadSkillOverrides } from "../db/agent-config.js";

const PORT = Number(process.env.ADMIN_PREVIEW_PORT ?? 3009);

async function main(): Promise<void> {
  if (!config.admin.enabled) {
    console.error("ต้องตั้ง ADMIN_PASSWORD ก่อน");
    process.exitCode = 1;
    return;
  }
  // ค่าเอเจ้นท์/สกิลที่แก้ไว้ ต้องโหลดเหมือนเซิร์ฟเวอร์จริง ไม่งั้นพรีวิวจะโชว์ค่าจากโค้ด
  // ทั้งที่ของจริงถูกแก้ไปแล้ว ซึ่งเป็นความต่างที่หลอกตาที่สุดแบบหนึ่ง
  await Promise.all([loadAgentOverrides(), loadSkillOverrides()]);

  const app = await buildServer();
  await app.listen({ port: PORT, host: "127.0.0.1" });
  console.log(`หน้า dashboard: http://127.0.0.1:${PORT}/admin`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
