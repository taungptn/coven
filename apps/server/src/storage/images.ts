import sharp from "sharp";

import { cropToQuad, type Quad } from "./perspective.js";

/**
 * ทำให้ภาพที่เก็บบน Drive มีขนาดเดียวกันทุกใบ
 *
 * ที่ต้องเท่ากันเพราะปลายทางคือการแนบในรายงาน — ภาพคละขนาดทำให้เอกสารดูไม่เรียบร้อย
 * หรือถ้าบังคับความกว้างในเอกสาร ใบเล็กจะถูกยืดจนแตก
 *
 * ใช้ "ด้านยาวสุด" ไม่ใช่ความกว้าง เพราะเกียรติบัตรแนวตั้ง (ซึ่งพบน้อยแต่มีได้)
 * ถ้าบังคับความกว้าง 1920 จะสูงเกิน 2700 กินทั้งหน้ากระดาษ
 *
 * **ขยายใบที่เล็กกว่าด้วย** ไม่ใช่แค่ย่อใบใหญ่ — ไม่งั้นก็ยังไม่เท่ากันอยู่ดี
 * การขยายไม่เพิ่มรายละเอียด แต่ Lanczos ให้ผลที่เรียบพอจนตาแยกไม่ออกในเอกสาร
 */
const LONGEST_EDGE = 1920;
const JPEG_QUALITY = 88;

export interface NormalizedImage {
  data: Buffer;
  mimeType: string;
  width: number;
  height: number;
  /** ตัดตามกรอบเกียรติบัตรได้ไหม — false ทั้งเมื่อไม่ได้ส่งกรอบมาและเมื่อกรอบใช้ไม่ได้ */
  cropped: boolean;
  /** ส่งกรอบมาแล้วแต่ไม่ได้ตัด เพราะอะไร — null เมื่อไม่ได้ส่งกรอบมาตั้งแต่แรก */
  cropSkipped: string | null;
}

/**
 * @param quad กรอบเกียรติบัตรสี่มุมจากที่โมเดลอ่านได้ — ไม่ส่งมาก็ย่อเฉย ๆ เหมือนเดิม
 *
 * ตัดแล้วได้ขนาดตรงตามมาตรฐานอยู่แล้ว จึงคืนผลจากการตัดไปตรง ๆ ไม่ย่อซ้ำ —
 * ย่อซ้ำหมายถึงเข้ารหัส JPEG สองรอบ ซึ่งเสียรายละเอียดของตัวหนังสือไทยฟรี ๆ
 */
export async function normalizeForDrive(
  input: Buffer,
  quad?: Quad,
): Promise<NormalizedImage> {
  if (quad) {
    const cropped = await cropToQuad(input, quad, {
      longestEdge: LONGEST_EDGE,
      quality: JPEG_QUALITY,
    });
    if (!cropped.skipped) {
      return {
        data: cropped.data,
        mimeType: "image/jpeg",
        width: cropped.width,
        height: cropped.height,
        cropped: true,
        cropSkipped: null,
      };
    }
    console.warn("[images] ไม่ได้ตัดตามกรอบ: " + cropped.skipped);
    return { ...(await normalize(input)), cropped: false, cropSkipped: cropped.skipped };
  }

  return { ...(await normalize(input)), cropped: false, cropSkipped: null };
}

async function normalize(
  input: Buffer,
): Promise<Omit<NormalizedImage, "cropped" | "cropSkipped">> {
  const output = await sharp(input)
    // รูปจากกล้องเก็บทิศทางไว้ใน EXIF ไม่ใช่ในพิกเซล — ต้องหมุนตามก่อนย่อ
    // ไม่งั้น EXIF หายไปตอนเข้ารหัสใหม่ แล้วภาพจะตะแคงบน Drive
    .rotate()
    .resize({
      width: LONGEST_EDGE,
      height: LONGEST_EDGE,
      fit: "inside",
      withoutEnlargement: false,
      kernel: "lanczos3",
    })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer({ resolveWithObject: true });

  return {
    data: output.data,
    mimeType: "image/jpeg",
    width: output.info.width,
    height: output.info.height,
  };
}
