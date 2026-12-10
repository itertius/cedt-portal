import "server-only";
import { schema } from "@cedt-hub/db";
import { and, count, desc, eq, inArray, isNotNull, isNull, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import {
  fail,
  isUuid,
  LIMITS,
  notFound,
  overLimit,
  type Result,
  type Viewer,
  writeGate,
} from "./access";
import { boardReadable, displayNames, visibleTo } from "./boards";
import { nameKey } from "./names";
import { notifyAutoHidden, notifyModeration } from "./notifications";
import { syncUserGroups } from "./sessions";

const { board, comment, post, profile, report } = schema;
const DAY = 86_400_000;

/** Distinct open reporters that hide an item until a moderator reviews it. */
export const AUTO_HIDE_AT = 3;

export type TargetType = "post" | "comment";
export const REASONS = {
  spam: "Spam",
  harassment: "Harassment",
  personal_info: "Personal info",
  off_topic: "Off-topic",
  other: "Other",
} as const;
type Reason = keyof typeof REASONS;

const isTargetType = (v: unknown): v is TargetType => v === "post" || v === "comment";
// Both tables share the columns moderation touches (id, authorId, hiddenAt, hiddenReason,
// deletedAt), so the comment table is used through the post table's type.
const tableOf = (type: TargetType) =>
  type === "post" ? post : (comment as unknown as typeof post);

/** The item if the viewer can see it (a comment also needs its post to be visible). */
async function visibleTarget(viewer: Viewer, type: TargetType, id: string) {
  const db = getDb();
  if (type === "post") {
    const [p] = await db
      .select({ authorId: post.authorId, deletedAt: post.deletedAt, hiddenAt: post.hiddenAt })
      .from(post)
      .innerJoin(board, eq(board.id, post.boardId))
      .where(and(eq(post.id, id), visibleTo(viewer, post), boardReadable(viewer)));
    return p ? { ...p, postId: id, commentId: null } : null;
  }
  const [c] = await db
    .select({
      authorId: comment.authorId,
      deletedAt: comment.deletedAt,
      hiddenAt: comment.hiddenAt,
      postId: comment.postId,
    })
    .from(comment)
    .innerJoin(post, eq(post.id, comment.postId))
    .innerJoin(board, eq(board.id, post.boardId))
    .where(
      and(
        eq(comment.id, id),
        visibleTo(viewer, comment),
        visibleTo(viewer, post),
        boardReadable(viewer),
      ),
    );
  return c ? { ...c, commentId: id } : null;
}

/**
 * Report an item once. A repeat report is a no-op. At AUTO_HIDE_AT distinct open reporters the
 * item is hidden from everyone but its author and moderators Moderators are notified.
 */
export async function reportItem(
  viewer: Viewer,
  input: { targetType?: unknown; targetId?: unknown; reason?: unknown; details?: unknown },
): Promise<Result<{ hidden: boolean }>> {
  const { targetType: type, targetId: id, reason } = input;
  if (!isTargetType(type) || !isUuid(id)) return notFound();
  if (typeof reason !== "string" || !(reason in REASONS)) return fail(400, "Pick a reason.");
  const details = typeof input.details === "string" ? input.details.trim() : "";
  if (details.length > LIMITS.reportDetails) {
    return fail(400, `Details can be at most ${LIMITS.reportDetails} characters.`);
  }
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const target = await visibleTarget(viewer, type, id);
  if (!target || target.deletedAt) return notFound();
  if (target.authorId === viewer.userId) return fail(400, "You can't report your own post.");
  if (await overLimit(report, viewer.userId, DAY, LIMITS.reportsPerDay)) {
    return fail(429, "You've sent a lot of reports today. Try again tomorrow.");
  }
  const added = await getDb()
    .insert(report)
    .values({
      targetType: type,
      targetId: id,
      reporterId: viewer.userId,
      reason: reason as Reason,
      details: details || null,
    })
    .onConflictDoNothing()
    .returning({ id: report.id });
  if (added.length === 0 || target.hiddenAt) return { ok: true, hidden: Boolean(target.hiddenAt) };

  const [open] = await getDb()
    .select({ n: sql<number>`count(distinct ${report.reporterId})::int` })
    .from(report)
    .where(and(eq(report.targetType, type), eq(report.targetId, id), isNull(report.resolvedAt)));
  if ((open?.n ?? 0) < AUTO_HIDE_AT) return { ok: true, hidden: false };
  const t = tableOf(type);
  const hidden = await getDb()
    .update(t)
    .set({ hiddenAt: new Date(), hiddenReason: "reports" })
    .where(and(eq(t.id, id), isNull(t.hiddenAt)))
    .returning({ id: t.id });
  if (hidden.length === 0) return { ok: true, hidden: false };
  await notifyAutoHidden({ targetType: type, postId: target.postId, commentId: target.commentId });
  return { ok: true, hidden: true };
}

export type ModAction = "restore" | "hide" | "delete";
const MOD_ACTIONS: ModAction[] = ["restore", "hide", "delete"];

/**
 * Restore, hide or delete a reported item, and resolve its open reports. A moderator delete
 * keeps the body for evidence (only the author's delete clears it). The author is notified.
 */
export async function moderate(
  viewer: Viewer,
  input: { targetType?: unknown; targetId?: unknown; action?: unknown },
): Promise<Result> {
  const { targetType: type, targetId: id, action } = input;
  if (!viewer.moderator || !isTargetType(type) || !isUuid(id)) return notFound();
  if (!MOD_ACTIONS.includes(action as ModAction)) return fail(400, "Unknown action.");
  const t = tableOf(type);
  const now = new Date();
  const set =
    action === "restore"
      ? {
          hiddenAt: null,
          hiddenReason: null,
          // Undo a moderator delete only. An author's delete clears the body; a moderator's keeps it.
          deletedAt: sql`case when ${t.hiddenReason} = 'moderator' and ${t.body} <> '' then null else ${t.deletedAt} end`,
        }
      : action === "hide"
        ? { hiddenAt: now, hiddenReason: "moderator" as const }
        : { hiddenAt: now, hiddenReason: "moderator" as const, deletedAt: now };
  const [done] = await getDb()
    .update(t)
    .set(set)
    .where(eq(t.id, id))
    .returning({ authorId: t.authorId });
  if (!done) return notFound();
  await getDb()
    .update(report)
    .set({ resolvedAt: now, resolvedBy: viewer.userId, action: action as ModAction })
    .where(and(eq(report.targetType, type), eq(report.targetId, id), isNull(report.resolvedAt)));
  const postId =
    type === "post"
      ? id
      : (
          await getDb().select({ postId: comment.postId }).from(comment).where(eq(comment.id, id))
        )[0]?.postId;
  if (postId) {
    await notifyModeration(done.authorId, viewer.userId, action as ModAction, {
      targetType: type,
      postId,
      commentId: type === "comment" ? id : null,
    });
  }
  return { ok: true };
}

/**
 * Ban or unban an author, found through one of their items or their display name. Banned users
 * read but can't write; the ban is on the profile, which is one per student ID.
 */
export async function setBan(
  viewer: Viewer,
  input: { targetType?: unknown; targetId?: unknown; name?: unknown; reason?: unknown },
  banned: boolean,
): Promise<Result> {
  if (!viewer.moderator) return notFound();
  let userId: string | undefined;
  if (typeof input.name === "string") {
    const [p] = await getDb()
      .select({ userId: profile.userId })
      .from(profile)
      .where(eq(profile.displayKey, nameKey(input.name)));
    userId = p?.userId;
  } else if (isTargetType(input.targetType) && isUuid(input.targetId)) {
    const t = tableOf(input.targetType);
    const [row] = await getDb()
      .select({ authorId: t.authorId })
      .from(t)
      .where(eq(t.id, input.targetId));
    userId = row?.authorId;
  }
  if (!userId) return notFound();
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) : "";
  const done = await getDb()
    .update(profile)
    .set(
      banned
        ? { bannedAt: new Date(), bannedBy: viewer.userId, bannedReason: reason || null }
        : { bannedAt: null, bannedBy: null, bannedReason: null },
    )
    .where(eq(profile.userId, userId))
    .returning({ userId: profile.userId });
  if (done.length === 0) return notFound();
  // Banned members keep their groups but lose (and on unban regain) session copies.
  await syncUserGroups(userId);
  return { ok: true };
}

