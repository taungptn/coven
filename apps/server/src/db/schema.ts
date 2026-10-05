import {
  bigint,
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** api | cli | discord (อนาคต: line) */
    source: text("source").notNull(),
    /** อ้างอิงต้นทาง เช่น discord channel/thread id */
    sourceRef: text("source_ref"),
    /**
     * ข้อความต้นทางที่ทำให้เกิดงานนี้ (Discord message id)
     * ใช้ตอบกลับแบบ reply ใต้คำถามเดิม ให้ตามเรื่องได้แม้มีหลายงานค้างพร้อมกัน
     */
    sourceMessageId: text("source_message_id"),
    /** task ก่อนหน้าในบทสนทนาเดียวกัน ใช้ต่อ context */
    parentTaskId: uuid("parent_task_id"),
    /**
     * งานชิ้นแรกของกลุ่ม — ตัวแม่ชี้หาตัวเอง ลูกทุกชั้นชี้หาตัวแม่ตัวเดียวกัน
     * ใช้รวมค่าใช้จ่ายทั้งกลุ่ม ผูกกระดานงาน และเรียงขั้นในสายพาน
     * โดยไม่ต้องไต่ parent_task_id ทีละชั้น
     */
    rootTaskId: uuid("root_task_id"),
    /** ชื่อขั้นในสายพาน เช่น "ร่างหนังสือ" — null = งานเดี่ยว ไม่ได้เป็นสายพาน */
    stage: text("stage"),
    /** ลำดับขั้นในกลุ่ม เริ่มที่ ๑ ที่ตัวแม่ */
    stageNo: integer("stage_no"),
    /** เพดานค่าใช้จ่ายเฉพาะงานชิ้นนี้ (ตั้งที่ตัวแม่) null = ใช้เพดานกลาง */
    budgetUsd: numeric("budget_usd", { precision: 12, scale: 6 }),
    agentId: text("agent_id").notNull(),
    input: text("input").notNull(),
    /** queued | running | done | failed */
    status: text("status").notNull().default("queued"),
    result: text("result"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("tasks_status_idx").on(table.status),
    index("tasks_created_at_idx").on(table.createdAt),
    index("tasks_source_ref_idx").on(table.sourceRef),
    index("tasks_root_task_id_idx").on(table.rootTaskId),
  ],
);

/**
 * กระดานงาน — ของกลางของ "งานหนึ่งชิ้น" ที่ทุกตัวในกลุ่มเห็นร่วมกัน
 *
 * จบงานคือกระดานปิด ไม่มีอะไรไหลเข้าความจำถาวรของเอเจ้นท์โดยอัตโนมัติ
 * แถวส่วนใหญ่ระบบเขียนเอง (บรีฟตอนส่งต่อ + ผลตอนเสร็จ) เอเจ้นท์จึงเห็น
 * ร่องรอยทั้งสายโดยไม่ต้องเสียเทิร์นเรียก tool อ่าน
 */
export const boardNotes = pgTable(
  "board_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rootTaskId: uuid("root_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    agentId: text("agent_id").notNull(),
    /** brief | result | note */
    kind: text("kind").notNull().default("note"),
    title: text("title"),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("board_notes_root_idx").on(table.rootTaskId, table.createdAt)],
);

/**
 * โปรเจกต์ = กล่องที่ปิดได้ · หนึ่งเธรดใน Discord = หนึ่งโปรเจกต์
 *
 * ชั้นกลางระหว่างกระดานงาน (หายพร้อมงานชิ้นเดียว) กับความรู้ถาวร (ติดตัวตลอดไป)
 * โน้ตในกล่องเขียนได้อิสระเพราะเดี๋ยวกล่องก็ปิด — ปิดแล้วหยุดแนบ แต่ไม่ได้ลบ
 */
