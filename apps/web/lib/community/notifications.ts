import "server-only";
import { schema } from "@cedt-hub/db";
import { and, count, desc, eq, isNull } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import { isModerator, isUuid, notFound, type Result } from "./access";

const { board, notification, post, profile, user } = schema;

type Kind = (typeof schema.notificationKindEnum.enumValues)[number];
type Target = { targetType: "post" | "comment"; postId: string; commentId?: string | null };

/**
 * Write notifications. Never notifies the actor about their own action. A failure here must not
 * fail the write that triggered it, so it is logged and swallowed.
 */
async function notify(
  userIds: string[],
  n: Target & { kind: Kind; actorId?: string | null; action?: "restore" | "hide" | "delete" },
) {
  const to = [...new Set(userIds)].filter((id) => id !== n.actorId);
  if (to.length === 0) return;
  try {
    await getDb()
      .insert(notification)
      .values(
        to.map((userId) => ({
          userId,
          kind: n.kind,
          actorId: n.actorId ?? null,
          targetType: n.targetType,
          postId: n.postId,
          commentId: n.commentId ?? null,
          action: n.action ?? null,
        })),
      );
  } catch (err) {
    console.error("notify failed", err);
  }
}

/** Someone commented on your post. */
export const notifyReply = (
  postAuthorId: string,
  actorId: string,
  postId: string,
  commentId: string,
) => notify([postAuthorId], { kind: "reply", actorId, targetType: "comment", postId, commentId });

/** A moderator acted on your item. The moderator is not named (actorId only skips self-notify). */
export const notifyModeration = (
  authorId: string,
  moderatorId: string,
  action: "restore" | "hide" | "delete",
  target: Target,
) =>
  authorId === moderatorId
    ? Promise.resolve()
    : notify([authorId], { kind: "moderation", action, ...target });

/**
 * An item hit the report threshold: tell every moderator. Moderators come from MODERATOR_EMAILS
 * (verified emails), so they are found among community members by that same check.
 */
export async function notifyAutoHidden(target: Target) {
  if (!process.env.MODERATOR_EMAILS?.trim()) return;
  // shortcut: filters verified members in memory; fine for hundreds of members, move the
  // allowlist match into SQL if the community grows past that.
  const members = await getDb()
    .select({ id: user.id, email: user.email, emailVerified: user.emailVerified })
    .from(user)
    .innerJoin(profile, eq(profile.userId, user.id))
    .where(eq(user.emailVerified, true));
  await notify(
    members.filter((m) => isModerator(m)).map((m) => m.id),
    { kind: "auto_hidden", ...target },
  );
}

export async function unreadCount(userId: string) {
  const [row] = await getDb()
    .select({ n: count() })
    .from(notification)
    .where(and(eq(notification.userId, userId), isNull(notification.readAt)));
  return row?.n ?? 0;
}

const ACTION_TEXT = { restore: "restored", hide: "hid", delete: "removed" } as const;

/**
 * The viewer's newest 50 notifications as text and a link. Safe for the browser: the actor
 * appears only as a display name, joined now (never a snapshot, never an id or email).
 */
export async function listNotifications(userId: string) {
  const rows = await getDb()
    .select({
      id: notification.id,
      kind: notification.kind,
      targetType: notification.targetType,
      action: notification.action,
      postId: notification.postId,
      createdAt: notification.createdAt,
      readAt: notification.readAt,
      actorDisplayName: profile.displayName,
      postTitle: post.title,
      postDeleted: post.deletedAt,
      boardSlug: board.slug,
    })
    .from(notification)
    .innerJoin(post, eq(post.id, notification.postId))
    .innerJoin(board, eq(board.id, post.boardId))
    .leftJoin(profile, eq(profile.userId, notification.actorId))
    .where(eq(notification.userId, userId))
    .orderBy(desc(notification.createdAt))
    .limit(50);
  return rows.map((r) => {
    const title = r.postDeleted ? "[deleted]" : r.postTitle;
    const text =
      r.kind === "reply"
        ? `${r.actorDisplayName ?? "Someone"} replied to your post “${title}”`
        : r.kind === "moderation"
          ? `A moderator ${ACTION_TEXT[r.action ?? "hide"]} your ${r.targetType}`
          : `A ${r.targetType} was hidden after reports`;
    return {
      id: r.id,
      kind: r.kind,
      text,
      actorDisplayName: r.kind === "reply" ? (r.actorDisplayName ?? null) : null,
      href:
        r.kind === "auto_hidden"
          ? "/community/moderation"
          : `/community/${r.boardSlug}/${r.postId}`,
      createdAt: r.createdAt.toISOString(),
      unread: !r.readAt,
    };
  });
}

/** Mark one of the viewer's notifications read and return where it points; 404 for anyone else's. */
export async function openNotification(
  userId: string,
  id: unknown,
): Promise<Result<{ href: string }>> {
  if (!isUuid(id)) return notFound();
  const [row] = await getDb()
    .update(notification)
    .set({ readAt: new Date() })
    .where(and(eq(notification.id, id), eq(notification.userId, userId)))
    .returning({ kind: notification.kind, postId: notification.postId });
  if (!row) return notFound();
  if (row.kind === "auto_hidden") return { ok: true, href: "/community/moderation" };
  const [b] = await getDb()
    .select({ slug: board.slug })
    .from(post)
    .innerJoin(board, eq(board.id, post.boardId))
    .where(eq(post.id, row.postId));
  return { ok: true, href: b ? `/community/${b.slug}/${row.postId}` : "/notifications" };
}

export async function markAllRead(userId: string): Promise<Result> {
  await getDb()
    .update(notification)
    .set({ readAt: new Date() })
    .where(and(eq(notification.userId, userId), isNull(notification.readAt)));
  return { ok: true };
}
