import { z } from "zod";

/** ช่องทางที่งานเข้ามา */
export const taskSourceSchema = z.enum(["api", "cli", "discord", "line"]);
export type TaskSource = z.infer<typeof taskSourceSchema>;

export const taskStatusSchema = z.enum([
  "queued",
  "running",
  "done",
  "failed",
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** ชนิดของ event ใน timeline ของ task (ใช้แสดงบน Dashboard ภายหลัง) */
export const taskEventTypeSchema = z.enum([
  "queued",
  /** ถูกส่งกลับเข้าคิวเพราะเซิร์ฟเวอร์รีสตาร์ตระหว่างทำงาน */
  "requeued",
  "started",
  "tool_call",
  "model_call",
  /** แนบความจำรายตัวเข้างานใบนี้ (data.noteIds บอกว่าข้อไหนบ้าง) */
  "memory",
  "completed",
  "failed",
]);
export type TaskEventType = z.infer<typeof taskEventTypeSchema>;

/** body ของ POST /api/tasks (ฟิลด์ที่ไม่ใช่ไฟล์) */
export const createTaskInputSchema = z.object({
  input: z.string().min(1, "ต้องมีข้อความคำสั่ง"),
  agentId: z.string().min(1).optional(),
  source: taskSourceSchema.default("api"),
  sourceRef: z.string().optional(),
  /** task ก่อนหน้าในบทสนทนาเดียวกัน — ใช้ต่อ context ใน Discord thread */
  parentTaskId: z.uuid().optional(),
});
export type CreateTaskInput = z.infer<typeof createTaskInputSchema>;

export interface TaskFileDTO {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface TaskEventDTO {
  id: string;
  type: TaskEventType;
  message: string | null;
  data: unknown;
  createdAt: string;
}

export interface TaskDTO {
  id: string;
  source: TaskSource;
  sourceRef: string | null;
  parentTaskId: string | null;
  agentId: string;
  input: string;
  status: TaskStatus;
  result: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  files?: TaskFileDTO[];
  events?: TaskEventDTO[];
}

export interface AgentDTO {
  id: string;
  name: string;
  description: string;
  model: string;
  /** null = ไม่ได้กำหนด (model บางตัวไม่รองรับ effort) */
  effort: string | null;
  tools: string[];
}

export interface UsageSummaryDTO {
  day: string;
  agentId: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

/** สถานะที่ถือว่างานจบแล้ว ไม่ต้อง poll ต่อ */
export const TERMINAL_STATUSES: readonly TaskStatus[] = ["done", "failed"];

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
