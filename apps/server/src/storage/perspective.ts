import sharp from "sharp";

/**
 * ดัดภาพเกียรติบัตรที่ถ่ายเอียงให้กลับเป็นสี่เหลี่ยมตรง
 *
 * ทำไมต้องเขียนเอง: sharp ทำได้แค่ affine (หมุน · เฉือน · ย่อขยาย) ซึ่ง **แก้เอียง
 * แบบถ่ายจากมุมเฉียงไม่ได้** — ขอบบนกับขอบล่างของกระดาษที่ถ่ายเฉียงไม่ขนานกัน
 * เป็นสี่เหลี่ยมคางหมู ต้องใช้ homography (๘ ตัวแปร) ไม่ใช่ affine (๖ ตัวแปร)
 * ส่วน opencv ตัวเล็กสุดก็ ~40MB บน VPS ที่มี 2GB — คณิตศาสตร์ตรงนี้สั้นกว่าค่าติดตั้ง
 *
 * **ลำดับมุมสำคัญกว่าตำแหน่งมุม** — รับมุมเรียงตาม "ทิศที่คนอ่าน" คือ
 * ซ้ายบนของตัวหนังสือ → ขวาบน → ขวาล่าง → ซ้ายล่าง
 * ครูวางใบตะแคงแล้วถ่ายเป็นเรื่องปกติ (ถ่ายจากที่นั่ง ไม่ได้ลุกไปตั้งกล้อง)
 * พอผูกลำดับไว้กับทิศอ่าน การหมุนก็ถูกแก้ไปพร้อมกับความเอียงในขั้นตอนเดียว
 * ไม่ต้องมีช่อง "หมุนกี่องศา" แยกให้โมเดลตอบผิดได้อีกช่อง
 */
export interface Quad {
  /** สี่มุม เรียงตามทิศอ่าน · เป็นสัดส่วน 0–1 ของความกว้าง/สูงภาพ */
  corners: [number, number][];
}

/** สัดส่วนกระดาษ A4 — เกียรติบัตรเกือบทั้งหมดเป็น A4 */
const A4_RATIO = 297 / 210;

/**
 * ใบที่กินพื้นที่น้อยกว่านี้ถือว่าโมเดลชี้ผิดของ
 *
 * ครูถ่ายเกียรติบัตรก็เล็งให้เต็มเฟรมอยู่แล้ว ถ้าได้สี่เหลี่ยมจิ๋ว ๆ มา
 * แปลว่าไปจับตราครุฑหรือตราประทับ ไม่ใช่ขอบกระดาษ — ทิ้งแล้วใช้รูปเต็มดีกว่า
 * ตัดผิดหนึ่งใบ = ตัวหนังสือขาด = ครูต้องส่งใหม่ = จ่ายค่าอ่านซ้ำทั้งใบ
 */
const MIN_AREA_RATIO = 0.2;

/**
 * ขยายกรอบออกจากจุดกึ่งกลางกี่ส่วน ก่อนตัดจริง
 *
 * โมเดลอ่านมุมพลาดระดับ ๒–๓% ของความกว้างเป็นเรื่องปกติ (วัดจากรูปทดสอบจริง:
 * กะขอบขวาไว้ที่ 0.945 ค่าจริง 0.911) และความเสียหายสองทางไม่เท่ากันเลย —
 * เผื่อมากไปได้ขอบโต๊ะติดมาบาง ๆ ซึ่งไม่มีใครเดือดร้อน
 * เผื่อน้อยไปตัดตัวหนังสือขาด ครูต้องส่งใหม่ = จ่ายค่าอ่านซ้ำทั้งใบ
 *
 * ขยายจากจุดกึ่งกลางจึงได้สัดส่วนเดิม ไม่ต้องรู้ว่าด้านไหนคือด้านไหน
 */
export const MARGIN = 0.03;

export interface CropResult {
  data: Buffer;
  width: number;
  height: number;
  /** ไม่ตัดเพราะอะไร — null แปลว่าตัดสำเร็จ */
  skipped: string | null;
}

/**
 * ตรวจว่าสี่มุมที่ได้มาใช้ได้จริงไหม
 *
 * บังคับในโค้ด ไม่ใช่เขียนห้ามไว้ในพรอมป์ — โมเดลอ่านรูปเบลอ ๆ แล้วเดามุมมั่ว
 * เป็นเรื่องที่เกิดได้เสมอ และความเสียหายไม่สมมาตร: ไม่ตัดแล้วภาพยังอ่านออก
 * แต่ตัดผิดแล้วภาพนั้นใช้ไม่ได้เลย
 */
