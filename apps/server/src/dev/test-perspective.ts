/**
 * ตรวจการดัดภาพเกียรติบัตรที่ถ่ายเอียง — ไม่เรียกโมเดล รันซ้ำได้ฟรี
 *
 * วิธีตรวจ: สร้าง "ใบเกียรติบัตร" ที่รู้หน้าตาแน่นอน แล้ว **บิดมันเข้าไปใน
 * ภาพถ่ายปลอม** ที่ตะแคง ๙๐° และเฉียงแบบถ่ายจากมุมนั่ง จากนั้นให้ cropToQuad
 * ดัดกลับ แล้วเทียบกับใบต้นฉบับ — ถ้าคณิตศาสตร์ถูก ต้องได้ใบเดิมกลับมา
 *
 * ตัวบิดภาพขาเข้าเขียนซ้ำไว้ในเทสต์เอง ไม่ยืมจากโค้ดจริง — ถ้าใช้สูตรเดียวกัน
 * ทั้งสองทาง สูตรที่ผิดจะหักล้างกันเองแล้วเทสต์ผ่านทั้งที่ภาพจริงพัง
 */
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import sharp from "sharp";

import { normalizeForDrive } from "../storage/images.js";
import { cropToQuad, MARGIN } from "../storage/perspective.js";

const CERT_W = 1200;
const CERT_H = 848;
const PHOTO_W = 900;
const PHOTO_H = 1600;

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✅" : "❌"} ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

/** แก้ระบบสมการเชิงเส้นแบบเกาส์ — สำเนาอิสระของเทสต์ ห้ามยืมจากโค้ดจริง */
function solve(m: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = m.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col++) {
    let p = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r]![col]!) > Math.abs(a[p]![col]!)) p = r;
    }
    [a[col], a[p]] = [a[p]!, a[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r]![col]! / a[col]![col]!;
      for (let k = col; k <= n; k++) a[r]![k]! -= f * a[col]![k]!;
    }
  }
  return a.map((row, i) => row[n]! / row[i]!);
}

function mapping(from: [number, number][], to: [number, number][]): number[] {
  const m: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = from[i]!;
    const [x, y] = to[i]!;
    m.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    rhs.push(x);
    m.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    rhs.push(y);
  }
  return solve(m, rhs);
}

/** ใบเกียรติบัตรต้นฉบับ — มุมสี่สีเพื่อดูว่าดัดกลับแล้วมุมไปอยู่ถูกที่ไหม */
async function makeCertificate(): Promise<Buffer> {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + CERT_W + '" height="' + CERT_H + '">' +
    '<rect width="100%" height="100%" fill="#fdfcf5"/>' +
    '<rect x="24" y="24" width="' + (CERT_W - 48) + '" height="' + (CERT_H - 48) +
    '" fill="none" stroke="#c9a227" stroke-width="14"/>' +
    '<rect x="0" y="0" width="140" height="140" fill="#d92b2b"/>' +
    '<rect x="' + (CERT_W - 140) + '" y="0" width="140" height="140" fill="#2b7dd9"/>' +
    '<rect x="' + (CERT_W - 140) + '" y="' + (CERT_H - 140) + '" width="140" height="140" fill="#2bb04a"/>' +
    '<rect x="0" y="' + (CERT_H - 140) + '" width="140" height="140" fill="#e0b400"/>' +
    '<rect x="300" y="300" width="600" height="26" fill="#333"/>' +
    '<rect x="380" y="380" width="440" height="18" fill="#555"/>' +
    '<rect x="380" y="440" width="440" height="18" fill="#555"/>' +
    "</svg>";
  return sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer();
}

/**
 * ภาพถ่ายปลอม: ใบตะแคง ๙๐° วางเฉียงบนพื้นสีเทา
 *
 * มุมทั้งสี่กำหนดตามทิศอ่านของตัวหนังสือ (ซ้ายบน → ขวาบน → ขวาล่าง → ซ้ายล่าง)
 * ซึ่งในภาพจริงคือมุมขวาบน → ขวาล่าง → ซ้ายล่าง → ซ้ายบน เพราะใบตะแคงอยู่
 */