export const projects = pgTable("projects", {
  /** id ของเธรด (tasks.source_ref) */
  sourceRef: text("source_ref").primaryKey(),
  title: text("title"),
  /** open | closed */
  status: text("status").notNull().default("open"),
  /** "อย่าเอาความรู้เดิมมาใช้" — ไม่แนบความจำถาวรของเอเจ้นท์ในกล่องนี้ */
  ignoreKnowledge: boolean("ignore_knowledge").notNull().default(false),
  /** "จำไว้เลย" — สิ่งที่จดในกล่องนี้ข้ามขั้นรออนุมัติ */
  autoApprove: boolean("auto_approve").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

export const projectNotes = pgTable(
  "project_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceRef: text("source_ref")
      .notNull()
      .references(() => projects.sourceRef, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    title: text("title"),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("project_notes_ref_idx").on(table.sourceRef, table.createdAt)],
);

/**
 * ค่าเอเจ้นท์ที่ถูกแก้จากหน้าเว็บ — ค่าเริ่มต้นยังอยู่ในไฟล์นิยามในโค้ดเสมอ
 * เก็บเฉพาะฟิลด์ที่แก้ · "คืนค่าเดิม" = ลบแถวทิ้ง
 */
export const agentOverrides = pgTable("agent_overrides", {
  agentId: text("agent_id").primaryKey(),
  fields: jsonb("fields").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** ประวัติทุกครั้งที่กดบันทึก — ย้อนกลับได้คลิกเดียว */
export const agentVersions = pgTable(
  "agent_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id").notNull(),
    fields: jsonb("fields").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("agent_versions_agent_idx").on(table.agentId, table.createdAt)],
);

/**
 * ไฟล์รายงาน .docx ที่สร้างตามคำขอ — อยู่ได้ ๒๔ ชั่วโมงแล้วถูกลบทั้งแถวและทั้งไฟล์
 *
 * ต้องมีตารางจริง ไม่ใช่วางไฟล์ไว้เฉย ๆ เพราะลิงก์ต้องเดาไม่ได้และหมดอายุได้
 * อ้างด้วยชื่อไฟล์ตรง ๆ เมื่อไหร่ คนที่เคยได้ลิงก์หนึ่งครั้งก็เดาของคนอื่นได้
 */
export const reportFiles = pgTable(
  "report_files",
  {
    token: text("token").primaryKey(),
    filename: text("filename").notNull(),
    storagePath: text("storage_path").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    requestedByStaffId: integer("requested_by_staff_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("report_files_expires_idx").on(table.expiresAt)],
);

/** เนื้อไฟล์สกิลที่ถูกแก้จากหน้าเว็บ — เอเจ้นท์แก้ของตัวเองไม่ได้ มีแต่เจ้าของระบบ */
export const skillOverrides = pgTable("skill_overrides", {
  name: text("name").primaryKey(),
  body: text("body").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * ความจำรายตัวของเอเจ้นท์ — ความรู้งาน ไม่ใช่ข้อมูลจริง
 *
 * ข้อมูลจริง (ใครมีผลงานอะไร) อยู่ในตารางของมันเอง ห้ามให้เอเจ้นท์จำเอง
 * ไม่งั้นจะมีความจริงสองชุดที่ขัดกันโดยไม่มีใครรู้ว่าอันไหนถูก
 *
 * โน้ตติดตัวเอเจ้นท์ไปตลอด (ต่างจากกระดานงานที่ปิดพร้อมงาน) จึงต้องผ่าน
 * การอนุมัติของเจ้าของระบบก่อนถูกแนบเข้างานจริง
 */
export const agentNotes = pgTable(
  "agent_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id").notNull(),
    /** pending | approved | archived */
    status: text("status").notNull().default("pending"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** ปักหมุด = ได้แนบก่อนเสมอเมื่อชนเพดานโทเค็น */
    pinned: boolean("pinned").notNull().default(false),
    /** เขียนแทนโน้ตเก่าข้อไหน — ยุบของซ้ำให้เหลือข้อเดียวที่เขียนดี */
    replacesId: uuid("replaces_id"),
    sourceTaskId: uuid("source_task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (table) => [
    index("agent_notes_agent_idx").on(
      table.agentId,
      table.status,
      table.pinned,
      table.createdAt,
    ),
  ],
);

/**
 * ห้อง → เอเจ้นท์ที่รับงานจากห้องนั้น
 *
 * ค่าเริ่มต้นอยู่ในโค้ด ตารางนี้เก็บเฉพาะเส้นทางที่ถูกแก้แล้ว
 * "คืนค่าเดิม" = ลบแถวทิ้ง (แบบเดียวกับ message_templates)
 */
export const agentRoutes = pgTable("agent_routes", {
  channelId: text("channel_id").primaryKey(),
  agentId: text("agent_id").notNull(),
  /** ชื่อห้องไว้ให้คนอ่านออก — id ของ Discord จำไม่ได้ */
  label: text("label"),
  /** "chat" = ห้องคุย · "notices" = ห้องแจ้งหนังสือใหม่จาก MyOffice (มีได้ห้องเดียว) */
  kind: text("kind").notNull().default("chat"),
  /** ข้อความเรื่องใหม่ในห้องนี้เปิดเธรดของตัวเองอัตโนมัติ (ห้องทำงาน) */
  autoThread: boolean("auto_thread").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const taskFiles = pgTable(
  "task_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    /** path จริงบนดิสก์ — เก็บไฟล์ต้นฉบับไว้เป็นหลักฐาน */
    storagePath: text("storage_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("task_files_task_id_idx").on(table.taskId)],
);

export const taskEvents = pgTable(
  "task_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** queued | requeued | started | tool_call | model_call | completed | failed */
    type: text("type").notNull(),
    message: text("message"),
    data: jsonb("data"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("task_events_task_id_idx").on(table.taskId)],
);

export const modelUsage = pgTable(
  "model_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    agentId: text("agent_id").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    /** คิดเป็น USD ตอนบันทึก — ราคาอนาคตเปลี่ยนไม่กระทบข้อมูลเก่า */
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 })
      .notNull()
      .default("0"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("model_usage_task_id_idx").on(table.taskId),
    index("model_usage_created_at_idx").on(table.createdAt),
  ],
);

export const monitoredDocuments = pgTable(
  "monitored_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** แฟ้มต้นทาง: tkk2 = หนังสือราชการ, tkk3 = หนังสือเวียน */
    source: text("source").notNull(),
    /** id จากลิงก์ popup ของ MyOffice — คงที่ ต่างจากเลขลำดับที่เลื่อนได้ */
    externalId: text("external_id").notNull(),
    title: text("title").notNull(),
    sender: text("sender"),
    regNumber: text("reg_number"),
    receiptNo: text("receipt_no"),
    sentAtText: text("sent_at_text"),
    detailUrl: text("detail_url").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (table) => [
    unique("monitored_documents_unique").on(table.source, table.externalId),
    index("monitored_documents_notified_idx").on(table.notifiedAt),
  ],
);

export const myofficeSourceState = pgTable("myoffice_source_state", {
  source: text("source").primaryKey(),
  seededAt: timestamp("seeded_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * ทะเบียนบุคลากร — DDL จริงอยู่ที่ 0004_staff.sql ไฟล์นี้เป็นแค่ "หน้าตา" ให้ Drizzle รู้จัก
 * เพื่อให้ join กับตารางฝั่ง LINE ได้แบบมี type
 *
 * แก้คอลัมน์ตรงนี้ไม่เปลี่ยนฐานข้อมูล ต้องเขียน migration ใหม่เสมอ
 * (repo นี้เขียน migration ด้วยมือ ไม่ได้ใช้ drizzle-kit generate)
 * ประกาศเฉพาะคอลัมน์ที่ฝั่งแอปใช้จริง ไม่ต้องครบทุกช่อง
 */
export const staff = pgTable("staff", {
  id: serial("id").primaryKey(),
  prefix: text("prefix"),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  jobTitle: text("job_title"),
  positionId: integer("position_id"),
  standingId: integer("standing_id"),
  subjectGroupId: integer("subject_group_id"),
  /**
   * ลำดับผู้รักษาการแทนผู้อำนวยการ — ๑ คือคนแรกที่ลงนามแทนเมื่อ ผอ. ไม่อยู่
   * null = ไม่อยู่ในลำดับ (คนส่วนใหญ่)
   */
  actingOrder: integer("acting_order"),
  /** รหัส ๖ หลักที่ผู้ดูแลตั้งและแจกให้ครู — ยังไม่ได้ใช้ยืนยันตัวตนที่ไหน */
  pin: text("pin"),
  phone: text("phone"),
  email: text("email"),
  isActive: boolean("is_active").notNull().default(true),
});

/**
 * ตำแหน่ง · ฝ่าย/กลุ่มงาน · กลุ่มสาระ — DDL จริงอยู่ที่ 0004_staff.sql
 *
 * ทั้งสามตารางมีมาตั้งแต่ตอนนำเข้าทะเบียนบุคลากร แต่ไม่เคยมีโค้ดฝั่งแอปอ่าน
 * เพิ่งมาใช้ตอนประกอบบริบทโรงเรียนให้เอเจ้นท์ร่างหนังสือ (db/school.ts)
 */
export const positions = pgTable("positions", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
});

/** วิทยฐานะ — ชำนาญการ · ชำนาญการพิเศษ · เชี่ยวชาญ */
export const academicStandings = pgTable("academic_standings", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  sort: integer("sort").notNull().default(0),
});

export const departments = pgTable("departments", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  headStaffId: integer("head_staff_id"),
  sort: integer("sort").notNull().default(0),
});

export const subjectGroups = pgTable("subject_groups", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  headStaffId: integer("head_staff_id"),
  sort: integer("sort").notNull().default(0),
});

export const staffLineAccounts = pgTable(
  "staff_line_accounts",
  {
    lineUserId: text("line_user_id").primaryKey(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    displayName: text("display_name"),
    claimedName: text("claimed_name"),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [
    unique("staff_line_accounts_staff_unique").on(table.staffId),
    index("staff_line_accounts_staff_idx").on(table.staffId),
  ],
);

/**
 * ชนิดกิจกรรม — ตารางรหัสของทั้งสองประเภท
 * เพิ่ม/แก้ชื่อได้จากหน้า dashboard โดยไม่ต้องเขียน migration
 */
export const recordKinds = pgTable(
  "record_kinds",
  {
    id: serial("id").primaryKey(),
    /** development = การพัฒนาตนเองและวิชาชีพ | honor = รางวัล/ยกย่องเชิดชูเกียรติ */
    recordType: text("record_type").notNull(),
    name: text("name").notNull(),
    sort: integer("sort").notNull().default(0),
  },
  (table) => [unique("record_kinds_unique").on(table.recordType, table.name)],
);

/**
 * คำสั่งไปราชการ — DDL จริงอยู่ที่ 0015_travel_orders.sql
 *
 * แถวนี้คือแหล่งความจริงของรายละเอียดงานสำหรับรายการที่ผูกกับคำสั่ง
 * ครูหลายคนในคำสั่งเดียวกันมีคนละแถวใน teacher_records แต่ชื่อเรื่อง สถานที่ วันที่
 * อ่านจากที่นี่ที่เดียว แก้ทีเดียวจึงเปลี่ยนของทุกคน
 */
export const travelOrders = pgTable(
  "travel_orders",
  {
    id: serial("id").primaryKey(),
    orderNo: text("order_no").notNull(),
    /** ปี พ.ศ. ตามที่พิมพ์บนคำสั่ง */
    orderYear: integer("order_year").notNull(),
    title: text("title"),
    venue: text("venue"),
    organizer: text("organizer"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    note: text("note"),
    /** true = ครูกรอกเลขที่ยังไม่มีในระบบ ระบบสร้างค้างไว้ รอผู้ดูแลตรวจ */
    isDraft: boolean("is_draft").notNull().default(false),
    createdByStaffId: integer("created_by_staff_id").references(() => staff.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("travel_orders_no_year").on(table.orderNo, table.orderYear)],
);

/** บุคลากรที่มีชื่อในคำสั่ง */
export const travelOrderStaff = pgTable(
  "travel_order_staff",
  {
    orderId: integer("order_id")
      .notNull()
      .references(() => travelOrders.id, { onDelete: "cascade" }),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.orderId, table.staffId] })],
);

/** ผลงานที่ครูยืนยันแล้ว */
export const teacherRecords = pgTable(
  "teacher_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** เจ้าของผลงาน = คนที่ชื่ออยู่บนใบ ไม่ใช่คนที่ส่งเข้ามา */
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id),
    /** คนที่ส่งเข้ามา — ครูส่งแทนเพื่อนได้ */
    submittedByStaffId: integer("submitted_by_staff_id").references(
      () => staff.id,
    ),
    nameOnCertificate: text("name_on_certificate"),
    kindId: integer("kind_id")
      .notNull()
      .references(() => recordKinds.id),
    title: text("title").notNull(),
    organizer: text("organizer"),
    venue: text("venue"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    dateText: text("date_text"),
    hours: integer("hours"),
    /** ปีงบประมาณ (พ.ศ.) เริ่ม ๑ ต.ค. */
    fiscalYear: integer("fiscal_year").notNull(),
    isCertificate: boolean("is_certificate").notNull().default(true),
    imageFilename: text("image_filename"),
    imageStoragePath: text("image_storage_path"),
    imageSha256: text("image_sha256"),
    driveFileId: text("drive_file_id"),
    driveViewUrl: text("drive_view_url"),
    /** ผูกกับคำสั่งไปราชการ — มีค่า = รายละเอียดงานอ่านจากคำสั่ง ไม่ใช่จากคอลัมน์ของแถวนี้ */
    travelOrderId: integer("travel_order_id"),
    /** ภาพเสริมอีกหนึ่งภาพ คนละปุ่มกับภาพหลัก */
    extraImageFilename: text("extra_image_filename"),
    extraImageStoragePath: text("extra_image_storage_path"),
    extraImageSha256: text("extra_image_sha256"),
    extraDriveFileId: text("extra_drive_file_id"),
    /**
     * **ของเก่า ไม่มีการเขียนใหม่แล้ว** — สำเนาภาพเต็มที่เคยเก็บคู่กับใบที่ตัดกรอบ
     *
     * ระบบตัดกรอบถูกถอดออกไปแล้ว ภาพที่เก็บคือภาพเต็มใบเดียวเสมอ แต่คอลัมน์นี้
     * ต้องอยู่ต่อ เพราะแถวเก่ายังชี้ไปที่ไฟล์จริงบน Drive ที่ลบได้เฉพาะ
     * service account — ทิ้งคอลัมน์ = ไฟล์ค้างตลอดไปโดยไม่มีใครลบได้
     */
    fullDriveFileId: text("full_drive_file_id"),
    extraDriveViewUrl: text("extra_drive_view_url"),
    /** งานใหญ่ที่รายการนี้อยู่ภายใต้ — ว่างได้ เพราะหลายใบไม่ได้อยู่ใต้งานอะไร */
    eventId: integer("event_id"),
    sourceTaskId: uuid("source_task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("teacher_records_staff_idx").on(table.staffId, table.fiscalYear),
    index("teacher_records_sha_idx").on(table.imageSha256),
    index("teacher_records_dup_idx").on(table.staffId, table.startDate),
  ],
);

/**
 * ประวัติการแก้ไขผลงาน — DDL จริงอยู่ที่ 0013_record_edits.sql
 *
 * recordId ไม่ได้ references teacherRecords โดยตั้งใจ แถวประวัติต้องอยู่ต่อหลังรายการถูกลบ
 */
export const recordEdits = pgTable(
  "record_edits",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    recordId: uuid("record_id").notNull(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id),
    /** update | image | delete */
    action: text("action").notNull(),
    field: text("field"),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("record_edits_record_idx").on(table.recordId, table.createdAt)],
);

/** ร่างที่ยังไม่ยืนยัน — ทุกช่องยอมให้ว่างได้ ต่างจาก teacher_records */
export const recordDrafts = pgTable(
  "record_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    staffId: integer("staff_id").references(() => staff.id, {
      onDelete: "cascade",
    }),
    submittedByStaffId: integer("submitted_by_staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    nameOnCertificate: text("name_on_certificate"),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    sourceRef: text("source_ref").notNull(),
    recordType: text("record_type").notNull(),
    kindId: integer("kind_id").references(() => recordKinds.id),
    title: text("title"),
    organizer: text("organizer"),
    venue: text("venue"),
    dateText: text("date_text"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    hours: integer("hours"),
    isCertificate: boolean("is_certificate").notNull().default(true),
    missingFields: text("missing_fields").array().notNull().default([]),
    imageFilename: text("image_filename"),
    imageStoragePath: text("image_storage_path"),
    imageSha256: text("image_sha256"),
    /** pending | confirmed | cancelled */
    status: text("status").notNull().default("pending"),
    confirmedRecordId: uuid("confirmed_record_id").references(
      () => teacherRecords.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("record_drafts_code_unique").on(table.code),
    index("record_drafts_pending_idx").on(
      table.submittedByStaffId,
      table.status,
    ),
  ],
);

/**
 * หน่วยงานที่จัดหรือมอบ — เป็นบัญชีของตัวเอง
 * ใบหนึ่งมีได้หลายหน่วยงาน (เช่น สพฐ. ร่วมกับ Canva) จึงต้องเป็นตารางแยก
 */
export const organizers = pgTable("organizers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const recordOrganizers = pgTable(
  "record_organizers",
  {
    recordId: uuid("record_id")
      .notNull()
      .references(() => teacherRecords.id, { onDelete: "cascade" }),
    organizerId: integer("organizer_id")
      .notNull()
      .references(() => organizers.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.recordId, table.organizerId] }),
    index("record_organizers_org_idx").on(table.organizerId),
  ],
);

/**
 * งานใหญ่ที่มีหลายรายการย่อย เช่น งานศิลปหัตถกรรมนักเรียน
 * ชื่อควรรวมครั้งที่/ปีไว้ในตัว งานเดียวกันคนละปีคือคนละแถว
 */
export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * แฮชแท็กของงาน เช่น ภาษา · เทคโนโลยี — เก็บโดยไม่มี # นำหน้า
 * เจ้าของระบบเป็นคนติดเอง ระบบไม่เดาให้ (โมเดลไม่รู้ว่าโรงเรียนแบ่งกลุ่มยังไง)
 */
export const tags = pgTable("tags", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const recordTags = pgTable(
  "record_tags",
  {
    recordId: uuid("record_id")
      .notNull()
      .references(() => teacherRecords.id, { onDelete: "cascade" }),
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.recordId, table.tagId] }),
    index("record_tags_tag_idx").on(table.tagId),
  ],
);

export const eventTags = pgTable(
  "event_tags",
  {
    eventId: integer("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    tagId: integer("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.tagId] }),
    index("event_tags_tag_idx").on(table.tagId),
  ],
);

