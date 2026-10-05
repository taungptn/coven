import { makeAskAgent } from "./impl/ask-agent.js";
import { makeDelegate } from "./impl/delegate.js";
import { makeFindStaff } from "./impl/find-staff.js";
import { makeForgetWork } from "./impl/forget-work.js";
import { makeAskPortfolioFiles } from "./impl/ask-portfolio-files.js";
import { makeListTaskFiles } from "./impl/list-task-files.js";
import { makeLogWork } from "./impl/log-work.js";
import { makeReadTaskFile } from "./impl/read-task-file.js";
import { makeRemember } from "./impl/remember.js";
import { makeSaveCertificateDraft } from "./impl/save-certificate-draft.js";
import { makeSearchRecords } from "./impl/search-records.js";
import { makeSaveDocx } from "./impl/save-docx.js";
import { makeSaveOutput } from "./impl/save-output.js";
import { makeSearchPortfolio } from "./impl/search-portfolio.js";
import { makeWriteBoardNote } from "./impl/write-board-note.js";
import { TOOL_NAMES, type ToolContext, type ToolName } from "./types.js";

/** tool ที่สร้างเสร็จแล้ว พร้อมส่งให้ toolRunner */
export type BuiltTool =
  | ReturnType<typeof makeDelegate>
  | ReturnType<typeof makeAskAgent>
  | ReturnType<typeof makeWriteBoardNote>
  | ReturnType<typeof makeRemember>
  | ReturnType<typeof makeSearchRecords>
  | ReturnType<typeof makeFindStaff>
  | ReturnType<typeof makeListTaskFiles>
  | ReturnType<typeof makeReadTaskFile>
  | ReturnType<typeof makeSaveOutput>
  | ReturnType<typeof makeSaveDocx>
  | Awaited<ReturnType<typeof makeSaveCertificateDraft>>
  | Awaited<ReturnType<typeof makeLogWork>>
  | Awaited<ReturnType<typeof makeSearchPortfolio>>
  | ReturnType<typeof makeForgetWork>
  | ReturnType<typeof makeAskPortfolioFiles>;

// บาง tool ต้องอ่านฐานข้อมูลตอนสร้าง (เช่นแนบรายชื่อชนิดกิจกรรมปัจจุบัน)
const FACTORIES: Record<
  ToolName,
  (ctx: ToolContext) => BuiltTool | Promise<BuiltTool>
> = {
  delegate: makeDelegate,
  ask_agent: makeAskAgent,
  write_board_note: makeWriteBoardNote,
  remember: makeRemember,
  search_records: makeSearchRecords,
  find_staff: makeFindStaff,
  list_task_files: makeListTaskFiles,
  read_task_file: makeReadTaskFile,
  save_output: makeSaveOutput,
  save_docx: makeSaveDocx,
  save_certificate_draft: makeSaveCertificateDraft,
  log_work: makeLogWork,
  search_portfolio: makeSearchPortfolio,
  forget_work: makeForgetWork,
  ask_portfolio_files: makeAskPortfolioFiles,
};

/**
 * สร้าง tool เฉพาะที่ agent ตัวนั้นได้รับอนุญาต — จุดบังคับสิทธิ์ระดับโค้ด
 *
 * agent ไม่เคยเห็น tool ที่อยู่นอก allowlist เลย ต่อให้ system prompt
 * ถูก inject ให้เรียกก็เรียกไม่ได้ เพราะ tool ไม่ถูกส่งไปกับ request
 * เช่น น้องมุดสัง เห็นแค่ ๒ ตัว จึงทำอะไรนอกจากอ่านใบแล้วบันทึกไม่ได้เลย
 */
export async function buildToolsForAgent(
  allowedTools: readonly string[],
  ctx: ToolContext,
): Promise<BuiltTool[]> {
  const tools: BuiltTool[] = [];

  for (const name of allowedTools) {
    if (!isKnownTool(name)) {
      throw new Error(
        `agent ประกาศ tool ที่ไม่รู้จัก: "${name}" (tool ที่มี: ${TOOL_NAMES.join(", ")})`,
      );
    }
    tools.push(await FACTORIES[name](ctx));
  }

  return tools;
}

function isKnownTool(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name);
}
