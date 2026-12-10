import "server-only";
import { schema } from "@cedt-hub/db";
import { and, count, desc, eq, inArray, isNull } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import { isModerator, isUuid, notFound, type Result } from "./access";

const { board, comment, groupMember, groupSession, notification, post, profile, studyGroup, user } =
  schema;

type Kind = (typeof schema.notificationKindEnum.enumValues)[number];
type Target = { targetType: "post" | "comment"; postId: string; commentId?: string | null };
type Row = typeof notification.$inferInsert;

/**
 * Notification writers run after the write that triggered them has committed, so a failure here
 * (lookup or insert) must not fail that write: it is logged and swallowed.
 */
async function quietly(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (err) {
    console.error("notify failed", err);
  }
}

/** Insert one notification per recipient. Never notifies the actor about their own action. */
async function notify(userIds: string[], n: Omit<Row, "userId"> & { kind: Kind }) {
  const to = [...new Set(userIds)].filter((id) => id !== n.actorId);
  if (to.length === 0) return;
  await getDb()
    .insert(notification)
    .values(to.map((userId) => ({ ...n, userId })));
}

/** Someone commented on your post. */
export const notifyReply = (
  postAuthorId: string,
  actorId: string,
  postId: string,
  commentId: string,
) =>
  quietly(() =>
    notify([postAuthorId], { kind: "reply", actorId, targetType: "comment", postId, commentId }),
  );

/** A moderator acted on your item. The moderator is not named (no actor is stored). */
export const notifyModeration = (
  authorId: string,
  moderatorId: string,
  action: "restore" | "hide" | "delete",
  type: "post" | "comment",
  id: string,
) =>
  quietly(async () => {
    if (authorId === moderatorId) return;
    const postId =
      type === "post"
        ? id
        : (
            await getDb().select({ postId: comment.postId }).from(comment).where(eq(comment.id, id))
          )[0]?.postId;
    if (!postId) return;
    await notify([authorId], {
      kind: "moderation",
      action,
      targetType: type,
      postId,
      commentId: type === "comment" ? id : null,
    });
  });

/**
 * An item hit the report threshold: tell every moderator. Moderators come from MODERATOR_EMAILS
 * (verified emails), so they are found among community members by that same check.
 */
export const notifyAutoHidden = (target: Target) =>
  quietly(async () => {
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
  });

/** A member scheduled a new session: tell the group's other members. */
export const notifyGroupSession = (groupId: string, sessionId: string, actorId: string) =>
  quietly(async () => {
    const members = await getDb()
      .select({ id: groupMember.userId })
      .from(groupMember)
      .where(eq(groupMember.groupId, groupId));
    await notify(
      members.map((m) => m.id),
      { kind: "group_session", actorId, sessionId },
    );
  });

/** A member left: drop their notifications about the group's sessions (they name the group). */
export async function forgetGroupSessions(userId: string, groupId: string) {
  await getDb()
    .delete(notification)
    .where(
      and(
        eq(notification.userId, userId),
        inArray(
          notification.sessionId,
          getDb()
            .select({ id: groupSession.id })
            .from(groupSession)
            .where(eq(groupSession.groupId, groupId)),
        ),
      ),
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

const groupHref = (groupId: string) => `/community/groups/${groupId}`;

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
      sessionTitle: groupSession.title,
      groupId: studyGroup.id,
      groupName: studyGroup.name,
    })
    .from(notification)
    .leftJoin(post, eq(post.id, notification.postId))
    .leftJoin(board, eq(board.id, post.boardId))
    .leftJoin(groupSession, eq(groupSession.id, notification.sessionId))
    .leftJoin(studyGroup, eq(studyGroup.id, groupSession.groupId))
    .leftJoin(profile, eq(profile.userId, notification.actorId))
    .where(eq(notification.userId, userId))
    .orderBy(desc(notification.createdAt))
    .limit(50);
  return rows.map((r) => {
    const title = r.postDeleted ? "[deleted]" : r.postTitle;
    const who = r.actorDisplayName ?? "Someone";
    const text =
      r.kind === "reply"
        ? `${who} replied to your post “${title}”`
        : r.kind === "moderation"
          ? `A moderator ${ACTION_TEXT[r.action ?? "hide"]} your ${r.targetType}`
          : r.kind === "group_session"
            ? `${who} scheduled “${r.sessionTitle}” in ${r.groupName}`
            : `A ${r.targetType} was hidden after reports`;
    return {
      id: r.id,
      kind: r.kind,
      text,
      actorDisplayName:
        r.kind === "reply" || r.kind === "group_session" ? (r.actorDisplayName ?? null) : null,
      href:
        r.kind === "auto_hidden"
          ? "/community/moderation"
          : r.kind === "group_session"
            ? groupHref(r.groupId as string)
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
    .returning({
      kind: notification.kind,
      postId: notification.postId,
      sessionId: notification.sessionId,
    });
  if (!row) return notFound();
  if (row.kind === "auto_hidden") return { ok: true, href: "/community/moderation" };
  if (row.sessionId) {
    // The group page itself 404s for a former member, so the link reveals nothing new.
    const [g] = await getDb()
      .select({ groupId: groupSession.groupId })
      .from(groupSession)
      .where(eq(groupSession.id, row.sessionId));
    return { ok: true, href: g ? groupHref(g.groupId) : "/notifications" };
  }
  if (!row.postId) return { ok: true, href: "/notifications" };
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
