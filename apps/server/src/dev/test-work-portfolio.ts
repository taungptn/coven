/**
 * ตรวจพอร์ตงานของเจ้าของระบบ โดยไม่เรียกโมเดล และไม่แตะ Drive
 *
 * ของที่ผิดแล้วไม่มี error ให้เห็น มีแต่รายงานสิ้นรอบที่ขาดของ:
 *   ครึ่งปีงบคร่อมปี ค.ศ. แล้วนับผิดรอบ (ต.ค.–มี.ค. คือครึ่งแรกของปีงบ *ถัดไป*)
 *   แก้ชื่อรายการแล้วตัวชี้วัดหายไปด้วย
 *   ลบแล้วยังถูกนับ · หรือลบแล้วคืนไม่ได้
 *   รหัสตัวชี้วัดในโค้ดกับในไฟล์ที่โมเดลอ่านไม่ตรงกัน
 *   น้องมุดสัง (คุยกับครูทุกคน) ได้เครื่องมือพอร์ตไปด้วย
 *   ชื่อไฟล์บน Drive แยกไม่ออกว่าไฟล์ไหนคืออะไร · ลบสำเนาบนเครื่องก่อนขึ้น Drive/ก่อนทำดัชนี
 *
 * รายการทดสอบลงวันที่ปี 1999 ทั้งหมด จึงไม่ปนกับของจริงบนเครื่องนี้ · ลบทิ้งทุกครั้ง
 *
 *   pnpm --filter @coven/server exec tsx src/dev/test-work-portfolio.ts
 */
import { eq, inArray } from "drizzle-orm";

import { listAgents, requireAgent } from "../agents/registry.js";
import { closeDb, db } from "../db/client.js";
import {
  adoptSharedCopies,
  addEntry,
  attachTaskFiles,
  checkIndicators,
  countByIndicator,
  entryLine,
  findEntryByPrefix,
  findPortfolioFiles,
  getEntry,
  halfOf,
  isIsoDate,
  localCopiesToDiscard,
  markLocalCopyRemoved,
  markPortfolioFileUploaded,
  pendingPortfolioLabels,
  pendingPortfolioSummaries,
  pendingPortfolioUploads,
  periodsAround,
  renderEntries,
  restoreEntry,
  savePortfolioFileLabel,
  savePortfolioFileSummary,
  searchEntries,
  softDeleteEntry,
  updateEntry,
  vpaIndicators,
} from "../db/portfolio.js";
import { createTask, deleteTask, listTaskFiles } from "../db/repo.js";
import { portfolioEntries, portfolioFiles, taskFiles, type TaskRow } from "../db/schema.js";
import { cleanLabel, labelFromReply, parseIndexReply, portfolioDriveName } from "../portfolio/naming.js";
import { buildToolsForAgent } from "../tools/registry.js";

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const expect = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail });
};

const STAMP = Date.now();
const TAG = `test-portfolio-${STAMP}`;
const PORTFOLIO_TOOLS = ["log_work", "search_portfolio", "forget_work", "ask_portfolio_files"];

