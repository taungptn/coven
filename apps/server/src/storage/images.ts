import sharp from "sharp";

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
 *
 * เคยมีชั้นตัดกรอบเกียรติบัตรตามสี่มุมที่โมเดลอ่านได้ต่อท้ายตรงนี้ — ถอดออกแล้ว
 * เพราะของจริงตัดพลาดบ่อยเกินกว่าจะคุ้ม และใบที่ตัดพลาดคือใบเสียที่กู้ไม่ได้
 * ภาพเต็มใช้งานได้ปกติอยู่แล้ว การเก็บทั้งใบจึงเป็นทางที่ผิดพลาดไม่ได้
 */
const LONGEST_EDGE = 1920;
const JPEG_QUALITY = 88;

export interface NormalizedImage {
  data: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export async function normalizeForDrive(input: Buffer): Promise<NormalizedImage> {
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

/**
 * ย่อรูปไว้ให้โมเดลอ่าน — **ต่างจาก normalizeForDrive ที่ขยายทุกใบให้เท่ากัน**
 *
 * โมเดลคิดโทเคนตามจำนวนพิกเซล ขยายรูปเล็กเป็น 1920 คือจ่ายเพิ่มโดยไม่ได้รายละเอียดเพิ่ม
 * (วัดจริง: รูป 256 px ที่ขยายแล้วกิน 5,197 โทเคน) · 1280 ยังอ่านตัวหนังสือบนเกียรติบัตรออก
 * และไม่ขยายใบที่เล็กกว่านั้น
 */
const READING_EDGE = 1280;

export async function shrinkForReading(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .rotate()
    .resize({
      width: READING_EDGE,
      height: READING_EDGE,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer();
}
