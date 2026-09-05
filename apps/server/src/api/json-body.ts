import type { FastifyInstance } from "fastify";

/**
 * ยอมรับ DELETE ที่ประกาศว่าเป็น JSON แต่ไม่มี body
 *
 * ตัวแยก JSON มาตรฐานของ Fastify โยน FST_ERR_CTP_EMPTY_JSON_BODY ทิ้งตั้งแต่ยังไม่ถึง route
 * ซึ่งเจอง่ายมาก เพราะตัวช่วยเรียก API ฝั่งหน้าเว็บมักตั้ง content-type ไว้ทุกคำขอ
 * แล้ว DELETE ก็ไม่มี body ตามธรรมชาติ — ปุ่มลบทุกปุ่มพังพร้อมกันโดยไม่มีอะไรบอกสาเหตุ
 *
 * ต้องเรียกก่อนลงทะเบียน route และไม่กระทบ /webhook/line
 * เพราะ route นั้นตั้งตัวแยกของตัวเองไว้ใน plugin ย่อยที่แยกขอบเขตออกไปแล้ว
 */
export function allowEmptyJsonBody(app: FastifyInstance): void {
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (_request, body, done) => {
      const text = typeof body === "string" ? body.trim() : "";
      if (text.length === 0) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(text));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );
}
