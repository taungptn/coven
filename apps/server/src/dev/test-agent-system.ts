/**
 * ตรวจรากฐานของทีมเอเจ้นท์ โดยไม่เรียกโมเดล ไม่เสียเงิน
 *
 * สี่อย่างที่ผิดแล้วรู้ตัวช้ามาก เพราะไม่มี error ให้เห็น มีแต่ผลลัพธ์ที่แปลกไป:
 *   งานลูกไม่ถูกนับเข้ากลุ่มเดียวกับแม่ (เพดานค่าใช้จ่ายจึงไม่มีผล)
 *   กระดานงานของงานชิ้นอื่นรั่วเข้ามา
 *   ประวัติบทสนทนาของเอเจ้นท์ตัวอื่นถูก replay ในนามของตัวเอง
 *   ตารางเส้นทางชี้ไปหา agent ที่ไม่มีอยู่จริง
 *
 * สร้างข้อมูลทดสอบแล้วลบทิ้งเสมอ (ลบตัวแม่ ลูกกับกระดานหายตาม cascade)
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-agent-system.ts
 */
import { rm } from "node:fs/promises";

import { eq } from "drizzle-orm";

import { requireAgent } from "../agents/registry.js";
import { buildMessages, splitHistory } from "../agents/runtime.js";
import { currentPeriod, summarizeByStaff } from "../db/admin.js";
import { closeDb, db } from "../db/client.js";
import {
  addNote,
  approveNote,
  attachableNotes,
  deleteNote,
  listNotes,
  renderNotes,
} from "../db/memory.js";
import {
  cancelTask,
  isCancelled,
  listPendingTasks,
  createTask,
  deleteTask,
  getConversationHistory,
  markTaskDone,
} from "../db/repo.js";
import {
  explicitRoute,
  listRoutes,
  resetRoute,
  resolveAgentForChannel,
  setRoute,
} from "../db/routes.js";
import {
  addBoardNote,
  getGroupBudget,
  getWorkGroup,
  listBoardNotes,
  renderBoard,
  setGroupBudget,
} from "../db/work.js";
import {
  addProjectNote,
  closeProject,
  ensureProject,
  getProject,
  listProjectNotes,
  renderProjectNotes,
  setProjectSwitch,
} from "../db/projects.js";
import {
  listOutputFiles,
  outputDirOf,
  storeOutputFile,
  taskStorageDir,
} from "../storage/files.js";
import { projects } from "../db/schema.js";
import { ensureTestStaff, removeTestStaff } from "./fixtures.js";
import { buildToolsForAgent } from "../tools/registry.js";
import { makeWriteBoardNote } from "../tools/impl/write-board-note.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail });
};

const THREAD = `test-thread-${Date.now()}`;
/** ห้อง — ใช้ทั้งทดสอบเส้นทาง และทดสอบว่าห้องไม่มีกล่องโปรเจกต์ (ต่างจาก THREAD ตรงนั้น) */
const ROOM = `test-room-${Date.now()}`;