function validate(corners: [number, number][]): string | null {
  if (corners.length !== 4) return "ต้องมีสี่มุมพอดี";

  for (const [x, y] of corners) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return "มุมไม่ใช่ตัวเลข";
    // เผื่อขอบเลยเฟรมนิดหน่อย — ใบที่ถ่ายชิดจนขอบหลุดออกไปมีจริง
    if (x < -0.05 || x > 1.05 || y < -0.05 || y > 1.05) return "มุมอยู่นอกภาพ";
  }

  /**
   * ต้องเป็นรูปนูน (convex) และวนทางเดียวกันตลอด
   *
   * ถ้าโมเดลสลับมุมสองมุม จะได้รูปโบว์ไทที่ยังคำนวณ homography ได้ ไม่ error
   * แต่ภาพที่ออกมาพลิกกลับด้าน — พังเงียบ ต้องดักด้วยเรขาคณิตเท่านั้น
   */
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i]!;
    const [bx, by] = corners[(i + 1) % 4]!;
    const [cx, cy] = corners[(i + 2) % 4]!;
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cross) < 1e-9) return "มุมเรียงเป็นเส้นตรง";
    const current = cross > 0 ? 1 : -1;
    if (sign === 0) sign = current;
    else if (sign !== current) return "สี่มุมไม่เป็นรูปนูน (น่าจะสลับมุมกัน)";
  }

  /**
   * พื้นที่แบบมีเครื่องหมาย (สูตรรองเท้าเชือก) — **เครื่องหมายสำคัญพอ ๆ กับขนาด**
   *
   * ในระบบพิกัดภาพที่แกน y ชี้ลง การวนตามทิศอ่าน (ซ้ายบน → ขวาบน → ขวาล่าง → ซ้ายล่าง)
   * ให้ค่าบวกเสมอ ถ้าได้ค่าลบแปลว่าโมเดลไล่มุมทวนเข็ม ซึ่ง **ยังนูนและวนสม่ำเสมอ**
   * จึงผ่านการตรวจข้างบนไปได้ทั้งที่ผลลัพธ์คือใบที่พลิกกลับด้านทั้งใบ
   *
   * เคยปล่อยผ่านจริงตอนทดสอบ: ใบออกมากลับด้าน ตัวหนังสือไทยอ่านไม่ออก
   * แต่ยัง "ดูเหมือนเกียรติบัตร" พอที่จะขึ้น Drive แล้วไปโผล่ในรายงานโดยไม่มีใครทัก
   *
   * ไม่แก้ให้เองด้วยการกลับลำดับ — [ก,ข,ค,ง] กลับเป็น [ง,ค,ข,ก] ได้ทิศถูกก็จริง
   * แต่เริ่มคนละมุม ผลคือใบที่หมุนผิดด้าน เดาแทนโมเดลไม่ได้ ตีตกแล้วใช้รูปเต็มปลอดภัยกว่า
   */
  let signedArea = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i]!;
    const [bx, by] = corners[(i + 1) % 4]!;
    signedArea += ax * by - bx * ay;
  }
  signedArea /= 2;

  if (signedArea < 0) return "มุมเรียงทวนเข็ม (ภาพจะกลับด้าน)";
  if (signedArea < MIN_AREA_RATIO) return "กรอบเล็กเกินไป น่าจะไม่ใช่ขอบกระดาษ";

  return null;
}

/**
 * แก้ระบบสมการเชิงเส้น n×n ด้วยการกำจัดแบบเกาส์ (เลือกตัวหลักมากสุด)
 *
 * ใช้แค่ที่นี่ที่เดียวและมีขนาดตายตัว 8×8 — ไม่คุ้มที่จะลง numeric library
 */
function solve(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row]![col]! / a[col]![col]!;
      if (factor === 0) continue;
      for (let k = col; k <= n; k++) a[row]![k]! -= factor * a[col]![k]!;
    }
  }

  return a.map((row, i) => row[n]! / row[i]!);
}

/**
 * หา homography ที่ส่งพิกัด **ปลายทาง → ต้นทาง**
 *
 * ทิศกลับด้านโดยตั้งใจ เพราะเราวนตามพิกเซลของภาพผลลัพธ์แล้วไปหยิบสีจากภาพต้นฉบับ
 * (inverse mapping) ถ้าทำทิศตรงจะเกิดรูโหว่ตรงที่ภาพถูกยืด
 */
