import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---- Better Auth core tables -------------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  ...timestamps,
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Encrypted by Better Auth (account.encryptOAuthTokens).
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (t) => [
    index("account_user_id_idx").on(t.userId),
    uniqueIndex("account_provider_account_idx").on(t.providerId, t.accountId),
  ],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

// ---- Normalized platform data -------------------------------------------------
// Every connector (MCV today; Grader, Talent Journey, ... later) writes into these
// tables. The dashboard and AI read only from here, never from platform APIs.

export const sourceEnum = pgEnum("source", [
  "mcv",
  "hub",
  "grader",
  "talent",
  "intern",
  "nisitez",
  "ices",
  "gcal",
  // Read-only copies of study-group sessions (lib/community/sessions.ts). Never pushed to Google.
  "group",
]);

export const syncStatusEnum = pgEnum("sync_status", ["idle", "running", "error"]);

export const course = pgTable(
  "course",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    source: sourceEnum("source").notNull(),
    sourceId: text("source_id").notNull(),
    code: text("code"),
    title: text("title").notNull(),
    year: integer("year"),
    semester: integer("semester"),
    role: text("role"),
    url: text("url"),
    ...timestamps,
  },
  (t) => [uniqueIndex("course_user_source_idx").on(t.userId, t.source, t.sourceId)],
);

export const task = pgTable(
  "task",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    source: sourceEnum("source").notNull(),
    sourceId: text("source_id").notNull(),
    courseId: uuid("course_id").references(() => course.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    url: text("url"),
    // Owned by the user, never overwritten by a sync.
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("task_user_source_idx").on(t.userId, t.source, t.sourceId),
    index("task_user_due_idx").on(t.userId, t.dueAt),
  ],
);

/** Calendar events: created in the hub (source "hub") or pulled from a calendar (e.g. "gcal"). */
export const event = pgTable(
  "event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // No DB default: Postgres cannot use a just-added enum value in the same migration.
    source: sourceEnum("source").notNull(),
    /** Id in the source system; null for hub-created events. */
    sourceId: text("source_id"),
    courseId: uuid("course_id").references(() => course.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    location: text("location"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    url: text("url"),
    // Two-way Google sync for hub-created events.
    /** Google event id once this hub event has been pushed. */
    remoteId: text("remote_id"),
    /** Google's `updated` value after our last push/pull; a different value means it was edited there. */
    remoteUpdated: text("remote_updated"),
    /** When we last pushed this event. If updatedAt is newer, it has local changes to push. */
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("event_user_source_idx").on(t.userId, t.source, t.sourceId),
    index("event_user_starts_idx").on(t.userId, t.startsAt),
  ],
);

/** Markdown notes, optionally linked to a course or a calendar event. */
export const note = pgTable(
  "note",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    courseId: uuid("course_id").references(() => course.id, { onDelete: "set null" }),
    eventId: uuid("event_id").references(() => event.id, { onDelete: "set null" }),
    pinned: boolean("pinned").notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index("note_user_updated_idx").on(t.userId, t.updatedAt),
    // Substring search via pg_trgm (migration 0004 creates the extension).
    index("note_title_trgm_idx").using("gin", t.title.op("gin_trgm_ops")),
    index("note_body_trgm_idx").using("gin", t.body.op("gin_trgm_ops")),
  ],
);

/**
 * Talent Journey activities (career talks, workshops). Public data, the same for everyone,
 * so it is stored once rather than per user.
 */
export const talentActivity = pgTable(
  "talent_activity",
  {
    activityId: integer("activity_id").primaryKey(),
    name: text("name").notNull(),
    organization: text("organization"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status"),
    participants: integer("participants"),
    maxParticipants: integer("max_participants"),
    posterUrl: text("poster_url"),
    ...timestamps,
  },
  (t) => [index("talent_activity_starts_idx").on(t.startsAt)],
);

/**
 * The user's Talent Journey score requests for the current term, as the extension's collector
 * sent them (allowlisted fields only). `step`: 0 cancelled, 1 draft, 2-3 under review, 4 done.
 * `statusChangedAt` is set when a later snapshot changes the step (the dashboard alert).
 */
export const talentScoreRequest = pgTable(
  "talent_score_request",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: integer("id").notNull(),
    semesterId: integer("semester_id").notNull(),
    topic: text("topic").notNull(),
    category: text("category"),
    score: doublePrecision("score"),
    step: integer("step").notNull(),
    /** When Talent last changed the request. */
    requestUpdatedAt: timestamp("request_updated_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] })],
);

/** Small key/value store for app-wide state (e.g. when a public feed was last fetched). */
export const appState = pgTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value"),
  ...timestamps,
});