async function makePhoto(
  cert: Buffer,
  quad: [number, number][],
): Promise<Buffer> {
  const src = await sharp(cert).raw().toBuffer({ resolveWithObject: true });
  const ch = src.info.channels;
  const photo = Buffer.alloc(PHOTO_W * PHOTO_H * 3, 90);

  // จากพิกัดในภาพถ่าย → พิกัดในใบเกียรติบัตร
  const h = mapping(quad, [
    [0, 0],
    [CERT_W, 0],
    [CERT_W, CERT_H],
    [0, CERT_H],
  ]);
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as number[] as [
    number, number, number, number, number, number, number, number,
  ];

  for (let y = 0; y < PHOTO_H; y++) {
    for (let x = 0; x < PHOTO_W; x++) {
      const d = h6 * x + h7 * y + 1;
      const cx = Math.round((h0 * x + h1 * y + h2) / d);
      const cy = Math.round((h3 * x + h4 * y + h5) / d);
      if (cx < 0 || cy < 0 || cx >= CERT_W || cy >= CERT_H) continue;
      const o = (y * PHOTO_W + x) * 3;
      for (let c = 0; c < 3; c++) {
        photo[o + c] = src.data[(cy * CERT_W + cx) * ch + c]!;
      }
    }
  }

  return sharp(photo, { raw: { width: PHOTO_W, height: PHOTO_H, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
}

/** ค่าเฉลี่ยความต่างต่อพิกเซล (0–255) ระหว่างสองภาพขนาดเท่ากัน */
async function meanDiff(a: Buffer, b: Buffer, w: number, h: number): Promise<number> {
  const ra = await sharp(a).resize(w, h, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const rb = await sharp(b).resize(w, h, { fit: "fill" }).removeAlpha().raw().toBuffer();
  let sum = 0;
  for (let i = 0; i < ra.length; i++) sum += Math.abs(ra[i]! - rb[i]!);
  return sum / ra.length;
}

/** สีเฉลี่ยของสี่เหลี่ยมเล็ก ๆ ที่มุมภาพ ใช้ดูว่ามุมไปอยู่ถูกที่ */
async function cornerColor(
  img: Buffer,
  corner: "tl" | "tr" | "br" | "bl",
): Promise<[number, number, number]> {
  const meta = await sharp(img).metadata();
  const w = meta.width!;
  const h = meta.height!;
  const size = Math.round(Math.min(w, h) * 0.05);
  const left = corner === "tl" || corner === "bl" ? Math.round(w * 0.02) : w - size - Math.round(w * 0.02);
  const top = corner === "tl" || corner === "tr" ? Math.round(h * 0.02) : h - size - Math.round(h * 0.02);
  const { data, info } = await sharp(img)
    .extract({ left, top, width: size, height: size })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const totals = [0, 0, 0];
  const count = info.width * info.height;
  for (let i = 0; i < data.length; i += 3) {
    totals[0]! += data[i]!;
    totals[1]! += data[i + 1]!;
    totals[2]! += data[i + 2]!;
  }
  return [totals[0]! / count, totals[1]! / count, totals[2]! / count];
}

function dominant([r, g, b]: [number, number, number]): string {
  if (r > 150 && g < 110 && b < 110) return "แดง";
  if (b > 140 && r < 120) return "น้ำเงิน";
  if (g > 130 && r < 130 && b < 130) return "เขียว";
  if (r > 160 && g > 120 && b < 110) return "เหลือง";
  return "อื่น (" + [r, g, b].map((v) => Math.round(v)).join(",") + ")";
}

// ─────────────────────────────────────────────────────────────

const cert = await makeCertificate();

/**
 * มุมของใบในภาพถ่ายปลอม — ตะแคง ๙๐° + เฉียงแบบด้านบนไกลกว่าด้านล่าง
 * ค่าใกล้เคียงกับรูปจริงที่เจ้าของระบบส่งมาทดสอบ
 */
const quad: [number, number][] = [
  [PHOTO_W * 0.94, PHOTO_H * 0.13],
  [PHOTO_W * 0.97, PHOTO_H * 0.82],
  [PHOTO_W * 0.03, PHOTO_H * 0.79],
  [PHOTO_W * 0.02, PHOTO_H * 0.12],
];

const photo = await makePhoto(cert, quad);
const normalized: [number, number][] = quad.map(
  ([x, y]) => [x / PHOTO_W, y / PHOTO_H] as [number, number],
);

const started = Date.now();
const result = await cropToQuad(photo, { corners: normalized });
const elapsed = Date.now() - started;

check("ดัดภาพสำเร็จ (ไม่ถูกตีตก)", result.skipped === null, result.skipped ?? "");
check(
  "ได้สัดส่วน A4 แนวนอน",
  Math.abs(result.width / result.height - 297 / 210) < 0.01,
  result.width + "×" + result.height,
);
check("ใช้เวลาไม่เกิน ๓ วินาที", elapsed < 3000, elapsed + " ms");

/**
 * เทียบเฉพาะส่วนในของผลลัพธ์ เพราะกรอบถูกขยายเผื่อไว้ MARGIN
 *
 * ใบต้นฉบับจึงไปอยู่ตรงกลางของภาพผลลัพธ์ในสัดส่วน 1/(1+MARGIN)
 * ถ้าเทียบทั้งภาพ ค่าที่วัดได้คือความกว้างของมาร์จิน ไม่ใช่ความแม่นของการดัด
 */
const inner = await sharp(result.data)
  .extract({
    left: Math.round((result.width * MARGIN) / (2 * (1 + MARGIN))),
    top: Math.round((result.height * MARGIN) / (2 * (1 + MARGIN))),
    width: Math.round(result.width / (1 + MARGIN)),
    height: Math.round(result.height / (1 + MARGIN)),
  })
  .toBuffer();

const diff = await meanDiff(inner, cert, CERT_W, CERT_H);
check("ภาพที่ดัดกลับตรงกับใบต้นฉบับ", diff < 14, "ต่างเฉลี่ย " + diff.toFixed(1) + "/255");

/**
 * มาร์จินต้องมีอยู่จริง — ขอบของผลลัพธ์ต้องเป็นพื้นหลัง ไม่ใช่ตัวใบ
 *
 * ข้อนี้คือหลักประกันว่าตัวหนังสือจะไม่ถูกตัดขาดเมื่อโมเดลอ่านมุมพลาดเล็กน้อย
 * พื้นหลังของภาพทดสอบเป็นสีเทา 90 ส่วนใบเป็นกระดาษสว่าง แยกกันชัด
 */
/**
 * ต้องเขียนเป็นบัฟเฟอร์ก่อนแล้วค่อยเรียก stats()
 *
 * stats() ของ sharp อ่านจาก **ภาพต้นทาง** ไม่สนใจ extract ที่ต่อไว้ในไปป์ —
 * เรียกติดกันจะได้ค่าของทั้งภาพ แล้วเทสต์ผ่านหรือไม่ผ่านด้วยเหตุผลที่ไม่เกี่ยวกับขอบเลย
 */
const strip = await sharp(result.data)
  .extract({ left: 0, top: 0, width: result.width, height: 4 })
  .toBuffer();
const edge = await sharp(strip).stats();
const edgeMean = edge.channels.reduce((sum, c) => sum + c.mean, 0) / edge.channels.length;
check("ขอบผลลัพธ์เป็นพื้นหลัง (มาร์จินทำงาน)", edgeMean < 140, "ค่าเฉลี่ยขอบบน " + edgeMean.toFixed(0));

for (const [corner, expected] of [
  ["tl", "แดง"],
  ["tr", "น้ำเงิน"],
  ["br", "เขียว"],
  ["bl", "เหลือง"],
] as const) {
  const got = dominant(await cornerColor(result.data, corner));
  check("มุม " + corner + " เป็นสี" + expected, got === expected, "ได้ " + got);
}

// ── กฎที่ต้องตีตก ────────────────────────────────────────────

const bowtie = await cropToQuad(photo, {
  corners: [normalized[0]!, normalized[2]!, normalized[1]!, normalized[3]!],
});
check("สลับมุมจนเป็นโบว์ไท → ตีตก", bowtie.skipped !== null, bowtie.skipped ?? "ไม่ตีตก");

/**
 * เรียงมุมทวนเข็ม — ข้อนี้เคยหลุดจริง
 *
 * มันยังนูนและวนสม่ำเสมอ จึงผ่านการตรวจโบว์ไทสบาย ๆ แต่ผลลัพธ์คือใบที่พลิกกลับด้าน
 * ทั้งใบ ซึ่ง "ดูเหมือนเกียรติบัตร" พอที่จะขึ้น Drive โดยไม่มีใครทัก
 */
const ccw = await cropToQuad(photo, {
  corners: [...normalized].reverse() as [number, number][],
});
check("มุมเรียงทวนเข็ม (ภาพจะกลับด้าน) → ตีตก", ccw.skipped !== null, ccw.skipped ?? "ไม่ตีตก");

const tiny = await cropToQuad(photo, {
  corners: [
    [0.40, 0.40],
    [0.52, 0.40],
    [0.52, 0.52],
    [0.40, 0.52],
  ],
});
check("กรอบจิ๋ว (จับตราครุฑ) → ตีตก", tiny.skipped !== null, tiny.skipped ?? "ไม่ตีตก");

const outside = await cropToQuad(photo, {
  corners: [
    [-0.4, 0.1],
    [0.9, 0.1],
    [0.9, 0.9],
    [0.1, 0.9],
  ],
});
check("มุมหลุดออกนอกภาพ → ตีตก", outside.skipped !== null, outside.skipped ?? "ไม่ตีตก");

const straight = await cropToQuad(photo, {
  corners: [
    [0.1, 0.2],
    [0.5, 0.2],
    [0.9, 0.2],
    [0.1, 0.8],
  ],
});
check("สามมุมเรียงเป็นเส้นตรง → ตีตก", straight.skipped !== null, straight.skipped ?? "ไม่ตีตก");

check("ตีตกแล้วคืนไฟล์เดิม ไม่ทิ้งภาพ", tiny.data === photo);

/**
 * ใบแนวตั้ง — พบน้อยแต่มีจริง (ดูคอมเมนต์ใน storage/images.ts)
 *
 * เดิมตรึงผลลัพธ์เป็นแนวนอนตายตัว ใบแนวตั้งจึงถูกบีบให้เตี้ยลงจนผิดสัดส่วนทั้งใบ
 */
const upright = await cropToQuad(photo, {
  corners: [
    [0.30, 0.10],
    [0.70, 0.12],
    [0.72, 0.90],
    [0.28, 0.88],
  ],
});
check(
  "กรอบแนวตั้ง → ได้ผลลัพธ์แนวตั้ง",
  upright.skipped === null && upright.height > upright.width,
  upright.skipped ?? upright.width + "×" + upright.height,
);

/**
 * รอยต่อที่ต่อเข้าระบบจริง — ทุกไฟล์ที่ขึ้น Drive ผ่าน normalizeForDrive ทางเดียว
 *
 * ตรวจตรงนี้ด้วยเพราะเป็นจุดที่ "ส่งกรอบมา" กับ "ไม่ได้ส่งกรอบมา" แยกทางกัน
 * และเป็นจุดที่ถ้าพลาด ใบของครูจริงจะเสียทันทีโดยไม่มีเทสต์อื่นดักไว้เลย
 */
const plain = await normalizeForDrive(photo);
check(
  "ไม่ส่งกรอบ → ย่อเฉย ๆ เหมือนเดิม",
  !plain.cropped && plain.cropSkipped === null && Math.max(plain.width, plain.height) === 1920,
  plain.width + "×" + plain.height,
);

const withQuad = await normalizeForDrive(photo, { corners: normalized });
check(
  "ส่งกรอบที่ใช้ได้ → ตัดให้",
  withQuad.cropped && Math.abs(withQuad.width / withQuad.height - 297 / 210) < 0.01,
  withQuad.width + "×" + withQuad.height,
);

/**
 * กรอบใช้ไม่ได้ต้อง **ไม่ทำให้ทั้งเส้นล้ม** — ต้องได้ภาพเต็มที่ย่อแล้วกลับมาแทน
 * ครูส่งรูปมาแล้ว งานเขาต้องถูกบันทึก ต่อให้โมเดลอ่านมุมมั่วก็ตาม
 */
const badQuad = await normalizeForDrive(photo, {
  corners: [...normalized].reverse() as [number, number][],
});
check(
  "กรอบใช้ไม่ได้ → ถอยไปใช้ภาพเต็ม ไม่ล้ม",
  !badQuad.cropped && badQuad.cropSkipped !== null && badQuad.data.length > 0,
  badQuad.cropSkipped ?? "ไม่ได้บอกเหตุผล",
);

/**
 * ไฟล์ตัวอย่างเขียนเฉพาะเมื่อสั่ง — เทสต์ใน dev/ ต้องไม่ทิ้งขยะไว้ (กฎข้อ ๕)
 * ตอนไล่ปัญหาเรื่องภาพ การได้เห็นภาพจริงช่วยได้มาก จึงเปิดไว้ด้วย SAVE_SAMPLES=1
 */
if (process.env.SAVE_SAMPLES === "1") {
  const dir = tmpdir();
  await writeFile(join(dir, "perspective-photo.jpg"), photo);
  await writeFile(join(dir, "perspective-cropped.jpg"), result.data);
  console.log("\nภาพตัวอย่าง: " + join(dir, "perspective-photo.jpg") + " → " + join(dir, "perspective-cropped.jpg"));
}

console.log(failures === 0 ? "\nผ่านทั้งหมด" : "\nไม่ผ่าน " + failures + " ข้อ");
process.exit(failures === 0 ? 0 : 1);
