/**
 * ตรวจว่าคำสั่งของหน้าห้องทีมรันได้จริงทั้งหมด
 *
 * มีเพราะเคยพลาดมาแล้ว — คำสั่ง SQL ของกราฟค่าใช้จ่ายผิดชนิดคำเดียว
 * typecheck ผ่าน แต่พอขึ้นโปรดักชันหน้าแรกว่างทั้งหน้า
 * ชุดนี้ยิงคำสั่งจริงทุกตัว ไม่เรียกโมเดล ไม่เสียเงิน
 *
 *   pnpm --filter @ai-office/server exec tsx src/dev/test-team-page.ts
 */
import { closeDb } from "../db/client.js";
import {
  getAgentChatter,
  getIntegrationHealth,
  getRecentActivity,
  getSpendByDay,
  getTeamStatus,
  getTroubleTasks,
} from "../db/team.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];

async function check(name: string, run: () => Promise<unknown>): Promise<void> {
  try {
    const value = await run();
    const n = Array.isArray(value) ? value.length : 1;
    results.push({ name, ok: true, detail: `คืนมา ${n} รายการ` });
  } catch (error) {
    results.push({ name, ok: false, detail: String(error).slice(0, 160) });
  }
}

async function main(): Promise<void> {
  await check("สถานะทีม", () => getTeamStatus());
  await check("ฟีดความเคลื่อนไหว", () => getRecentActivity(10));
  await check("ห้องแชท", () => getAgentChatter(20));
  await check("งานที่ต้องดู", () => getTroubleTasks(20));
  await check("สถานะการเชื่อมต่อ", () => getIntegrationHealth());
  await check("ค่าใช้จ่ายรายวัน", () => getSpendByDay(14));

  // กราฟต้องมีแท่งครบทุกวันเสมอ วันที่ไม่มีการใช้งานก็ต้องมีแท่งศูนย์
  const days = await getSpendByDay(14).catch(() => []);
  results.push({
    name: "กราฟมีครบ 14 วัน",
    ok: days.length === 14,
    detail: `ได้ ${days.length} วัน`,
  });

  /**
   * ทางหลักสามทางต้องรายงานเสมอแม้ตอนดับ ส่วนทางเสริมโผล่เฉพาะตอนเปิดใช้
   * ถ้าวันหนึ่งทางหลักหายไปจากรายการ แปลว่าคนดูจะไม่รู้ตัวตอน LINE ดับ
   */
  const links = await getIntegrationHealth().catch(() => []);
  const core = links.filter((l) => l.core).map((l) => l.key).sort();
  results.push({
    name: "ทางหลักสามทางอยู่ครบเสมอ",
    ok: core.join(",") === "discord,drive,line",
    detail: core.join(", ") || "ไม่มีเลย",
  });
  results.push({
    name: "ทางเสริมที่ปิดอยู่ไม่โผล่มารบกวน",
    ok: links.every((l) => l.core || l.on),
    detail: links.map((l) => `${l.label}=${l.on ? "ต่อ" : "ปิด"}`).join(" · "),
  });

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${bad} ข้อ`);
  if (bad > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
