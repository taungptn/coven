/**
 * ชื่อไฟล์พอร์ตบน Drive — ตั้งจากดัชนี ไม่ใช่จากชื่อรายการ
 *
 * เดิมใช้ชื่อรายการ ไฟล์ทุกไฟล์ในรายการเดียวกันจึงชื่อเหมือนกันหมด ต่างแค่รหัสท้าย —
 * ปพ.5 แปดวิชาที่ส่งมาพร้อมกันเปิดโฟลเดอร์แล้วแยกไม่ออกว่าไฟล์ไหนวิชาอะไร
 * ตัวอ่านไฟล์ (portfolio/summarize.ts) รู้อยู่แล้วว่าไฟล์คืออะไร จึงให้ตั้งชื่อสั้นมาพร้อมดัชนี
 * ในคำขอเดียวกัน ไม่เสียเพิ่ม
 *
 * ไฟล์นี้ไม่แตะฐานข้อมูลหรือ Drive — เทสต์ได้ฟรีใน dev/test-work-portfolio.ts
 */

/** ยาวพอบอกว่าเป็นไฟล์อะไร แต่ไม่ล้นช่องชื่อใน Drive for desktop บนคอม */
const MAX_LABEL = 60;

/** บรรทัดแรกที่ขอให้โมเดลตอบ — โมเดลชอบแต่ง ** หรือ - นำหน้า จึงยอมให้มีได้ */
const LABEL_LINE = /^[\s*_#>-]*ชื่อไฟล์[\s*_]*[:：]\s*(.*)$/;

export function cleanLabel(raw: string): string {
  const cleaned = raw
    // ทับเป็นขีด ไม่ใช่ลบ — "ม.5/3" "1/2569" ลบทิ้งแล้วเลขติดกันอ่านไม่ออก
    .replace(/[\\/]/g, "-")
    // อักขระที่ชื่อไฟล์บน Windows/macOS ใช้ไม่ได้ + เครื่องหมาย markdown ที่โมเดลแถมมา
    .replace(/[`*"'“”‘’<>:|?]/g, "")
    // โมเดลแถมนามสกุลมาเอง — ระบบเติมนามสกุลจริงให้ทีหลัง
    .replace(/\.(pdf|jpe?g|png|heic|webp|docx?)$/i, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  // นับเป็นตัวอักษร ไม่ใช่หน่วยของสตริง — ตัดกลางสระไทยแล้วชื่อเพี้ยน
  return Array.from(cleaned).slice(0, MAX_LABEL).join("").replace(/[-.]+$/, "");
}

/**
 * แยกคำตอบของตัวอ่านไฟล์เป็นชื่อไฟล์กับดัชนี
 *
 * label null = โมเดลไม่ได้ตั้งชื่อมา (ลืมบรรทัดแรก) — ระบบตั้งจากดัชนีให้ทีหลัง
 * อ่านไม่ออก = ทั้งคู่ว่าง ไม่ต้องลองซ้ำ
 */
export function parseIndexReply(text: string): { label: string | null; summary: string } {
  let label: string | null = null;
  const rest: string[] = [];
  for (const line of text.trim().split("\n")) {
    const match = label === null ? LABEL_LINE.exec(line) : null;
    if (match) {
      label = cleanLabel(match[1] ?? "");
      continue;
    }
    rest.push(line);
  }
  const summary = rest.join("\n").trim();
  if (summary === "" || summary === "อ่านไม่ออก") return { label: "", summary: "" };
  return { label: label || null, summary };
}

/**
 * ชื่อจากคำตอบที่ขอแค่ชื่ออย่างเดียว (ตั้งจากดัชนีเก่า) — โมเดลอาจตอบมีหรือไม่มีคำว่า "ชื่อไฟล์:" ก็ได้
 */
export function labelFromReply(text: string): string {
  const lines = text.trim().split("\n").filter((line) => line.trim() !== "");
  const tagged = lines.map((line) => LABEL_LINE.exec(line)?.[1]).find((value) => value !== undefined);
  return cleanLabel(tagged ?? lines[0] ?? "");
}

/**
 * วันที่นำหน้าให้เรียงตามเวลาเองเวลาเปิดโฟลเดอร์ ต่อด้วยชื่อจากดัชนี
 *
 *   20261005-ปพ5-จ32201-ภาษาจีน3.pdf
 *
 * ยังไม่มีชื่อจากดัชนี (เพิ่งจด หรืออ่านไฟล์ไม่ออก) = ใช้ชื่อรายการ + รหัสไฟล์กันชื่อชนกัน
 */
export function portfolioDriveName(args: {
  happenedOn: string;
  label: string | null;
  title: string;
  fileId: string;
  extension: string;
  /** ชื่อที่ไฟล์อื่นใช้อยู่แล้ว */
  taken?: ReadonlySet<string>;
}): string {
  const date = args.happenedOn.replace(/-/g, "");
  if (args.label) {
    const name = `${date}-${args.label}${args.extension}`;
    /*
     * ชื่อซ้ำเกิดได้จริง (รูปกิจกรรมเดียวกันหลายรูป) — Drive ยอมให้ซ้ำ แต่คนเปิดโฟลเดอร์แยกไม่ออก
     * และ Drive for desktop บนคอมจะเติม (1) ให้เอง ชื่อในไฟล์พอร์ตกับบนเครื่องจึงไม่ตรงกัน
     */
    return args.taken?.has(name)
      ? `${date}-${args.label}-${args.fileId.slice(0, 4)}${args.extension}`
      : name;
  }
  const title = Array.from(cleanLabel(args.title)).slice(0, 40).join("") || "ผลงาน";
  return `${date}-${title}-${args.fileId.slice(0, 8)}${args.extension}`;
}