/** ข้อความตอบกลับที่แก้ได้จากหน้าเว็บ — ไม่มีแถว = ใช้ค่าเริ่มต้นในโค้ด */
/**
 * ค่าที่ระบบค้นเจอเองแล้วไม่เปลี่ยนอีก — ไม่ใช่การตั้งค่าที่คนมาแก้
 *
 * ของที่คนตั้งอยู่ใน .env (ความลับ) หรือหน้า dashboard (ข้อความ ค่าเอเจ้นท์)
 * ตารางนี้เก็บเฉพาะสิ่งที่ **ระบบหาเจอเองครั้งแรกแล้วใช้ซ้ำตลอด** เช่น id ของ
 * โฟลเดอร์บน Drive ซึ่งตายตัวตั้งแต่วันที่สร้าง การค้นจากชื่อซ้ำทุกครั้งที่บูต
 * คือหกวินาทีที่เสียเปล่า และตกใส่ครูคนที่กดปุ่มพอดีในช่วงนั้น
 */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const messageTemplates = pgTable("message_templates", {
  key: text("key").primaryKey(),
  body: text("body").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedBy: text("updated_by"),
  /**
   * ปิดการตอบข้อความนี้ — ใช้เมื่อ LINE ตอบอัตโนมัติแทนแล้ว (ตั้งใน OA Manager)
   * ไม่งั้นครูได้คำตอบสองครั้งต่อการพิมพ์หนึ่งครั้ง
   */
  enabled: boolean("enabled").notNull().default(true),
});