function homography(
  dst: [number, number][],
  src: [number, number][],
): number[] | null {
  const matrix: number[][] = [];
  const rhs: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i]!;
    const [x, y] = src[i]!;
    matrix.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    rhs.push(x);
    matrix.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    rhs.push(y);
  }

  return solve(matrix, rhs);
}

export async function cropToQuad(
  input: Buffer,
  quad: Quad,
  options: { longestEdge?: number; quality?: number } = {},
): Promise<CropResult> {
  const longestEdge = options.longestEdge ?? 1920;
  const quality = options.quality ?? 88;

  const reason = validate(quad.corners);
  if (reason) {
    // คืนขนาดจริงของต้นฉบับ ไม่ใช่ศูนย์ — ผู้เรียกที่เผลอใช้ค่านี้จะได้ไม่หลงทาง
    const meta = await sharp(input).metadata();
    return {
      data: input,
      width: meta.width ?? 0,
      height: meta.height ?? 0,
      skipped: reason,
    };
  }

  /**
   * ขยายกรอบเผื่อไว้ก่อนตัด — ไม่หนีบกลับเข้าเฟรม
   *
   * มุมที่ล้นออกนอกภาพจะไปหยิบพิกเซลขอบมาซ้ำ (ดูการหนีบในลูปข้างล่าง)
   * ได้แถบสีขอบบาง ๆ ซึ่งยอมรับได้ ส่วนการหนีบมุมกลับเข้ามาจะบิดรูปทรง
   * ให้ไม่เป็นสี่เหลี่ยมอีกต่อไป แล้วทั้งใบเบี้ยว
   */
  const cx = quad.corners.reduce((sum, [x]) => sum + x, 0) / 4;
  const cy = quad.corners.reduce((sum, [, y]) => sum + y, 0) / 4;
  const grown = quad.corners.map(
    ([x, y]) =>
      [cx + (x - cx) * (1 + MARGIN), cy + (y - cy) * (1 + MARGIN)] as [
        number,
        number,
      ],
  );

  /**
   * หมุนตาม EXIF ก่อนเสมอ — มุมที่โมเดลอ่านมาจากภาพที่หมุนแล้ว ต้องอยู่ระบบพิกัดเดียวกัน
   *
   * ย่อต้นทางลงก่อนแปลงเป็น raw เพราะ raw ไม่บีบอัดเลย ภาพจากมือถือรุ่นใหม่
   * 3000×5300 กินหน่วยความจำ ~48MB ต่อใบ และ API กับ worker อยู่ process เดียวกัน
   * บน VPS 2GB เผื่อไว้สองเท่าของขนาดผลลัพธ์ก็เกินพอสำหรับการสุ่มแบบ bilinear
   * (พิกัดที่รับมาเป็นสัดส่วน 0–1 จึงไม่เปลี่ยนความหมายเมื่อย่อ)
   */
  const source = await sharp(input)
    .rotate()
    .resize({
      width: longestEdge * 2,
      height: longestEdge * 2,
      fit: "inside",
      withoutEnlargement: true,
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sw = source.info.width;
  const sh = source.info.height;
  const channels = source.info.channels;
  const pixels = source.data;

  const src = grown.map(([x, y]) => [x * sw, y * sh] as [number, number]);

  /**
   * ขนาดผลลัพธ์: ตรึง **สัดส่วน** ไว้ที่ A4 แต่เลือก **แนว** จากความยาวขอบที่วัดได้
   *
   * สัดส่วนที่วัดจากภาพเฉียงเชื่อไม่ได้ — ด้านที่อยู่ไกลกล้องสั้นกว่าด้านที่อยู่ใกล้เสมอ
   * ยิ่งเฉียงยิ่งเพี้ยน ตรึงไว้ที่ A4 จึงผิดน้อยกว่า และผิดเท่ากันทุกใบ ซึ่งดีต่อรายงาน
   *
   * แต่ "แนวไหน" เชื่อได้ เพราะต้องผิดถึงเท่าตัวกว่าจะสลับแนวผิด — เดิมตรึงเป็น
   * แนวนอนตายตัว แล้วเกียรติบัตรแนวตั้ง (พบน้อยแต่มีจริง ดูคอมเมนต์ใน images.ts)
   * ถูกบีบให้เตี้ยลงจนตัวหนังสือผิดสัดส่วนทั้งใบ
   *
   * เฉลี่ยขอบตรงข้ามกันก่อนเทียบ — ขอบเดียวสั้นเพราะมุมกล้องได้ แต่ทั้งคู่สั้นไม่ได้
   */
  const edge = (a: number, b: number): number => {
    const [ax, ay] = src[a]!;
    const [bx, by] = src[b]!;
    return Math.hypot(bx - ax, by - ay);
  };
  const acrossText = (edge(0, 1) + edge(3, 2)) / 2;
  const downText = (edge(0, 3) + edge(1, 2)) / 2;
  const landscape = acrossText >= downText;

  const dw = Math.round(landscape ? longestEdge : longestEdge / A4_RATIO);
  const dh = Math.round(landscape ? longestEdge / A4_RATIO : longestEdge);

  const dst: [number, number][] = [
    [0, 0],
    [dw, 0],
    [dw, dh],
    [0, dh],
  ];

  const h = homography(dst, src);
  if (!h) {
    return { data: input, width: 0, height: 0, skipped: "คำนวณ homography ไม่ได้" };
  }
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
    number, number, number, number, number, number, number, number,
  ];

  /**
   * ตัวหารต้องเป็นบวกทั่วทั้งภาพผลลัพธ์
   *
   * ถ้ามันข้ามศูนย์ที่ไหนสักแห่ง พิกัดต้นทางจะพุ่งเป็นอนันต์ แล้ว fx/fy กลายเป็น NaN
   * ซึ่งเขียนลง Buffer ได้เป็น 0 เฉย ๆ — ได้แถบดำโดยไม่มี error ให้เห็น
   * ตัวหารเป็นฟังก์ชันเชิงเส้นของ (u, v) ค่าต่ำสุดจึงอยู่ที่มุมเสมอ เช็คสี่มุมพอ
   */
  for (const [u, v] of dst) {
    if (!(h6 * u + h7 * v + 1 > 1e-9)) {
      return { data: input, width: 0, height: 0, skipped: "กรอบบิดจนคำนวณไม่ได้" };
    }
  }

  const out = Buffer.alloc(dw * dh * 3);
  const maxX = sw - 1;
  const maxY = sh - 1;

  for (let v = 0; v < dh; v++) {
    for (let u = 0; u < dw; u++) {
      const denom = h6 * u + h7 * v + 1;
      const x = (h0 * u + h1 * v + h2) / denom;
      const y = (h3 * u + h4 * v + h5) / denom;

      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;

      // หนีบพิกัดไว้ในภาพ — มุมที่เลยขอบเฟรมนิดหน่อยรับได้ (ดู validate)
      const cx0 = x0 < 0 ? 0 : x0 > maxX ? maxX : x0;
      const cy0 = y0 < 0 ? 0 : y0 > maxY ? maxY : y0;
      const cx1 = x0 + 1 < 0 ? 0 : x0 + 1 > maxX ? maxX : x0 + 1;
      const cy1 = y0 + 1 < 0 ? 0 : y0 + 1 > maxY ? maxY : y0 + 1;

      /**
       * ๔ พิกเซลรอบ ๆ ถ่วงน้ำหนัก (bilinear) — ไม่งั้นตัวหนังสือไทยที่เส้นบางอยู่แล้ว
       * จะหยักจนสระกับวรรณยุกต์อ่านไม่ออก
       *
       * คิดดัชนีกับน้ำหนักครั้งเดียวแล้วใช้ทั้งสามช่องสี — เดิมสร้างฟังก์ชันปิดใหม่
       * ในลูปชั้นในสุด จึงสร้างทิ้ง ๘ ล้านครั้งต่อใบ
       */
      const i00 = (cy0 * sw + cx0) * channels;
      const i10 = (cy0 * sw + cx1) * channels;
      const i01 = (cy1 * sw + cx0) * channels;
      const i11 = (cy1 * sw + cx1) * channels;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const o = (v * dw + u) * 3;
      for (let c = 0; c < 3; c++) {
        out[o + c] = Math.round(
          pixels[i00 + c]! * w00 +
            pixels[i10 + c]! * w10 +
            pixels[i01 + c]! * w01 +
            pixels[i11 + c]! * w11,
        );
      }
    }
  }

  const jpeg = await sharp(out, { raw: { width: dw, height: dh, channels: 3 } })
    .jpeg({ quality })
    .toBuffer();

  return { data: jpeg, width: dw, height: dh, skipped: null };
}