/**
 * Credentials for platforms without OAuth (Grader JWT, Intern Portal session cookie).
 * `secret` is AES-256-GCM encrypted (apps/web/lib/crypto.ts). Passwords are never stored.
 */
export const connectorCredential = pgTable(
  "connector_credential",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    source: sourceEnum("source").notNull(),
    secret: text("secret").notNull(),
    /** Who the credential belongs to on the platform, e.g. the grader login. Shown in Settings. */
    label: text("label"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.source] })],
);

/** The user's CEDT Grader problems with their best score (one row per problem). */
export const graderProblem = pgTable(
  "grader_problem",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    problemId: integer("problem_id").notNull(),
    name: text("name").notNull(),
    fullName: text("full_name"),
    bestScore: doublePrecision("best_score"),
    lastScore: doublePrecision("last_score"),
    submissionCount: integer("submission_count").notNull().default(0),
    lastSubmittedAt: timestamp("last_submitted_at", { withTimezone: true }),
    tags: text("tags").array().notNull().default([]),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.problemId] })],
);

/** CEDT Intern Portal openings of the user's current internship session. */
export const internship = pgTable(
  "internship",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    openingId: integer("opening_id").notNull(),
    sessionId: integer("session_id").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    logoUrl: text("logo_url"),
    tags: text("tags").array().notNull().default([]),
    workingCondition: text("working_condition"),
    compensation: integer("compensation"),
    compensationType: text("compensation_type"),
    quota: integer("quota"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    bookmarked: boolean("bookmarked").notNull().default(false),
    acceptingApplications: boolean("accepting_applications").notNull().default(true),
    url: text("url").notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.openingId] }),
    index("internship_user_comp_idx").on(t.userId, t.compensation),
  ],
);

/**
 * Nisitez inbox forms, as the extension last saw them (never the regcode). Unanswered ones are
 * also tasks; firstSeenAt drives the dashboard's "new forms" banner.
 */
export const nisitezForm = pgTable(
  "nisitez_form",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    uuid: text("uuid").notNull(),
    title: text("title").notNull(),
    type: text("type").notNull(),
    sentOn: date("sent_on", { mode: "string" }),
    answered: boolean("answered").notNull().default(false),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.uuid] })],
);

/** Tokens for the CEDT Hub browser extension. Only a SHA-256 hash is stored. */
export const extensionToken = pgTable(
  "extension_token",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    /** Browser description from the pairing page, e.g. "Chrome on macOS". */
    label: text("label"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("extension_token_user_idx").on(t.userId)],
);

export const syncState = pgTable(
  "sync_state",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    source: sourceEnum("source").notNull(),
    status: syncStatusEnum("status").notNull().default("idle"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.userId, t.source] })],
);

// ---- AI assistant (Phase 3) ---------------------------------------------------

export const aiRoleEnum = pgEnum("ai_role", ["user", "assistant"]);
export const aiActionKindEnum = pgEnum("ai_action_kind", ["event", "task"]);
export const aiActionStatusEnum = pgEnum("ai_action_status", ["pending", "done", "dismissed"]);
export const aiUsageKindEnum = pgEnum("ai_usage_kind", ["chat", "briefing"]);

/**
 * One rolling assistant thread per user ("New chat" deletes it). `content` is the API content
 * array exactly as sent/received, so thinking blocks go back to the model unchanged.
 */
export const aiMessage = pgTable(
  "ai_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: aiRoleEnum("role").notNull(),
    content: jsonb("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_message_user_created_idx").on(t.userId, t.createdAt)],
);

/** A write the assistant proposed. Nothing is created until the user confirms the card. */
export const aiAction = pgTable(
  "ai_action",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: aiActionKindEnum("kind").notNull(),
    payload: jsonb("payload").notNull(),
    status: aiActionStatusEnum("status").notNull().default("pending"),
    /** The ai_message id of the user turn that led to it, so the card shows under that turn. */
    turnId: uuid("turn_id"),
    /** Id of the created event or task once confirmed. */
    resultId: uuid("result_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_action_user_idx").on(t.userId, t.createdAt)],
);

/** Cost log: one row per API response. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: aiUsageKindEnum("kind").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    /** USD x 1,000,000. */
    costMicros: integer("cost_micros").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_usage_user_created_idx").on(t.userId, t.createdAt)],
);

// ---- Community (Phase 5) --------------------------------------------------------
// Other students only ever see profile.displayName: never user.name, user.email or a student ID.