const reasonSummary = (reasons: string[]) => {
  const counts = new Map<string, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `${REASONS[r as Reason] ?? r} ×${n}`)
    .join(", ");
};

/**
 * Items with open reports, newest report first. Authors appear by display name only; reporters
 * never appear.
 */
export async function moderationQueue(viewer: Viewer) {
  if (!viewer.moderator) return null;
  const db = getDb();
  const groups = await db
    .select({
      targetType: report.targetType,
      targetId: report.targetId,
      reports: count(),
      reasons: sql<string[]>`array_agg(${report.reason}::text)`,
    })
    .from(report)
    .where(isNull(report.resolvedAt))
    .groupBy(report.targetType, report.targetId)
    .orderBy(desc(sql`max(${report.createdAt})`))
    .limit(100);
  const ids = (type: TargetType) =>
    groups.filter((g) => g.targetType === type).map((g) => g.targetId);
  const postIds = ids("post");
  const commentIds = ids("comment");
  const items = new Map<
    string,
    {
      title: string | null;
      body: string;
      authorId: string;
      board: string;
      hidden: boolean;
      deleted: boolean;
    }
  >();
  if (postIds.length > 0) {
    const rows = await db
      .select({
        id: post.id,
        title: post.title,
        body: post.body,
        authorId: post.authorId,
        board: board.title,
        hiddenAt: post.hiddenAt,
        deletedAt: post.deletedAt,
      })
      .from(post)
      .innerJoin(board, eq(board.id, post.boardId))
      .where(inArray(post.id, postIds));
    for (const r of rows) {
      items.set(r.id, { ...r, hidden: Boolean(r.hiddenAt), deleted: Boolean(r.deletedAt) });
    }
  }
  if (commentIds.length > 0) {
    const rows = await db
      .select({
        id: comment.id,
        body: comment.body,
        authorId: comment.authorId,
        board: board.title,
        hiddenAt: comment.hiddenAt,
        deletedAt: comment.deletedAt,
      })
      .from(comment)
      .innerJoin(post, eq(post.id, comment.postId))
      .innerJoin(board, eq(board.id, post.boardId))
      .where(inArray(comment.id, commentIds));
    for (const r of rows) {
      items.set(r.id, {
        ...r,
        title: null,
        hidden: Boolean(r.hiddenAt),
        deleted: Boolean(r.deletedAt),
      });
    }
  }
  const authorIds = [...new Set([...items.values()].map((i) => i.authorId))];
  const authors =
    authorIds.length === 0
      ? []
      : await db
          .select({
            userId: profile.userId,
            name: profile.displayName,
            bannedAt: profile.bannedAt,
            removed:
              sql<number>`(select count(*)::int from post p where p.author_id = ${profile.userId} and p.hidden_reason = 'moderator') + (select count(*)::int from comment c where c.author_id = ${profile.userId} and c.hidden_reason = 'moderator')`.mapWith(
                Number,
              ),
          })
          .from(profile)
          .where(inArray(profile.userId, authorIds));
  const byId = new Map(authors.map((a) => [a.userId, a]));
  return groups.flatMap((g) => {
    const item = items.get(g.targetId);
    if (!item) return [];
    const author = byId.get(item.authorId);
    return [
      {
        targetType: g.targetType,
        targetId: g.targetId,
        title: item.title,
        body: item.body,
        board: item.board,
        hidden: item.hidden,
        deleted: item.deleted,
        reports: g.reports,
        reasons: reasonSummary(g.reasons),
        authorName: author?.name ?? "Unknown",
        authorBanned: Boolean(author?.bannedAt),
        authorRemoved: author?.removed ?? 0,
      },
    ];
  });
}

/** Banned display names, for unbanning after their reports are resolved. */
export async function bannedProfiles(viewer: Viewer) {
  if (!viewer.moderator) return [];
  return getDb()
    .select({ name: profile.displayName, bannedAt: profile.bannedAt })
    .from(profile)
    .where(isNotNull(profile.bannedAt))
    .orderBy(desc(profile.bannedAt));
}

/** The last 50 moderator decisions: action and the moderator's display name. */
export async function resolvedLog(viewer: Viewer) {
  if (!viewer.moderator) return [];
  const rows = await getDb()
    .selectDistinct({
      targetType: report.targetType,
      targetId: report.targetId,
      action: report.action,
      resolvedAt: report.resolvedAt,
      resolvedBy: report.resolvedBy,
    })
    .from(report)
    .where(isNotNull(report.resolvedAt))
    .orderBy(desc(report.resolvedAt))
    .limit(50);
  const names = await displayNames(rows.flatMap((r) => (r.resolvedBy ? [r.resolvedBy] : [])));
  return rows.map((r) => ({
    targetType: r.targetType,
    action: r.action,
    resolvedAt: r.resolvedAt,
    moderator: (r.resolvedBy && names.get(r.resolvedBy)) || "A moderator",
  }));
}
