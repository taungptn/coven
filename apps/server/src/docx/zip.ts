import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";

/**
 * ตัวเขียนไฟล์ ZIP เท่าที่ .docx ต้องใช้ — ไม่ลง dependency เพิ่ม
 *
 * .docx คือ ZIP ที่มี XML อยู่ข้างใน ไม่มีอะไรมากกว่านั้น ส่วนไลบรารีทำเอกสาร
 * ที่มีอยู่ในโลกกิน RAM และพื้นที่หลายสิบเมกะไบต์เพื่อความสามารถที่เราไม่ได้ใช้
 * (VPS มี 2GB) และยังคุมขนาดตัวอักษรกับชื่อฟอนต์ได้ไม่ตรงเท่าเขียน XML เอง
 *
 * รองรับเฉพาะสิ่งที่ Word ต้องการจริง: deflate + central directory
 * ไม่รองรับ zip64 เพราะเอกสารหนึ่งฉบับไม่มีทางแตะ 4GB
 */

interface Entry {
  name: string;
  data: Buffer;
  /** true = เก็บดิบ ไม่บีบ — รูป JPEG/PNG บีบซ้ำแล้วใหญ่ขึ้น เสียเวลาเปล่า */
  store?: boolean;
}

/**
 * CRC-32 ตามมาตรฐาน ZIP
 *
 * ตารางสร้างครั้งเดียวตอนโหลดไฟล์ ไม่ใช่ทุกครั้งที่เรียก — รายงานทั้งโรงเรียน
 * มีไฟล์ในซิปเป็นร้อย สร้างตารางใหม่ทุกไฟล์คือการคำนวณทิ้งเปล่า ๆ 256 รอบต่อไฟล์
 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

/**
 * เวลาในรูปแบบ MS-DOS ที่ ZIP ใช้
 *
 * ตรึงไว้ที่ค่าคงที่ ไม่ใช้เวลาจริง — ไฟล์เนื้อหาเดียวกันจะได้ไบต์เหมือนกันทุกครั้ง
 * ทำให้เทสต์เทียบผลได้ตรง ๆ และ Word ไม่เคยสนใจค่านี้เลย
 */
const DOS_TIME = 0;
const DOS_DATE = 0x21; // 1 ม.ค. 1980 — ค่าต่ำสุดที่ถูกต้องตามรูปแบบ

export function buildZip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const crc = crc32(entry.data);
    const stored = entry.store === true;
    const body = stored ? entry.data : deflateRawSync(entry.data, { level: 6 });

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // ต้องใช้ตัวอ่านรุ่น 2.0 ขึ้นไป
    local.writeUInt16LE(0x0800, 6); // ชื่อไฟล์เป็น UTF-8
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBuf, end]);
}

/** ชื่อไฟล์รูปในซิป ต้องไม่ชนกันเมื่อรูปเดียวกันถูกใช้หลายที่ */
export function mediaName(data: Buffer, extension: string): string {
  return createHash("sha1").update(data).digest("hex").slice(0, 16) + extension;
}