/**
 * พอร์ตงานของเจ้าของระบบ — ข้อเท็จจริงไว้เขียนรายงาน วPA (ดู migration 0032)
 * ข้อมูลส่วนตัว ให้เฉพาะเอเจ้นท์ที่คุยกับเจ้าของระบบ ไม่ให้น้องมุดสังหรือหน้าครู
 */
export const portfolioEntries = pgTable(
  "portfolio_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** วันที่เกิดเรื่องจริง ไม่ใช่วันที่จด */
    happenedOn: date("happened_on").notNull().defaultNow(),
    title: text("title").notNull(),
    detail: text("detail").notNull().default(""),
    /** รหัสตัวชี้วัด วPA เช่น "1.3" */
    indicators: text("indicators").array().notNull().default([]),
    tags: text("tags").array().notNull().default([]),
    sourceTaskId: uuid("source_task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    sourceRef: text("source_ref"),
    sourceMessageId: text("source_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("portfolio_entries_happened_idx").on(table.happenedOn)],
);

export const portfolioFiles = pgTable(
  "portfolio_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id")
      .notNull()
      .references(() => portfolioEntries.id, { onDelete: "cascade" }),
    taskFileId: uuid("task_file_id")
      .notNull()
      .references(() => taskFiles.id, { onDelete: "cascade" }),
    /** ว่าง = ยังไม่ขึ้น Drive */
    driveFileId: text("drive_file_id"),
    driveUrl: text("drive_url"),
    /** ไฟล์นี้เกี่ยวกับอะไร (ดัชนี) — null = ยังไม่สรุป · "" = อ่านไม่ได้ ไม่ต้องลองซ้ำ */
    summary: text("summary"),
    summarizedAt: timestamp("summarized_at", { withTimezone: true }),
    /** ชื่อสั้นจากดัชนี ไว้ตั้งชื่อไฟล์บน Drive — null ยังไม่ได้ตั้ง · "" ตั้งไม่ได้ ใช้ชื่อสำรอง */
    label: text("label"),
    /** ชื่อที่ตั้งไว้บน Drive ตอนนี้ */
    driveName: text("drive_name"),
    /** ลบสำเนาบน VPS แล้ว — ไฟล์อยู่บน Drive ที่เดียว */
    localRemovedAt: timestamp("local_removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique("portfolio_files_entry_id_task_file_id_key").on(table.entryId, table.taskFileId)],
);

export type PortfolioEntryRow = typeof portfolioEntries.$inferSelect;
export type PortfolioFileRow = typeof portfolioFiles.$inferSelect;

export type MonitoredDocumentRow = typeof monitoredDocuments.$inferSelect;
export type StaffRow = typeof staff.$inferSelect;
export type RecordKindRow = typeof recordKinds.$inferSelect;
export type RecordDraftRow = typeof recordDrafts.$inferSelect;

export type TaskRow = typeof tasks.$inferSelect;
export type TaskFileRow = typeof taskFiles.$inferSelect;
export type BoardNoteRow = typeof boardNotes.$inferSelect;
export type AgentNoteRow = typeof agentNotes.$inferSelect;
export type AgentVersionRow = typeof agentVersions.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectNoteRow = typeof projectNotes.$inferSelect;
export type AgentRouteRow = typeof agentRoutes.$inferSelect;