async function main(): Promise<void> {
  // ── กลุ่มงาน ────────────────────────────────────────────────────
  const parent = await createTask({
    source: "cli",
    sourceRef: THREAD,
    agentId: "fodfod",
    input: "ทดสอบงานแม่",
  });
  expect(
    "งานแม่ชี้หาตัวเองเป็นต้นกลุ่ม",
    parent.rootTaskId === parent.id,
    `root=${parent.rootTaskId?.slice(0, 8)} id=${parent.id.slice(0, 8)}`,
  );
  expect("งานแม่เป็นขั้นที่ ๑", parent.stageNo === 1, `stageNo=${parent.stageNo}`);

  const child = await createTask({
    source: "cli",
    sourceRef: THREAD,
    parentTaskId: parent.id,
    agentId: "gubgib",
    input: "ทดสอบงานลูก",
    stage: "ร่างหนังสือ",
  });
  expect(
    "งานลูกอยู่กลุ่มเดียวกับแม่",
    child.rootTaskId === parent.id,
    `root=${child.rootTaskId?.slice(0, 8)}`,
  );
  expect("งานลูกเป็นขั้นที่ ๒", child.stageNo === 2, `stageNo=${child.stageNo}`);

  const grandchild = await createTask({
    source: "cli",
    sourceRef: THREAD,
    parentTaskId: child.id,
    agentId: "fodfod",
    input: "ทดสอบหลาน",
    stage: "ปรึกษา",
  });
  expect(
    "หลานยังนับเข้ากลุ่มเดียวกัน ไม่ตั้งกลุ่มใหม่",
    grandchild.rootTaskId === parent.id,
    `root=${grandchild.rootTaskId?.slice(0, 8)}`,
  );

  const stages = await getWorkGroup(parent.id);
  expect(
    "เห็นทุกขั้นของงานชิ้นนี้ เรียงตามลำดับ",
    stages.length === 3 && stages[0]?.taskId === parent.id,
    stages.map((s) => `${s.stageNo}:${s.stage ?? "-"}`).join(" → "),
  );

  // ── เพดานค่าใช้จ่าย ─────────────────────────────────────────────
  await setGroupBudget(parent.id, 0.25);
  expect(
    "ตั้งเพดานเฉพาะงานชิ้นนี้ได้",
    (await getGroupBudget(parent.id)) === 0.25,
    `$${await getGroupBudget(parent.id)}`,
  );
  await setGroupBudget(parent.id, null);
  expect(
    "ล้างเพดานแล้วกลับไปใช้ค่ากลาง",
    (await getGroupBudget(parent.id)) === null,
    "null = ใช้ AGENT_JOB_BUDGET_USD",
  );

  // ── กระดานงาน ──────────────────────────────────────────────────
  await addBoardNote({
    rootTaskId: parent.id,
    taskId: parent.id,
    agentId: "fodfod",
    kind: "brief",
    title: "สั่งงานกุ้บกิ้บ",
    body: "ร่างหนังสือเชิญประชุม",
  });

  const other = await createTask({
    source: "cli",
    agentId: "fodfod",
    input: "งานชิ้นอื่นที่ไม่เกี่ยวกัน",
  });
  await addBoardNote({
    rootTaskId: other.id,
    taskId: other.id,
    agentId: "fodfod",
    kind: "note",
    title: "ของงานอื่น",
    body: "ต้องไม่โผล่ในกระดานของงานแรก",
  });

  const notes = await listBoardNotes(parent.id);
  expect(
    "กระดานผูกกับงานชิ้นเดียว ไม่รั่วข้ามงาน",
    notes.length === 1 && notes[0]?.title === "สั่งงานกุ้บกิ้บ",
    `มี ${notes.length} โน้ต`,
  );

  const rendered = renderBoard(notes, (id) => requireAgent(id).name) ?? "";
  expect(
    "กระดานที่แนบเข้า context บอกว่าใครเขียน",
    rendered.includes("โฟ้ดโฟ้ด") && rendered.includes("ร่างหนังสือเชิญประชุม"),
    rendered.split("\n")[2] ?? "",
  );

  // ── ประวัติบทสนทนาแยกตามเอเจ้นท์ ────────────────────────────────
  await markTaskDone(parent.id, "คำตอบของโฟ้ดโฟ้ด");
  await markTaskDone(child.id, "ร่างของกุ้บกิ้บ");

  const forDocWriter = await getConversationHistory(
    THREAD,
    grandchild.id,
    10,
    "gubgib",
  );
  expect(
    "ประวัติกรองด้วย agentId — ไม่เอาคำพูดของตัวอื่นมาเป็นของตัวเอง",
    forDocWriter.length === 1 && forDocWriter[0]?.result === "ร่างของกุ้บกิ้บ",
    `ได้ ${forDocWriter.length} เทิร์น`,
  );

  const unfiltered = await getConversationHistory(THREAD, grandchild.id, 10);
  expect(
    "ไม่กรองยังได้ของทุกตัวเหมือนเดิม (ไม่ได้เปลี่ยนพฤติกรรมผู้เรียกอื่น)",
    unfiltered.length === 2,
    `ได้ ${unfiltered.length} เทิร์น`,
  );

  /*
   * ประวัติร่วมในเธรด — worker ส่งของทุกตัวมา แล้ว runtime แยกเอง
   *
   * หลักเดิมที่ต้องไม่หลุด: คำตอบของตัวอื่นห้ามไปอยู่ในบท assistant ของตัวเอง
   * ที่เปลี่ยนคือของตัวอื่นไม่ถูกทิ้ง — กลายเป็นบริบทที่ติดป้ายว่าใครพูด
   */
  const asGubgib = { ...child, input: "แก้วันที่เป็น ๑๒ ต.ค." };
  const turns = buildMessages(
    asGubgib,
    [],
    [],
    unfiltered,
    undefined,
    (id) => requireAgent(id).name,
  );
  const assistantText = turns
    .filter((turn) => turn.role === "assistant")
    .map((turn) => JSON.stringify(turn.content))
    .join(" ");
  const lastUser = JSON.stringify(turns.at(-1)?.content ?? "");
  expect(
    "ประวัติร่วม: บท assistant มีแต่คำพูดของตัวเอง",
    assistantText.includes("ร่างของกุ้บกิ้บ") && !assistantText.includes("คำตอบของโฟ้ดโฟ้ด"),
    assistantText.slice(0, 60),
  );
  expect(
    "ประวัติร่วม: ของเพื่อนอยู่ในบริบทติดป้ายชื่อ ไม่ถูกทิ้ง",
    lastUser.includes("คำตอบของโฟ้ดโฟ้ด") &&
      lastUser.includes("โฟ้ดโฟ้ดตอบ") &&
      lastUser.includes("ไม่ใช่ของคุณ"),
    lastUser.slice(0, 80),
  );
  expect(
    "ประวัติร่วม: โจทย์ของงานนี้อยู่ท้ายสุด ต่อจากบริบทของเพื่อน",
    lastUser.indexOf("แก้วันที่เป็น") > lastUser.indexOf("คำตอบของโฟ้ดโฟ้ด"),
    "ลำดับ: บริบทเพื่อน → โจทย์",
  );

  const { own, team } = splitHistory(
    [{ input: "เก่า", result: "ไม่มีป้าย" }],
    "gubgib",
  );
  expect(
    "ประวัติที่ไม่มี agentId ถือเป็นของตัวเอง (สคริปต์เก่าส่งมาแบบนั้น)",
    own.length === 1 && team.length === 0,
    `own=${own.length} team=${team.length}`,
  );

  // ── ตารางเส้นทาง ห้อง → เอเจ้นท์ ────────────────────────────────
  expect(
    "ห้องที่ไม่มีในตาราง ตกมาที่โฟ้ดโฟ้ดเหมือนเดิม",
    (await resolveAgentForChannel(ROOM)) === "fodfod",
    "ค่าตั้งต้นไม่เปลี่ยน",
  );

  await setRoute(ROOM, "gubgib", "ห้องทดสอบ");
  expect(
    "แก้เส้นทางแล้วมีผลทันที",
    (await resolveAgentForChannel(ROOM)) === "gubgib",
    "ห้องทดสอบ → กุ้บกิ้บ",
  );

  await setRoute(ROOM, "agent-ที่ไม่มีจริง", "ห้องทดสอบ");
  expect(
    "เส้นทางที่ชี้ไปหา agent ที่ไม่มีจริง ถอยกลับแทนที่จะพังตอน worker หยิบงาน",
    (await resolveAgentForChannel(ROOM)) === "fodfod",
    "ถอยกลับค่าตั้งต้น",
  );

  const routes = await listRoutes();
  expect(
    "หน้าจัดการเห็นทั้งห้องตั้งต้นและห้องที่เพิ่มเอง",
    routes.some((row) => row.channelId === ROOM && !row.isDefault),
    `${routes.length} เส้นทาง`,
  );

  await resetRoute(ROOM);
  expect(
    "คืนค่าเดิม = ลบแถวทิ้ง",
    (await resolveAgentForChannel(ROOM)) === "fodfod" &&
      !(await listRoutes()).some((row) => row.channelId === ROOM),
    "หายจากตารางแล้ว",
  );

  /*
   * เธรดตั้งเส้นทางของตัวเองได้ — `/แยก กุ้บกิ้บ ...` สั่งผู้เชี่ยวชาญตรงโดยไม่ผ่านโฟ้ดโฟ้ด
   *
   * ตัวที่ทำให้ถูกคือ explicitRoute ซึ่ง **ไม่ถอยไปค่าตั้งต้น** ถ้าใช้
   * resolveAgentForChannel กับ id ของเธรดแทน เธรดที่ไม่ได้ตั้งเส้นทางจะได้
   * DEFAULT_AGENT_ID ทุกครั้ง กลืนเส้นทางที่ผู้ดูแลตั้งไว้ให้ห้องแม่ทิ้งเงียบ ๆ
   */
  await setRoute(ROOM, "gubgib", "ห้องทดสอบ");
  expect(
    "เธรดที่ยังไม่ได้ตั้งเส้นทาง ถอยไปใช้ของห้องแม่ ไม่ใช่ค่าตั้งต้น",
    (await explicitRoute(THREAD)) === undefined &&
      (await resolveAgentForChannel(ROOM)) === "gubgib",
    "ใช้ของห้องแม่",
  );

  await setRoute(THREAD, "fodfod", "เธรดทดสอบ");
  expect(
    "เธรดที่ตั้งเส้นทางเอง ชนะเส้นทางของห้องแม่",
    (await explicitRoute(THREAD)) === "fodfod" &&
      (await resolveAgentForChannel(ROOM)) === "gubgib",
    "เธรด → โฟ้ดโฟ้ด · ห้องแม่ → กุ้บกิ้บ",
  );

  await resetRoute(THREAD);
  await resetRoute(ROOM);
  expect(
    "ลบเส้นทางของเธรดแล้วกลับไปใช้ของห้องแม่",
    (await explicitRoute(THREAD)) === undefined,
    "เก็บกวาดครบ",
  );

  // ── สิทธิ์เครื่องมือ ─────────────────────────────────────────────
  const ctx = {
    task: grandchild,
    onToolCall: () => undefined,
  };
  const fodfodTools = await buildToolsForAgent(
    requireAgent("fodfod").allowedTools,
    ctx,
  );
  const names = fodfodTools.map((tool) => tool.name);
  expect(
    "โฟ้ดโฟ้ดได้ ask_agent กับ write_board_note",
    names.includes("ask_agent") && names.includes("write_board_note"),
    names.join(", "),
  );

  const moodsanTools = await buildToolsForAgent(
    requireAgent("moodsan").allowedTools,
    ctx,
  );
  const moodsanNames = moodsanTools.map((tool) => tool.name);
  expect(
    "น้องมุดสังยังไม่ได้เครื่องมือใหม่สักตัว",
    !moodsanNames.includes("ask_agent") &&
      !moodsanNames.includes("write_board_note"),
    moodsanNames.join(", "),
  );
  /*
   * ทะเบียนบุคลากรคือข้อมูลของครูทุกคน มุดสังคุยกับครูทุกคนทาง LINE
   * ถ้าค้นได้ ครูจะถามข้อมูลของเพื่อนผ่านมันได้ทันที — กฎข้อ ๔ ของ CLAUDE.md
   */
  expect(
    "โฟ้ดโฟ้ดค้นทะเบียนบุคลากรได้ แต่น้องมุดสังห้ามค้น",
    names.includes("find_staff") && !moodsanNames.includes("find_staff"),
    `fodfod=${names.includes("find_staff")} moodsan=${moodsanNames.includes("find_staff")}`,
  );

  // ── ความจำรายตัว ───────────────────────────────────────────────
  const pendingNote = await addNote({
    agentId: "gubgib",
    title: "สำนวนที่ผู้อำนวยการชอบ",
    body: "ขึ้นต้นด้วย 'ด้วยโรงเรียน...' ไม่ใช้ 'เนื่องด้วย'",
    sourceTaskId: child.id,
  });
  expect(
    "โน้ตที่เอเจ้นท์จดเองเริ่มที่สถานะรออนุมัติ",
    pendingNote.status === "pending",
    pendingNote.status,
  );
  expect(
    "โน้ตที่ยังไม่อนุมัติ ไม่ถูกแนบเข้างาน",
    (await attachableNotes("gubgib")).every(
      (note) => note.id !== pendingNote.id,
    ),
    "ยังไม่ถึงมือโมเดล",
  );

  await approveNote(pendingNote.id);
  const attached = await attachableNotes("gubgib");
  expect(
    "อนุมัติแล้วถูกแนบ",
    attached.some((note) => note.id === pendingNote.id),
    `แนบ ${attached.length} ข้อ`,
  );
  expect(
    "ความจำของตัวอื่นไม่รั่วข้ามตัว",
    (await attachableNotes("fodfod")).every(
      (note) => note.id !== pendingNote.id,
    ),
    "โฟ้ดโฟ้ดไม่เห็นของกุ้บกิ้บ",
  );
  expect(
    "น้องมุดสังไม่มีความจำถาวร (ปิดไว้ในไฟล์นิยาม)",
    requireAgent("moodsan").memory === false,
    "memory: false",
  );

  const replacement = await addNote({
    agentId: "gubgib",
    title: "สำนวนที่ผู้อำนวยการชอบ (ฉบับปรับปรุง)",
    body: "ขึ้นต้นด้วย 'ด้วยโรงเรียน...' และลงท้ายด้วย 'จึงเรียนมาเพื่อโปรดพิจารณา'",
    replacesId: pendingNote.id,
  });
  await approveNote(replacement.id);
  const afterReplace = await listNotes("gubgib");
  expect(
    "โน้ตที่ถูกเขียนทับเข้ากรุตอนอนุมัติตัวใหม่ ไม่ถูกลบทิ้ง",
    afterReplace.find((note) => note.id === pendingNote.id)?.status ===
      "archived",
    "archived (ยังอยู่ในตาราง)",
  );
  expect(
    "โน้ตที่เข้ากรุแล้วไม่ถูกแนบอีก",
    (await attachableNotes("gubgib")).every(
      (note) => note.id !== pendingNote.id,
    ),
    "เหลือเฉพาะฉบับปรับปรุง",
  );
  const rendered2 = renderNotes(await attachableNotes("gubgib"));
  expect(
    "ข้อความที่แนบมีรหัสให้อ้างตอนเขียนทับ",
    rendered2.includes(replacement.id.slice(0, 8)),
    rendered2.slice(0, 60).replace(/\n/g, " "),
  );

  for (const note of afterReplace) await deleteNote(note.id);

  // ── เครื่องมือค้นฐานข้อมูลผลงาน ──────────────────────────────────
  const fodfodAll = requireAgent("fodfod").allowedTools;
  expect(
    "โฟ้ดโฟ้ดค้นฐานข้อมูลผลงานได้",
    fodfodAll.includes("search_records"),
    fodfodAll.join(", "),
  );
  expect(
    "น้องมุดสังค้นข้ามครูไม่ได้",
    !requireAgent("moodsan").allowedTools.includes("search_records"),
    "ไม่มีในรายการสิทธิ์",
  );

  // ต้องมีบุคลากรอย่างน้อยหนึ่งคนถึงจะพิสูจน์ได้ว่า "คนที่ไม่มีรายงานก็ต้องอยู่ในคำตอบ"
  const person = await ensureTestStaff();
  const byStaff = await summarizeByStaff({ fiscalYear: currentPeriod().fiscalYear });
  expect(
    "สรุปรายคนนับครูที่ยังไม่มีรายงานด้วย (ไม่ใช่หายไปจากคำตอบ)",
    byStaff.length > 0 && byStaff.every((row) => typeof row.records === "number"),
    `${byStaff.length} คน · ยังไม่มีรายงาน ${byStaff.filter((r) => r.records === 0).length} คน`,
  );

  // ── โปรเจกต์ = กล่องที่ปิดได้ ────────────────────────────────────
  await ensureProject(THREAD, "เธรดทดสอบ");
  await addProjectNote({
    sourceRef: THREAD,
    agentId: "fodfod",
    taskId: parent.id,
    title: "ผู้ใช้ไม่เอาแบบทางการมาก",
    body: "ให้เขียนสั้น ตรงประเด็น",
  });

  const open = await getProject(THREAD);
  const openNotes = await listProjectNotes(THREAD);
  expect(
    "กล่องเกิดเองจากเธรด ไม่ต้องกดสร้าง",
    open?.status === "open" && openNotes.length === 1,
    `status=${open?.status} · ${openNotes.length} บันทึก`,
  );
  const openContext =
    renderProjectNotes(open!, openNotes, (id) => requireAgent(id).name) ?? "";
  expect(
    "บันทึกของกล่องแนบเข้า context ได้ตอนกล่องเปิด",
    openContext.includes("ให้เขียนสั้น"),
    "แนบแล้ว",
  );
  /*
   * ชื่อเธรดคือสิ่งที่ผู้ใช้พิมพ์ตอน /แยก — เป็นบริบทที่คนคิดว่าบอกไปแล้ว
   * เธรดที่เพิ่งแตกยังไม่มีบันทึกสักข้อ ถ้าไม่ส่งชื่อเรื่องไปด้วยจะเหลือแค่ข้อความสั้น ๆ
   * ที่ผู้ใช้พิมพ์ต่อ ("113 ศุภิสิทธ์") ซึ่งเอเจ้นท์ตีความไม่ออกแล้วต้องถามกลับ
   */
  expect(
    "ชื่อเรื่องของเธรดถูกส่งไปด้วย แม้ยังไม่มีบันทึกสักข้อ",
    openContext.includes("เธรดทดสอบ") &&
      (renderProjectNotes(open!, [], () => "x") ?? "").includes("เธรดทดสอบ"),
    "ส่งชื่อเรื่องไปด้วย",
  );

  await setProjectSwitch(THREAD, { ignoreKnowledge: true, autoApprove: true });
  const switched = await getProject(THREAD);
  expect(
    "สวิตช์ \"อย่าเอาความรู้เดิมมาใช้\" กับ \"จำไว้เลย\" เก็บค่าได้",
    switched?.ignoreKnowledge === true && switched?.autoApprove === true,
    `ignore=${switched?.ignoreKnowledge} auto=${switched?.autoApprove}`,
  );

  await closeProject(THREAD);
  const closed = await getProject(THREAD);
  expect(
    "ปิดกล่องแล้วบันทึกยังอยู่ ไม่ได้ถูกลบ (แค่หยุดแนบ)",
    closed?.status === "closed" && (await listProjectNotes(THREAD)).length === 1,
    "ยังอยู่ครบ",
  );

  /*
   * ── ห้องแชทไม่ใช่โปรเจกต์ ──────────────────────────────────────
   *
   * ห้องมีแต่ประวัติล่าสุดที่หลุดไปเองเรื่อย ๆ ถ้าจดบันทึกโปรเจกต์ลงห้องได้
   * โน้ตจะพอกไปไม่มีที่สิ้นสุด เพราะไม่มีจังหวะไหนที่คนจะพิมพ์ /ปิด ให้ห้องแชทตัวเอง
   * ตัวแยกคือ "มีแถวกล่องอยู่ไหม" ซึ่ง handlers.ts สร้างให้เฉพาะตอนอยู่ในเธรด
   */
  const roomTask = await createTask({
    source: "discord",
    sourceRef: ROOM,
    agentId: "fodfod",
    input: "ทดสอบจดบันทึกจากห้องแชท",
  });
  /*
   * เรียกตัวเครื่องมือตรง ๆ ไม่ผ่าน registry — ที่ตรวจคือความหมายของ scope ไม่ใช่สิทธิ์
   * พารามิเตอร์ตัวที่สองเป็นบริบทของ SDK ที่ tool นี้ไม่ได้ใช้ จึงส่งของหลอกไป
   */
  const noRunCtx = {} as Parameters<
    ReturnType<typeof makeWriteBoardNote>["run"]
  >[1];
  const noteTool = makeWriteBoardNote({
    task: roomTask,
    onToolCall: () => undefined,
  });
  const inRoom = String(
    await noteTool.run({ title: "ทดสอบ", body: "ทดสอบ", scope: "โปรเจกต์" }, noRunCtx),
  );
  expect(
    "จดบันทึกโปรเจกต์จากห้องแชทไม่ได้ และบอกทางออกให้",
    inRoom.includes("ห้องแชท") && inRoom.includes("/แยก"),
    inRoom.slice(0, 80),
  );

  const inThreadTool = makeWriteBoardNote({
    task: { ...roomTask, sourceRef: THREAD },
    onToolCall: () => undefined,
  });
  const inClosed = String(
    await inThreadTool.run({ title: "ทดสอบ", body: "ทดสอบ", scope: "โปรเจกต์" }, noRunCtx),
  );
  expect(
    "เธรดที่ปิดกล่องแล้ว จดเพิ่มไม่ได้ (คนละข้อความกับห้องแชท)",
    inClosed.includes("ปิดไปแล้ว"),
    inClosed.slice(0, 80),
  );
  await deleteTask(roomTask.id);

  /*
   * ── รวมข้อความที่พิมพ์ติด ๆ กันเป็นงานเดียว ─────────────────────
   *
   * คนสั่งงานพิมพ์เป็นชุด (พิมพ์ → ลากไฟล์มาวาง → พิมพ์ต่อ) ถ้าสร้างงานตั้งแต่
   * ข้อความแรก จะจ่ายค่าโมเดลไปกับข้อมูลครึ่งเดียวแล้วได้ไฟล์ที่ใช้ไม่ได้
   *
   * ตั้งเวลารอสั้น ๆ ผ่าน env เพื่อให้เทสต์จบเร็ว — ค่าจริงอยู่ที่ discord/inbox.ts
   */
  process.env.DISCORD_BURST_MS = "60";
  const inbox = await import("../discord/inbox.js");
  const collected: number[] = [];
  inbox.setBurstHandler(async (messages) => {
    collected.push(messages.length);
  });

  const fakeMessage = (text: string, files = 0) =>
    ({
      content: text,
      author: { id: "owner" },
      // ต้องมี isThread กับ parentId เหมือนของจริง — inbox ใช้หาว่าใครควรขึ้นจุดสามจุด
      channel: {
        id: "burst-test",
        parentId: null,
        isThread: () => false,
        sendTyping: async () => undefined,
      },
      attachments: { size: files },
    }) as never;

  inbox.collectMessage(fakeMessage("ออกคำสั่งไปราชการ"));
  inbox.collectMessage(fakeMessage("", 1));
  inbox.collectMessage(fakeMessage("ครูศุภิสิทธิ์"));
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(
    "สามข้อความติดกันกลายเป็นงานเดียว ไม่ใช่สามงาน",
    collected.length === 1 && collected[0] === 3,
    `ได้ ${collected.length} ชุด · ${collected.join(",")} ข้อความ`,
  );

  inbox.collectMessage(fakeMessage("อีกเรื่องหนึ่ง"));
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(
    "เรื่องใหม่หลังเงียบแล้ว แยกเป็นอีกงาน",
    collected.length === 2 && collected[1] === 1,
    `ได้ ${collected.length} ชุด`,
  );
  inbox.clearBursts();

  /*
   * ── ยกเลิกงานค้าง ──────────────────────────────────────────
   *
   * ยกเลิกไม่ได้ลบ job ออกจากคิว แต่ตั้งสถานะไว้ให้ worker กับรันไทม์เห็นเอง
   * ถ้าสถานะเพี้ยน งานที่สั่งยกเลิกจะยังเดินหน้าจ่ายค่าโมเดลต่อโดยไม่มีใครรู้
   */
  const doomed = await createTask({
    source: "discord",
    sourceRef: THREAD,
    agentId: "fodfod",
    input: "งานที่จะถูกยกเลิก",
  });

  const pendingBefore = await listPendingTasks(THREAD);
  expect(
    "งานที่เพิ่งสร้างโผล่ในรายการงานค้าง",
    pendingBefore.some((row) => row.id === doomed.id),
    `ค้าง ${pendingBefore.length} งาน`,
  );

  expect(
    "ยกเลิกงานที่ยังไม่เริ่มได้",
    (await cancelTask(doomed.id)) && (await isCancelled(doomed.id)),
    "สถานะเป็น cancelled",
  );
  expect(
    "งานที่ยกเลิกแล้วหลุดจากรายการงานค้าง",
    !(await listPendingTasks(THREAD)).some((row) => row.id === doomed.id),
    "ไม่อยู่ในรายการแล้ว",
  );
  expect(
    "ยกเลิกซ้ำไม่ได้ (จบไปแล้ว) — ผู้ใช้ต้องได้คำตอบตามจริง",
    (await cancelTask(doomed.id)) === false,
    "คืน false",
  );
  await deleteTask(doomed.id);

  // ── ที่อยู่ของไฟล์ผลงาน ─────────────────────────────────────────
  await storeOutputFile(parent.id, "ร่างสคริปต์.md", "# ทดสอบ");
  const fromChild = await listOutputFiles(child.rootTaskId ?? child.id);
  expect(
    "ขั้นถัดไปเห็นไฟล์ที่ขั้นก่อนสร้างไว้ (ที่เก็บผูกกับงานหนึ่งชิ้น)",
    fromChild.some((file) => file.filename === "ร่างสคริปต์.md"),
    outputDirOf(child).replace(process.cwd(), "."),
  );

  // เก็บกวาด — ลบตัวแม่แล้วลูกทั้งสายกับกระดานหายตาม
  await removeTestStaff(person);
  await deleteTask(parent.id);
  await deleteTask(other.id);
  await rm(taskStorageDir(parent.id), { recursive: true, force: true });
  // กล่องไม่ได้ผูกกับ task จึงไม่หายตาม — ต้องเก็บเอง (บันทึกในกล่อง cascade ตาม)
  await db.delete(projects).where(eq(projects.sourceRef, THREAD));
  expect(
    "ลบงานทดสอบทิ้งหมดแล้ว",
    (await listBoardNotes(parent.id)).length === 0,
    "กระดานหายตามงาน",
  );

  report();
}

function report(): void {
  for (const { name, ok, detail } of results) {
    console.log(`${ok ? "✅" : "❌"} ${name} — ${detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${failed} ข้อ`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
