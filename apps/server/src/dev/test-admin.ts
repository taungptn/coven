/**
 * ตรวจหน้า dashboard — เน้นด่านตรวจสิทธิ์เป็นหลัก
 *
 * หน้านี้แก้และลบข้อมูลของครูทุกคนได้ ถ้าด่านรั่วคือรั่วทั้งระบบ
 * ใช้ app.inject จึงไม่ต้องเปิดเซิร์ฟเวอร์จริง
 *
 *   ADMIN_PASSWORD=ทดสอบ pnpm --filter @coven/server exec tsx src/dev/test-admin.ts
 */
import { eq, like, sql } from "drizzle-orm";

import { config } from "../config.js";
import { createRecord } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import { eventTags, events, recordKinds, staff, tags, teacherRecords } from "../db/schema.js";
import { clearTemplateCache, getTemplate } from "../db/templates.js";
import { messageTemplates } from "../db/schema.js";
import { buildServer } from "../api/server.js";
import {
  ensureTestKind,
  ensureTestStaff,
  removeTestKind,
  removeTestStaff,
} from "./fixtures.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail: String(detail ?? "").slice(0, 90) });
};

async function main(): Promise<void> {
  if (!config.admin.enabled) {
    console.error("ต้องตั้ง ADMIN_PASSWORD ก่อนรันเทสต์นี้");
    process.exitCode = 1;
    return;
  }

  await db.delete(teacherRecords).where(like(teacherRecords.title, "[ADMIN]%"));
  await db.delete(recordKinds).where(like(recordKinds.name, "[ADMIN]%"));
  await db.delete(events).where(like(events.name, "[ADMIN]%"));
  await db.delete(tags).where(like(tags.name, "[ADMIN]%"));
  await db.delete(messageTemplates).where(eq(messageTemplates.key, "out_of_scope"));
  clearTemplateCache();

  /**
   * ประกอบแอปด้วย buildServer ตัวจริง ไม่ประกอบเองทีละชิ้น
   *
   * เคยประกอบเองแล้วพลาด: ตัวแยก JSON ที่เพิ่มเข้าไปชนกับของ route LINE
   * เทสต์ผ่านหมดเพราะไม่ได้ลงทะเบียน route นั้น แต่ production บูตไม่ขึ้น
   */
  const app = await buildServer();

  // ── ด่านตรวจ: ไม่ล็อกอินต้องเข้าไม่ได้ทุกทาง ───────────────
  const guarded = [
    ["GET", "/api/admin/records"], ["GET", "/api/admin/staff"],
    ["GET", "/api/admin/templates"], ["GET", "/api/admin/summary"],
    ["POST", "/api/admin/records"], ["DELETE", "/api/admin/records/x"],
    ["DELETE", "/api/admin/staff/1/line"], ["PATCH", "/api/admin/templates/ask_name"],
  ] as const;
  let leaked = 0;
  for (const [method, url] of guarded) {
    const r = await app.inject({ method, url });
    if (r.statusCode !== 401) leaked += 1;
  }
  expect("ไม่ล็อกอิน → ทุก route ตอบ 401", leaked === 0, `รั่ว ${leaked} จาก ${guarded.length} route`);

  // ── รหัสผิด ────────────────────────────────────────────────
  const badLogin = await app.inject({
    method: "POST", url: "/api/admin/login",
    payload: { password: "ผิดแน่นอน" },
  });
  expect("รหัสผ่านผิด → 401", badLogin.statusCode === 401, `ได้ ${badLogin.statusCode}`);

  // ── รหัสถูก ────────────────────────────────────────────────
  const login = await app.inject({
    method: "POST", url: "/api/admin/login",
    payload: { password: config.admin.password },
  });
  const cookie = login.headers["set-cookie"];
  expect("รหัสผ่านถูก → ได้คุกกี้",
    login.statusCode === 200 && typeof cookie === "string" && cookie.includes("HttpOnly"),
    typeof cookie === "string" ? cookie.split(";").slice(1).join(";").trim() : "ไม่มีคุกกี้");

  const auth = { cookie: String(cookie).split(";")[0] ?? "" };

  // ── คุกกี้ปลอมต้องใช้ไม่ได้ ────────────────────────────────
  const forged = await app.inject({
    method: "GET", url: "/api/admin/records",
    headers: { cookie: `aioffice_admin=${Date.now() + 999999}.ปลอม` },
  });
  expect("คุกกี้ปลอม → 401", forged.statusCode === 401, `ได้ ${forged.statusCode}`);

  // ── อ่านข้อมูลได้หลังล็อกอิน ───────────────────────────────
  const summary = await app.inject({ method: "GET", url: "/api/admin/summary", headers: auth });
  expect("ล็อกอินแล้วอ่านสรุปได้", summary.statusCode === 200,
    summary.body.slice(0, 70));

  // ── CRUD รายการ ────────────────────────────────────────────
  // ฐานว่าง (CI หรือเครื่องใหม่) ให้สร้างของตั้งต้นเอง แล้วลบทิ้งตอนจบ
  const personFixture = await ensureTestStaff();
  const kindFixture = await ensureTestKind();
  const person = { id: personFixture.id };
  const kind = { id: kindFixture.id };

  const created = await app.inject({
    method: "POST", url: "/api/admin/records", headers: auth,
    payload: {
      staffId: person.id, kindId: kind.id, title: "[ADMIN] เพิ่มด้วยมือ",
      startDate: "2025-11-05", hours: 8,
    },
  });
  const newId = (created.json() as { id?: string }).id ?? "";
  expect("เพิ่มรายการด้วยมือได้", created.statusCode === 201 && newId.length > 0, `ได้ ${created.statusCode}`);

  const [row] = await db.select({ fy: teacherRecords.fiscalYear })
    .from(teacherRecords).where(eq(teacherRecords.id, newId));
  expect("คำนวณปีงบประมาณให้อัตโนมัติ (พ.ย. 2025 → 2569)",
    row?.fy === 2569, String(row?.fy));

  const patched = await app.inject({
    method: "PATCH", url: `/api/admin/records/${newId}`, headers: auth,
    payload: { title: "[ADMIN] แก้ชื่อแล้ว", startDate: "2025-09-30" },
  });
  const [after] = await db.select({ title: teacherRecords.title, fy: teacherRecords.fiscalYear })
    .from(teacherRecords).where(eq(teacherRecords.id, newId));
  expect("แก้ไขรายการได้ และปีงบประมาณขยับตามวันที่",
    patched.statusCode === 200 && after?.title === "[ADMIN] แก้ชื่อแล้ว" && after?.fy === 2568,
    `${after?.title ?? "—"} · ปีงบฯ ${after?.fy ?? "—"}`);

  const removed = await app.inject({
    method: "DELETE", url: `/api/admin/records/${newId}`, headers: auth,
  });
  const left = await db.select({ id: teacherRecords.id })
    .from(teacherRecords).where(eq(teacherRecords.id, newId));
  expect("ลบรายการได้", removed.statusCode === 200 && left.length === 0, `เหลือ ${left.length} แถว`);

  /*
   * ── ลำดับผู้รักษาการแทน ผอ. ────────────────────────────────
   *
   * กุ้บกิ้บใช้ลำดับนี้เลือกผู้ลงนามตอนร่างหนังสือ ลำดับซ้ำกันเมื่อไหร่ก็เท่ากับ
   * ให้มันเลือกเองว่าใครเซ็น — ฐานจึงมี unique index กันไว้ และหน้าเว็บต้องได้
   * ข้อความที่บอกเรื่องลำดับ ไม่ใช่ข้อความเรื่องรหัส ๖ หลักซึ่งเป็นอีก unique หนึ่ง
   */
  const [actorA] = await db.insert(staff)
    .values({ prefix: "นาย", firstName: "[ADMIN]รักษาการหนึ่ง", lastName: "ทดสอบ", isActive: true })
    .returning({ id: staff.id });
  const [actorB] = await db.insert(staff)
    .values({ prefix: "นาย", firstName: "[ADMIN]รักษาการสอง", lastName: "ทดสอบ", isActive: true })
    .returning({ id: staff.id });

  const setOrder = (id: number, actingOrder: string | number) =>
    app.inject({
      method: "PATCH", url: `/api/admin/staff/${id}`, headers: auth,
      payload: {
        firstName: "[ADMIN]รักษาการ", lastName: "ทดสอบ", actingOrder,
      },
    });

  const gotOrder = await setOrder(actorA!.id, 97);
  const [savedA] = await db.select({ order: staff.actingOrder })
    .from(staff).where(eq(staff.id, actorA!.id));
  expect("ตั้งลำดับรักษาการจากหน้าเว็บได้",
    gotOrder.statusCode === 200 && savedA?.order === 97, `ได้ลำดับ ${savedA?.order ?? "—"}`);

  const clash = await setOrder(actorB!.id, 97);
  expect("ลำดับซ้ำกัน → ปฏิเสธพร้อมบอกว่าเป็นเรื่องลำดับ ไม่ใช่เรื่องรหัส",
    clash.statusCode === 409 && clash.body.includes("ลำดับรักษาการ"),
    `${clash.statusCode} · ${clash.body.slice(0, 60)}`);

  const cleared = await setOrder(actorA!.id, "");
  const [emptied] = await db.select({ order: staff.actingOrder })
    .from(staff).where(eq(staff.id, actorA!.id));
  expect("เว้นว่าง = ถอดออกจากลำดับ (ไม่ใช่เก็บเป็นศูนย์)",
    cleared.statusCode === 200 && emptied?.order === null, String(emptied?.order));

  await db.delete(staff).where(like(staff.firstName, "[ADMIN]%"));

  // ── ข้อความตอบกลับ ─────────────────────────────────────────
  const before = await getTemplate("out_of_scope");
  const edit = await app.inject({
    method: "PATCH", url: "/api/admin/templates/out_of_scope", headers: auth,
    payload: { body: "ข้อความใหม่จากหน้าเว็บ" },
  });
  clearTemplateCache();
  const changed = await getTemplate("out_of_scope");
  expect("แก้ข้อความแล้วมีผลทันที ไม่ต้องรีสตาร์ต",
    edit.statusCode === 200 && changed === "ข้อความใหม่จากหน้าเว็บ" && changed !== before,
    changed);

  await app.inject({ method: "DELETE", url: "/api/admin/templates/out_of_scope", headers: auth });
  clearTemplateCache();
  expect("คืนค่าเริ่มต้นได้", (await getTemplate("out_of_scope")) === before, "กลับเป็นค่าเดิม");

  const badKey = await app.inject({
    method: "PATCH", url: "/api/admin/templates/ไม่มีจริง", headers: auth,
    payload: { body: "x" },
  });
  expect("แก้ข้อความที่ไม่มีอยู่ → 404", badKey.statusCode === 404, `ได้ ${badKey.statusCode}`);

  // ── หน้า HTML โหลดได้ และ API เดิมไม่พัง ───────────────────
  const page = await app.inject({ method: "GET", url: "/admin" });
  expect("หน้า /admin โหลดได้",
    page.statusCode === 200 && page.body.includes("Coven"), `ได้ ${page.statusCode}`);

  const tasks = await app.inject({
    method: "POST", url: "/api/tasks",
    headers: { "content-type": "application/json" }, payload: { input: "" },
  });
  expect("POST /api/tasks เดิมยังทำงานปกติ",
    tasks.statusCode === 400 && tasks.body.includes("ข้อมูลไม่ถูกต้อง"), `ได้ ${tasks.statusCode}`);

  /**
   * เบราว์เซอร์ส่ง content-type มากับทุกคำขอที่ผ่านตัวช่วย fetch เดียวกัน
   * รวมถึง DELETE ที่ไม่มี body ซึ่ง Fastify ปฏิเสธด้วย FST_ERR_CTP_EMPTY_JSON_BODY
   *
   * เทสต์เดิมไม่ได้ใส่ header นี้จึงผ่านตลอด ทั้งที่ปุ่มลบทุกปุ่มบนหน้าเว็บพังหมด
   * — ต้องจำลองให้ตรงกับที่เบราว์เซอร์ทำจริง
   */
  const jsonHeaders = { ...auth, "content-type": "application/json" };
  const deleteLikeBrowser = [
    ["ลบรายการผลงาน", "/api/admin/records/00000000-0000-0000-0000-000000000000"],
    ["ปลดบัญชี LINE", "/api/admin/staff/999999/line"],
    ["คืนค่าข้อความ", "/api/admin/templates/out_of_scope"],
    ["ลบชนิดกิจกรรม", "/api/admin/taxonomy/kinds/999999"],
    ["ลบหน่วยงาน", "/api/admin/taxonomy/organizers/999999"],
  ] as const;

  let ctpFailures = 0;
  for (const [, url] of deleteLikeBrowser) {
    const r = await app.inject({ method: "DELETE", url, headers: jsonHeaders });
    // 404/409 = ถึง route แล้ว ถือว่าผ่าน · 400 FST_ERR_CTP = ตายก่อนถึง route
    if (r.statusCode === 400 && r.body.includes("FST_ERR_CTP")) ctpFailures += 1;
  }
  expect(
    "DELETE พร้อม content-type แบบเบราว์เซอร์ → ไม่ถูกปฏิเสธก่อนถึง route",
    ctpFailures === 0,
    `พังก่อนถึง route ${ctpFailures} จาก ${deleteLikeBrowser.length} เส้นทาง`,
  );

  // ลบของจริงที่ไม่มีใครใช้ ต้องสำเร็จ
  const spareKind = await app.inject({
    method: "POST", url: "/api/admin/kinds", headers: auth,
    payload: { recordType: "development", name: "[ADMIN] ชนิดชั่วคราว" },
  });
  const spareId = (spareKind.json() as { id?: number }).id;
  if (spareId === undefined) {
    expect("เพิ่มชนิดชั่วคราวได้", false, `POST ได้ ${spareKind.statusCode}: ${spareKind.body.slice(0, 60)}`);
  } else {
    const dropped = await app.inject({
      method: "DELETE", url: `/api/admin/taxonomy/kinds/${spareId}`, headers: jsonHeaders,
    });
    expect("ลบชนิดที่ไม่มีใครใช้ได้จริง", dropped.statusCode === 200, `ได้ ${dropped.statusCode}`);
  }

  // ── แฮชแท็กของงาน ──────────────────────────────────────────
  const [madeEvent] = await db
    .insert(events).values({ name: "[ADMIN] งานทดสอบแท็ก" })
    .returning({ id: events.id });
  const eventId = madeEvent!.id;

  const taxonomyOf = async (): Promise<{
    events: Array<{ id: number; name: string; tags: string[] }>;
    tags: Array<{ id: number; name: string; useCount: number }>;
  }> => (await app.inject({ method: "GET", url: "/api/admin/taxonomy", headers: auth })).json();

  // ใส่ทั้งแบบมี # และไม่มี — ต้องได้แท็กเดียวกัน และตัวซ้ำต่างตัวพิมพ์ต้องยุบเป็นตัวเดียว
  const tagged = await app.inject({
    method: "PATCH", url: `/api/admin/taxonomy/events/${eventId}`, headers: auth,
    payload: { name: "[ADMIN] งานทดสอบแท็ก", tags: ["#[ADMIN]ภาษา", "[ADMIN]ภาษา", "[ADMIN]เทคโนโลยี"] },
  });
  expect("ติดแท็กให้งานได้", tagged.statusCode === 200, `ได้ ${tagged.statusCode}`);

  const afterTag = (await taxonomyOf()).events.find((e) => e.id === eventId);
  expect("แท็กซ้ำ (มี # กับไม่มี #) ยุบเป็นตัวเดียว",
    afterTag?.tags.length === 2,
    JSON.stringify(afterTag?.tags));
  expect("เก็บชื่อแท็กโดยไม่มี # นำหน้า",
    (afterTag?.tags ?? []).every((t) => !t.startsWith("#")),
    JSON.stringify(afterTag?.tags));

  // ส่งรายการที่สั้นลง = ถอดแท็กที่หายไปออก ไม่ใช่เพิ่มทับ
  await app.inject({
    method: "PATCH", url: `/api/admin/taxonomy/events/${eventId}`, headers: auth,
    payload: { name: "[ADMIN] งานทดสอบแท็ก", tags: ["[ADMIN]ภาษา"] },
  });
  const afterTrim = (await taxonomyOf()).events.find((e) => e.id === eventId);
  expect("ส่งแท็กชุดใหม่แล้วตัวที่ไม่อยู่ในชุดถูกถอดออก",
    afterTrim?.tags.length === 1 && afterTrim.tags[0] === "[ADMIN]ภาษา",
    JSON.stringify(afterTrim?.tags));

  // แก้ชื่องานโดยไม่ส่ง tags มาด้วย ต้องไม่ทำให้แท็กหาย
  await app.inject({
    method: "PATCH", url: `/api/admin/taxonomy/events/${eventId}`, headers: auth,
    payload: { name: "[ADMIN] งานทดสอบแท็ก (แก้ชื่อ)" },
  });
  const afterRename = (await taxonomyOf()).events.find((e) => e.id === eventId);
  expect("แก้ชื่องานอย่างเดียวแล้วแท็กยังอยู่",
    afterRename?.tags.length === 1, JSON.stringify(afterRename?.tags));

  const orphanTag = (await taxonomyOf()).tags.find((t) => t.name === "[ADMIN]เทคโนโลยี");
  expect("แท็กที่ถูกถอดยังอยู่ในบัญชีคำ แต่นับเป็น 0 งาน",
    orphanTag?.useCount === 0, JSON.stringify(orphanTag));

  // ลบแท็กแล้วงานต้องยังอยู่ แค่หลุดแท็ก
  const liveTag = (await taxonomyOf()).tags.find((t) => t.name === "[ADMIN]ภาษา");
  const tagDropped = await app.inject({
    method: "DELETE", url: `/api/admin/taxonomy/tags/${liveTag?.id}`, headers: jsonHeaders,
  });
  const afterTagDrop = (await taxonomyOf()).events.find((e) => e.id === eventId);
  expect("ลบแท็กแล้วงานยังอยู่ แค่หลุดแท็ก",
    tagDropped.statusCode === 200 && afterTagDrop !== undefined && afterTagDrop.tags.length === 0,
    `ลบได้ ${tagDropped.statusCode} · เหลือแท็ก ${JSON.stringify(afterTagDrop?.tags)}`);

  const leftovers = await db.select({ id: eventTags.tagId })
    .from(eventTags).where(eq(eventTags.eventId, eventId));
  expect("ไม่มีแถวผูกแท็กค้างในฐานข้อมูล", leftovers.length === 0, `เหลือ ${leftovers.length} แถว`);

  // ── แฮชแท็กของรายการผลงาน ─────────────────────────────────
  const [tagKind] = await db
    .insert(recordKinds)
    .values({ recordType: "development", name: "[ADMIN] ชนิดสำหรับแท็ก" })
    .returning({ id: recordKinds.id });
  const [somebody] = await db.select({ id: staff.id }).from(staff).limit(1);

  const madeRecord = await app.inject({
    method: "POST", url: "/api/admin/records", headers: auth,
    payload: {
      staffId: somebody!.id, kindId: tagKind!.id, title: "[ADMIN] รายการติดแท็ก",
      startDate: "2026-03-01", tags: ["#[ADMIN]ภาษา", "[ADMIN]ศิลปะ"],
    },
  });
  const recordId = (madeRecord.json() as { id?: string }).id;
  expect("เพิ่มรายการพร้อมแท็กได้", madeRecord.statusCode === 201 && Boolean(recordId),
    `ได้ ${madeRecord.statusCode}`);

  const listOf = async (search?: string): Promise<Array<{
    id: string; title: string; tags: string[]; eventTags: string[];
  }>> => (await app.inject({
    method: "GET", headers: auth,
    url: "/api/admin/records" + (search ? `?search=${encodeURIComponent(search)}` : ""),
  })).json();

  const withTags = (await listOf()).find((r) => r.id === recordId);
  expect("รายการคืนแท็กของตัวเองกลับมา",
    withTags?.tags.length === 2, JSON.stringify(withTags?.tags));

  // ค้นด้วย #แท็ก ต้องเจอ — คนจะพิมพ์แบบมี # แน่นอน
  const found = await listOf("#[ADMIN]ศิลปะ");
  expect("ค้นด้วย #แท็ก ในช่องค้นหาแล้วเจอ",
    found.some((r) => r.id === recordId), `เจอ ${found.length} รายการ`);

  // แก้รายการโดยไม่ส่ง tags มา ต้องไม่ทำให้แท็กหาย
  await app.inject({
    method: "PATCH", url: `/api/admin/records/${recordId}`, headers: auth,
    payload: { title: "[ADMIN] รายการติดแท็ก (แก้ชื่อ)" },
  });
  const afterEdit = (await listOf()).find((r) => r.id === recordId);
  expect("แก้รายการโดยไม่ส่งแท็กมา แท็กต้องยังอยู่",
    afterEdit?.tags.length === 2, JSON.stringify(afterEdit?.tags));

  // ส่ง [] = ถอดแท็กออกทั้งหมด
  await app.inject({
    method: "PATCH", url: `/api/admin/records/${recordId}`, headers: auth,
    payload: { tags: [] },
  });
  const afterClear = (await listOf()).find((r) => r.id === recordId);
  expect("ส่งแท็กเป็นรายการว่าง = ถอดออกทั้งหมด",
    afterClear?.tags.length === 0, JSON.stringify(afterClear?.tags));

  // แท็กที่ตกทอดจากงาน ต้องแยกจากแท็กของรายการเอง
  const [inheritEvent] = await db
    .insert(events).values({ name: "[ADMIN] งานที่ให้แท็กตกทอด" })
    .returning({ id: events.id });
  await app.inject({
    method: "PATCH", url: `/api/admin/taxonomy/events/${inheritEvent!.id}`, headers: auth,
    payload: { name: "[ADMIN] งานที่ให้แท็กตกทอด", tags: ["[ADMIN]ตกทอด"] },
  });
  await db.update(teacherRecords)
    .set({ eventId: inheritEvent!.id })
    .where(eq(teacherRecords.id, recordId!));

  const inherited = (await listOf()).find((r) => r.id === recordId);
  expect("แท็กจากงานมาอยู่ใน eventTags ไม่ปนกับแท็กของรายการ",
    inherited?.tags.length === 0 && inherited.eventTags.length === 1,
    `ของตัวเอง ${JSON.stringify(inherited?.tags)} · จากงาน ${JSON.stringify(inherited?.eventTags)}`);

  const viewRows = await db.execute(sql`
    select tags from v_self_development where id = ${recordId}`);
  expect("view ทำรายงานรวมแท็กที่ตกทอดจากงานมาให้ด้วย",
    JSON.stringify((viewRows.rows[0] as { tags?: string[] })?.tags) === '["[ADMIN]ตกทอด"]',
    JSON.stringify((viewRows.rows[0] as { tags?: string[] })?.tags));

  const tagCounts = (await app.inject({
    method: "GET", url: "/api/admin/tags", headers: auth,
  })).json() as Array<{ name: string; eventCount: number; recordCount: number }>;
  const counted = tagCounts.find((t) => t.name === "[ADMIN]ตกทอด");
  expect("นับจำนวนงานกับรายการแยกกัน ไม่คูณกัน",
    counted?.eventCount === 1 && counted.recordCount === 0, JSON.stringify(counted));

  const out = await app.inject({ method: "POST", url: "/api/admin/logout", headers: auth });
  expect("ออกจากระบบแล้วคุกกี้ถูกล้าง",
    String(out.headers["set-cookie"]).includes("Max-Age=0"), "Max-Age=0");

  await db.delete(teacherRecords).where(like(teacherRecords.title, "[ADMIN]%"));
  await db.delete(recordKinds).where(like(recordKinds.name, "[ADMIN]%"));
  await db.delete(events).where(like(events.name, "[ADMIN]%"));
  await db.delete(tags).where(like(tags.name, "[ADMIN]%"));
  await removeTestKind(kindFixture);
  await removeTestStaff(personFixture);
  await app.close();

  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e: unknown) => { console.error(e); process.exitCode = 1; })
  .finally(() => closeDb());