/**
 * A user's community identity. Created on /community/welcome (name + accepted rules).
 * `displayKey` is the normalized, lowercased name (case-insensitive uniqueness).
 * `studentKey` is the 10-digit student ID when known: one profile per student, so reports count
 * people and bans stick across logins. Never rendered.
 */
export const profile = pgTable("profile", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  displayKey: text("display_key").notNull().unique(),
  studentKey: text("student_key").unique(),
  acceptedRulesAt: timestamp("accepted_rules_at", { withTimezone: true }).notNull(),
  bannedAt: timestamp("banned_at", { withTimezone: true }),
  bannedBy: text("banned_by").references(() => user.id, { onDelete: "set null" }),
  bannedReason: text("banned_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Public boards (seeded on first visit, see lib/community/boards.ts), or a group's board. */
export const board = pgTable("board", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  /** Set for a study group's private board (members only). */
  groupId: uuid("group_id").references(() => studyGroup.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Why an item is hidden: 3 reports (auto), or a moderator's hide or delete. */
export const hiddenReasonEnum = pgEnum("hidden_reason", ["reports", "moderator"]);

export const post = pgTable(
  "post",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => board.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    hiddenReason: hiddenReasonEnum("hidden_reason"),
    /** Author delete clears the body; a moderator delete keeps it (evidence) and hides it. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("post_board_created_idx").on(t.boardId, t.createdAt),
    index("post_author_created_idx").on(t.authorId, t.createdAt),
  ],
);

export const comment = pgTable(
  "comment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    postId: uuid("post_id")
      .notNull()
      .references(() => post.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }),
    hiddenReason: hiddenReasonEnum("hidden_reason"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("comment_post_created_idx").on(t.postId, t.createdAt),
    index("comment_author_created_idx").on(t.authorId, t.createdAt),
  ],
);

export const reportTargetEnum = pgEnum("report_target", ["post", "comment"]);
export const reportReasonEnum = pgEnum("report_reason", [
  "spam",
  "harassment",
  "personal_info",
  "off_topic",
  "other",
]);
export const modActionEnum = pgEnum("mod_action", ["restore", "hide", "delete"]);

/** One report per reporter per item. Reporters are never shown to anyone. */
export const report = pgTable(
  "report",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    targetType: reportTargetEnum("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    reason: reportReasonEnum("reason").notNull(),
    details: text("details"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "set null" }),
    action: modActionEnum("action"),
  },
  (t) => [
    uniqueIndex("report_target_reporter_idx").on(t.targetType, t.targetId, t.reporterId),
    index("report_reporter_created_idx").on(t.reporterId, t.createdAt),
    index("report_open_idx").on(t.resolvedAt, t.createdAt),
  ],
);

/**
 * Study groups are invite-only (open groups and a directory were cut). The course is a label:
 * the owner's MCV course id and code at creation time.
 */
export const studyGroup = pgTable("study_group", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  courseSourceId: text("course_source_id"),
  courseCode: text("course_code"),
  ownerId: text("owner_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  /** Part of every invite token; bumping it revokes all earlier links. */
  inviteVersion: integer("invite_version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const groupRoleEnum = pgEnum("group_role", ["owner", "member"]);

export const groupMember = pgTable(
  "group_member",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => studyGroup.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: groupRoleEnum("role").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index("group_member_user_idx").on(t.userId),
  ],
);

/** A group session. Each member gets a read-only `event` copy (source "group"). */
export const groupSession = pgTable(
  "group_session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => studyGroup.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    location: text("location"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("group_session_group_starts_idx").on(t.groupId, t.startsAt)],
);

/**
 * In-hub notifications (no email). reply: someone commented on your post. moderation: a
 * moderator acted on your item (`action`). auto_hidden: to moderators, an item hit the report
 * threshold. group_session: a member scheduled a session in your group (sessionId; no post).
 * The actor is stored as an id and joined to profile.displayName when read, so a rename or ban
 * never leaves a stale name; moderators are never named.
 */
export const notificationKindEnum = pgEnum("notification_kind", [
  "reply",
  "moderation",
  "auto_hidden",
  "group_session",
]);

export const notification = pgTable(
  "notification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: notificationKindEnum("kind").notNull(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    // Null only for group_session.
    targetType: reportTargetEnum("target_type"),
    postId: uuid("post_id").references(() => post.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").references(() => comment.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => groupSession.id, { onDelete: "cascade" }),
    action: modActionEnum("action"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  // The nav counts unread on every page render.
  (t) => [index("notification_user_read_idx").on(t.userId, t.readAt)],
);