async function main(): Promise<void> {
  // ── ตัวชี้วัด ─────────────────────────────────────────────────
  const indicators = await vpaIndicators();
  expect(
    "อ่านตัวชี้วัดจากไฟล์ที่โมเดลอ่าน ได้ครบ ๑๕ ข้อ ๓ ด้าน",
    indicators.length === 15 && new Set(indicators.map((row) => row.group)).size === 3,
    `${indicators.length} ข้อ · ${new Set(indicators.map((row) => row.group)).size} ด้าน`,
  );
  expect(
    "ชื่อตัวชี้วัดไม่มีตัวอย่างติดมา (ตัดที่ขีดยาว)",
    indicators.find((row) => row.code === "1.1")?.name === "สร้างและหรือพัฒนาหลักสูตร",
    indicators.find((row) => row.code === "1.1")?.name ?? "-",
  );
  const checked = await checkIndicators(["1.3", " 2.3", "1.9", "1.3"]);
  expect(
    "รหัสที่มีจริงผ่าน · ที่ไม่มีถูกตีกลับ · ซ้ำถูกยุบ",
    checked.ok.join(",") === "1.3,2.3" && checked.unknown.join(",") === "1.9",
    `ok=${checked.ok.join(",")} unknown=${checked.unknown.join(",")}`,
  );

  // ── ครึ่งปีงบ ─────────────────────────────────────────────────
  const halves: Array<[string, number, "h1" | "h2"]> = [
    ["2026-10-01", 2570, "h1"],
    ["2027-03-31", 2570, "h1"],
    ["2027-04-01", 2570, "h2"],
    ["2026-09-30", 2569, "h2"],
  ];
  for (const [date, year, half] of halves) {
    const got = halfOf(date);
    expect(
      `${date} อยู่ปีงบ ${year} ${half === "h1" ? "ครึ่งแรก" : "ครึ่งหลัง"}`,
      got.fiscalYear === year && got.half === half,
      `${got.fiscalYear} ${got.half}`,
    );
  }

  const lateSep = periodsAround("2026-09-29");
  expect(
    "ปลาย ก.ย. → ครึ่งปีนี้คือ เม.ย.–ก.ย. · ครึ่งก่อนคือ ต.ค.–มี.ค. ที่คร่อมปี ค.ศ.",
    lateSep.thisHalf.from === "2026-04-01" &&
      lateSep.thisHalf.to === "2026-09-30" &&
      lateSep.lastHalf.from === "2025-10-01" &&
      lateSep.lastHalf.to === "2026-03-31" &&
      lateSep.thisYear.from === "2025-10-01",
    `${lateSep.thisHalf.from}..${lateSep.thisHalf.to} · ก่อน ${lateSep.lastHalf.from}..${lateSep.lastHalf.to}`,
  );
  const november = periodsAround("2026-11-05");
  expect(
    "พ.ย. → ครึ่งก่อนหน้าคือครึ่งหลังของปีงบที่แล้ว",
    november.thisHalf.fiscalYear === 2570 &&
      november.lastHalf.fiscalYear === 2569 &&
      november.lastHalf.half === "h2",
    `${november.lastHalf.fiscalYear} ${november.lastHalf.half}`,
  );

  expect(
    "วันที่ต้องมีจริง (30 ก.พ. ไม่ผ่าน)",
    isIsoDate("2026-09-29") && !isIsoDate("2026-02-30") && !isIsoDate("29/09/2026"),
    "",
  );

  // ── ชื่อไฟล์บน Drive จากดัชนี ───────────────────────────────────
  const reply = parseIndexReply(
    "**ชื่อไฟล์:** ปพ5 จ32201/ภาษาจีน3.pdf\nรายงานผลการเรียน (ปพ.5) วิชา จ32201 ภาษาจีน 3 ชั้น ม.5/3\nนักเรียน 30 คน",
  );
  expect(
    "แยกชื่อไฟล์ออกจากดัชนี · ตัด markdown กับนามสกุล · เว้นวรรคและทับเป็นขีด",
    reply.label === "ปพ5-จ32201-ภาษาจีน3" &&
      reply.summary === "รายงานผลการเรียน (ปพ.5) วิชา จ32201 ภาษาจีน 3 ชั้น ม.5/3\nนักเรียน 30 คน",
    `${reply.label} | ${reply.summary.split("\n")[0]}`,
  );
  const noLabel = parseIndexReply("รูปกิจกรรมแข่งหุ่นยนต์");
  expect(
    "โมเดลลืมบรรทัดชื่อ → ชื่อเป็น null ให้ตั้งจากดัชนีทีหลัง ดัชนีไม่หาย",
    noLabel.label === null && noLabel.summary === "รูปกิจกรรมแข่งหุ่นยนต์",
    `${noLabel.label} | ${noLabel.summary}`,
  );
  const unreadable = parseIndexReply("ชื่อไฟล์: ไม่ทราบ\nอ่านไม่ออก");
  expect(
    "อ่านไม่ออก → ทั้งชื่อและดัชนีว่าง (ไม่วนลองซ้ำ)",
    unreadable.label === "" && unreadable.summary === "",
    JSON.stringify(unreadable),
  );
  expect(
    "ชื่อจากคำตอบที่ขอแค่ชื่อ — มีหรือไม่มีคำนำหน้าก็ได้",
    labelFromReply("ชื่อไฟล์: คำสั่ง กรรมการสอบ") === "คำสั่ง-กรรมการสอบ" &&
      labelFromReply("\nเกียรติบัตร-วิทยากร\n") === "เกียรติบัตร-วิทยากร",
    labelFromReply("ชื่อไฟล์: คำสั่ง กรรมการสอบ"),
  );
  expect(
    "ชื่อยาวถูกตัดเป็นตัวอักษร ไม่เหลือขีดค้างท้าย",
    Array.from(cleanLabel("ก".repeat(59) + " ข")).length <= 60 && !cleanLabel("ก".repeat(59) + " ข").endsWith("-"),
    cleanLabel("ก".repeat(59) + " ข").slice(-3),
  );
  const named = portfolioDriveName({
    happenedOn: "2026-10-05",
    label: "ปพ5-จ32201-ภาษาจีน3",
    title: "สรุปผลสัมฤทธิ์ 1/2569",
    fileId: "abcd1234-0000",
    extension: ".pdf",
  });
  const clash = portfolioDriveName({
    happenedOn: "2026-10-05",
    label: "ปพ5-จ32201-ภาษาจีน3",
    title: "x",
    fileId: "ffff9999-0000",
    extension: ".pdf",
    taken: new Set([named]),
  });
  const fallback = portfolioDriveName({
    happenedOn: "2026-10-05",
    label: "",
    title: "สรุปผลสัมฤทธิ์ ภาคเรียนที่ 1/2569",
    fileId: "abcd1234-0000",
    extension: ".pdf",
  });
  expect(
    "ชื่อบน Drive = วันที่-ชื่อจากดัชนี · ชนกันเติมรหัส · ไม่มีชื่อใช้ชื่อรายการ (ทับไม่ตัดหัวทิ้ง)",
    named === "20261005-ปพ5-จ32201-ภาษาจีน3.pdf" &&
      clash === "20261005-ปพ5-จ32201-ภาษาจีน3-ffff.pdf" &&
      fallback === "20261005-สรุปผลสัมฤทธิ์-ภาคเรียนที่-1-2569-abcd1234.pdf",
    `${named} · ${clash} · ${fallback}`,
  );

  // ── สิทธิ์: ข้อมูลส่วนตัวของเจ้าของระบบ ──────────────────────────
  const fodfodTools = requireAgent("fodfod").allowedTools as readonly string[];
  expect(
    "โฟ้ดโฟ้ดมีเครื่องมือพอร์ตครบ",
    PORTFOLIO_TOOLS.every((tool) => fodfodTools.includes(tool)),
    fodfodTools.filter((tool) => PORTFOLIO_TOOLS.includes(tool)).join(","),
  );
  const leaked = listAgents()
    .filter((agent) => agent.internalOnly)
    .filter((agent) =>
      (agent.allowedTools as readonly string[]).some((tool) => PORTFOLIO_TOOLS.includes(tool)),
    );
  expect(
    "ตัวที่คุยกับครู (น้องมุดสัง) ไม่มีเครื่องมือพอร์ตเลย",
    leaked.length === 0 && requireAgent("moodsan").internalOnly === true,
    leaked.map((agent) => agent.id).join(",") || "ไม่มี",
  );

  // สร้างเครื่องมือจริงของโฟ้ดโฟ้ดได้ (ไม่รัน — การรัน log_work อัปรูปขึ้น Drive จริง)
  const built = await buildToolsForAgent(fodfodTools, {
    task: { id: "00000000-0000-0000-0000-000000000000" } as TaskRow,
    onToolCall: () => undefined,
  });
  const builtNames = built.map((tool) => tool.name);
  expect(
    "เครื่องมือพอร์ตของโฟ้ดโฟ้ดสร้างได้จริง",
    PORTFOLIO_TOOLS.every((name) => builtNames.includes(name)),
    builtNames.filter((name) => PORTFOLIO_TOOLS.includes(name)).join(","),
  );

  // ── จด · ค้น · แก้ · ผูกรูป ─────────────────────────────────────
  const task = await createTask({
    source: "cli",
    agentId: "fodfod",
    input: "ทดสอบพอร์ต",
  });
  await db.insert(taskFiles).values({
    taskId: task.id,
    filename: "IMG_0001.jpg",
    storagePath: "/nonexistent/test-portfolio.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 10,
    sha256: `test-${STAMP}`,
  });

  const createdIds: string[] = [];
  try {
    const robot = await addEntry({
      title: "พานักเรียนแข่งหุ่นยนต์ระดับเขต",
      detail: "ได้เหรียญทอง",
      happenedOn: "1999-11-02",
      indicators: ["1.8", "2.3"],
      tags: [TAG, "หุ่นยนต์"],
      sourceTaskId: task.id,
    });
    const plc = await addEntry({
      title: "อบรม PLC Active Learning",
      happenedOn: "1999-05-10",
      indicators: ["3.1", "3.2"],
      tags: [TAG],
    });
    createdIds.push(robot.id, plc.id);

    const firstHalf = await searchEntries({ from: "1998-10-01", to: "1999-03-31", tag: TAG });
    const secondHalf = await searchEntries({ from: "1999-04-01", to: "1999-09-30", tag: TAG });
    expect(
      "ค้นตามช่วงครึ่งปีได้ถูกรายการ",
      firstHalf.length === 0 &&
        secondHalf.length === 1 &&
        secondHalf[0]?.id === plc.id,
      `ครึ่งแรก ${firstHalf.length} · ครึ่งหลัง ${secondHalf.length}`,
    );
    expect(
      "ค้นตามตัวชี้วัด · แท็ก · คำ",
      (await searchEntries({ indicator: "1.8", tag: TAG })).length === 1 &&
        (await searchEntries({ tag: "หุ่นยนต์", text: "เหรียญทอง" })).some((row) => row.id === robot.id),
      "1.8 · #หุ่นยนต์ · เหรียญทอง",
    );

    await updateEntry(robot.id, { title: "พานักเรียนแข่งหุ่นยนต์ระดับเขต ได้เหรียญทอง" });
    const renamed = await getEntry(robot.id);
    expect(
      "แก้ชื่ออย่างเดียว ตัวชี้วัดกับแท็กไม่หาย",
      renamed?.title.endsWith("ได้เหรียญทอง") === true &&
        renamed.indicators.join(",") === "1.8,2.3" &&
        renamed.tags.includes(TAG),
      renamed ? `${renamed.indicators.join(",")} · ${renamed.tags.length} แท็ก` : "หาไม่เจอ",
    );

    // log_work ผูกไฟล์ทุกไฟล์ของงานที่กำลังทำ — ทำซ้ำแล้วต้องไม่ซ้ำ
    const files = await listTaskFiles(task.id);
    await attachTaskFiles(robot.id, files.map((file) => file.id));
    await attachTaskFiles(robot.id, files.map((file) => file.id));
    const withFile = await getEntry(robot.id);
    expect(
      "ผูกรูปของงานเข้ารายการ · ผูกซ้ำไม่เกิดแถวซ้ำ",
      withFile?.files.length === 1 && withFile.files[0]?.driveUrl === null,
      `${withFile?.files.length} รูป`,
    );
    expect(
      "ยังไม่ขึ้น Drive → เห็น ⚠ ในบรรทัดสรุป",
      withFile ? entryLine(withFile).includes("⚠") : false,
      withFile ? entryLine(withFile) : "-",
    );

    const pending = (await pendingPortfolioUploads(500)).find(
      (row) => row.id === withFile?.files[0]?.id,
    );
    expect("ไฟล์ที่ยังไม่ขึ้นอยู่ในคิวอัป", Boolean(pending), pending?.filename ?? "ไม่เจอ");
    if (pending) {
      await markPortfolioFileUploaded(pending.id, "drive-test", "https://example.test/f");
    }
    const uploaded = await getEntry(robot.id);
    expect(
      "ขึ้น Drive แล้ว ⚠ หาย และหลุดจากคิว",
      uploaded ? !entryLine(uploaded).includes("⚠") : false,
      uploaded ? entryLine(uploaded) : "-",
    );

    // ── ดัชนีของไฟล์ (สรุปจริงเรียกโมเดล จึงทดสอบแค่คิวกับการค้น) ───────────
    await db.insert(taskFiles).values({
      taskId: task.id,
      filename: "notes.docx",
      storagePath: "/nonexistent/test-portfolio.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      sizeBytes: 10,
      sha256: `test-docx-${STAMP}`,
    });
    await attachTaskFiles(robot.id, (await listTaskFiles(task.id)).map((file) => file.id));
    const queue = (await pendingPortfolioSummaries(500)).filter((row) =>
      row.storagePath.startsWith("/nonexistent/test-portfolio"),
    );
    expect(
      "คิวสรุปดัชนีหยิบเฉพาะรูปกับ PDF (docx อ่านไม่ได้ ไม่วนลองซ้ำ)",
      queue.length === 1 && queue[0]?.mimeType === "image/jpeg",
      queue.map((row) => row.filename).join(",") || "ว่าง",
    );
    const jpgFileId = queue[0]?.id;
    if (jpgFileId) {
      await savePortfolioFileSummary(
        jpgFileId,
        "รูปกิจกรรม นักเรียนถือถ้วยรางวัลหน้าเวทีการแข่งขันหุ่นยนต์ สพม.สุราษฎร์ธานี",
      );
    }
    expect(
      "สรุปแล้วหลุดจากคิว",
      !(await pendingPortfolioSummaries(500)).some((row) => row.id === jpgFileId),
      "",
    );
    expect(
      "ค้นด้วยคำที่อยู่ในดัชนีของไฟล์ได้ (ไม่ได้อยู่ในชื่อหรือรายละเอียด)",
      (await searchEntries({ text: "ถ้วยรางวัลหน้าเวที" })).some((row) => row.id === robot.id),
      "",
    );
    const withSummary = await getEntry(robot.id);
    expect(
      "ผลค้นที่ส่งให้โมเดลมีดัชนีของไฟล์ และรหัสไฟล์ไว้เปิดไฟล์จริง",
      withSummary && jpgFileId
        ? renderEntries([withSummary]).includes(`📎 ไฟล์ \`${jpgFileId.slice(0, 8)}\` IMG_0001.jpg — รูปกิจกรรม`)
        : false,
      withSummary ? renderEntries([withSummary]).split("\n")[2] ?? "" : "-",
    );

    // ── ชื่อจากดัชนี · ลบสำเนาบนเครื่อง · ไฟล์ร่วม ───────────────────────
    expect(
      "มีดัชนีแต่ยังไม่มีชื่อ → อยู่ในคิวตั้งชื่อ (ไม่ต้องอ่านไฟล์ซ้ำ)",
      (await pendingPortfolioLabels(500)).some((row) => row.id === jpgFileId),
      "",
    );
    if (jpgFileId) await savePortfolioFileLabel(jpgFileId, "รูปกิจกรรม-แข่งหุ่นยนต์");
    expect(
      "ตั้งชื่อแล้วหลุดคิว",
      !(await pendingPortfolioLabels(500)).some((row) => row.id === jpgFileId),
      "",
    );

    const stored = await listTaskFiles(task.id);
    const jpgTaskFile = stored.find((file) => file.filename === "IMG_0001.jpg")?.id ?? "";
    const docxTaskFile = stored.find((file) => file.filename === "notes.docx")?.id ?? "";
    const discardable = new Set((await localCopiesToDiscard()).map((row) => row.taskFileId));
    expect(
      "ลบสำเนาบนเครื่องได้เมื่อขึ้น Drive + ทำดัชนีแล้ว · ที่ยังไม่ขึ้น Drive ห้ามลบ",
      discardable.has(jpgTaskFile) && !discardable.has(docxTaskFile),
      `jpg ${discardable.has(jpgTaskFile)} · docx ${discardable.has(docxTaskFile)}`,
    );

    // รูปเดียวกันถูกผูกกับอีกรายการที่ยังไม่ขึ้น Drive → ห้ามลบ เพราะแถวนั้นยังต้องอัป
    await attachTaskFiles(plc.id, [jpgTaskFile]);
    expect(
      "ไฟล์ที่มีอีกแถวรออัปอยู่ ยังลบจากเครื่องไม่ได้",
      !(await localCopiesToDiscard()).some((row) => row.taskFileId === jpgTaskFile),
      "",
    );

    // ถ้าลบไปก่อนแล้วค่อยถูกผูกเพิ่ม → แถวใหม่รับไฟล์บน Drive ตัวเดิมมาใช้ ไม่พยายามอัปไฟล์ที่ไม่มี
    await markLocalCopyRemoved(jpgTaskFile);
    await adoptSharedCopies();
    const adopted = (await getEntry(plc.id))?.files[0];
    expect(
      "แถวใหม่ของไฟล์ที่ลบจากเครื่องแล้ว ใช้ไฟล์บน Drive ตัวเดิม + ดัชนีเดิม",
      adopted?.driveUrl === "https://example.test/f" && adopted.summary?.startsWith("รูปกิจกรรม") === true,
      `${adopted?.driveUrl} · ${adopted?.summary?.slice(0, 12)}`,
    );
    expect(
      "ไม่ถูกนับซ้ำเป็นไฟล์ที่ต้องลบอีก",
      !(await localCopiesToDiscard()).some((row) => row.taskFileId === jpgTaskFile),
      "",
    );

    const byFile = await findPortfolioFiles([jpgFileId?.slice(0, 8) ?? "x"]);
    const byEntry = await findPortfolioFiles([`\`${robot.id.slice(0, 8)}\``]);
    expect(
      "หาไฟล์จากรหัสไฟล์ หรือรหัสรายการ (ได้ทุกไฟล์ของรายการ) · รหัสมั่วไม่เจออะไร",
      byFile.length === 1 &&
        byEntry.length === 2 &&
        (await findPortfolioFiles(["zz'; drop"])).length === 0,
      `ไฟล์ ${byFile.length} · รายการ ${byEntry.length}`,
    );

    const docxRow = byEntry.find((row) => row.filename === "notes.docx");
    if (docxRow) await savePortfolioFileSummary(docxRow.id, "", "ชื่อที่ไม่ควรติด");
    const [docxAfter] = docxRow
      ? await db.select({ label: portfolioFiles.label }).from(portfolioFiles).where(eq(portfolioFiles.id, docxRow.id))
      : [];
    expect(
      "อ่านไม่ออก → ชื่อว่าง ใช้ชื่อสำรอง ไม่เข้าคิวตั้งชื่อ",
      docxAfter?.label === "",
      JSON.stringify(docxAfter),
    );

    const counts = await countByIndicator("1998-10-01", "1999-12-31");
    expect(
      "นับต่อตัวชี้วัดถูก",
      counts.get("1.8") === 1 && counts.get("3.1") === 1 && !counts.has("1.4"),
      [...counts].map(([code, n]) => `${code}:${n}`).join(" "),
    );

    // ── ซ่อน · คืน ──────────────────────────────────────────────
    const prefix = plc.id.slice(0, 8);
    expect(
      "หารายการจากรหัสแปดตัวได้",
      (await findEntryByPrefix(prefix))?.id === plc.id,
      prefix,
    );
    await softDeleteEntry(plc.id);
    expect(
      "ซ่อนแล้วไม่โผล่ในค้นและไม่ถูกนับ",
      !(await searchEntries({ tag: TAG })).some((row) => row.id === plc.id) &&
        !(await countByIndicator("1998-10-01", "1999-12-31")).has("3.1") &&
        (await findEntryByPrefix(prefix)) === undefined,
      "",
    );
    expect(
      "ของที่ซ่อนยังคืนได้",
      (await findEntryByPrefix(prefix, { includeDeleted: true }))?.id === plc.id &&
        (await restoreEntry(plc.id)) &&
        (await searchEntries({ tag: TAG })).some((row) => row.id === plc.id),
      "",
    );
    expect(
      "รหัสมั่ว ๆ ไม่ไปเจอรายการไหน",
      (await findEntryByPrefix("zz'; drop")) === undefined,
      "",
    );
  } finally {
    if (createdIds.length > 0) {
      await db.delete(portfolioEntries).where(inArray(portfolioEntries.id, createdIds));
    }
    await deleteTask(task.id);
  }

  expect(
    "เก็บกวาดรายการทดสอบหมด",
    (await searchEntries({ tag: TAG })).length === 0,
    "",
  );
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
  .then(report)
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
