import "server-only";
import { schema } from "@cedt-hub/db";
import { and, asc, eq, inArray, isNull, or, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import {
  fail,
  isUuid,
  LIMITS,
  notFound,
  overLimit,
  type Result,
  text,
  type Viewer,
  writeGate,
} from "./access";
import { boardReadable, getBoard, visibleTo } from "./boards";
import { notifyReply } from "./notifications";

const { board, comment, post, profile, report } = schema;
const HOUR = 3_600_000;

export async function createPost(
  viewer: Viewer,
  input: { board?: unknown; title?: unknown; body?: unknown },
): Promise<Result<{ id: string; boardSlug: string }>> {
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const b = typeof input.board === "string" ? await getBoard(viewer, input.board) : null;
  if (!b) return notFound();
  const title = text(input.title, LIMITS.title, "Title");
  if (typeof title !== "string") return title;
  const body = text(input.body, LIMITS.postBody, "Post");
  if (typeof body !== "string") return body;
  if (await overLimit(post, viewer.userId, HOUR, LIMITS.postsPerHour)) {
    return fail(429, "You've posted a lot this hour. Try again later.");
  }
  const [row] = await getDb()
    .insert(post)
    .values({ boardId: b.id, authorId: viewer.userId, title, body })
    .returning({ id: post.id });
  return { ok: true, id: row?.id as string, boardSlug: b.slug };
}

/**
 * The viewer's own, undeleted post or comment on a board they can still read (a former group
 * member can't edit what members read). Anyone else's looks like it doesn't exist.
 */
async function ownItem(viewer: Viewer, type: "post" | "comment", id: unknown) {
  if (!isUuid(id)) return null;
  const t = type === "post" ? post : comment;
  const mine = and(eq(t.id, id), eq(t.authorId, viewer.userId), isNull(t.deletedAt));
  const q = getDb().select({ id: t.id }).from(t);
  const [row] = await (type === "post"
    ? q.innerJoin(board, eq(board.id, post.boardId))
    : q.innerJoin(post, eq(post.id, comment.postId)).innerJoin(board, eq(board.id, post.boardId))
  ).where(and(mine, boardReadable(viewer)));
  return row ?? null;
}

/** Edit marks the item "edited". It never unhides a hidden item. */
export async function editPost(
  viewer: Viewer,
  id: unknown,
  input: { title?: unknown; body?: unknown },
): Promise<Result> {
  if (!(await ownItem(viewer, "post", id))) return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const title = text(input.title, LIMITS.title, "Title");
  if (typeof title !== "string") return title;
  const body = text(input.body, LIMITS.postBody, "Post");
  if (typeof body !== "string") return body;
  await getDb()
    .update(post)
    .set({ title, body, editedAt: new Date() })
    .where(eq(post.id, id as string));
  return { ok: true };
}

/** Author delete: the content is cleared; the card stays while it has comments. */
export async function deletePost(viewer: Viewer, id: unknown): Promise<Result> {
  if (!(await ownItem(viewer, "post", id))) return notFound();
  await getDb()
    .update(post)
    .set({ title: "", body: "", deletedAt: new Date() })
    .where(eq(post.id, id as string));
  return { ok: true };
}

/** A post the viewer may see (hidden ones only for the author and moderators). */
async function visiblePost(viewer: Viewer, id: unknown) {
  if (!isUuid(id)) return null;
  const [row] = await getDb()
    .select({ id: post.id, authorId: post.authorId, deletedAt: post.deletedAt })
    .from(post)
    .innerJoin(board, eq(board.id, post.boardId))
    .where(and(eq(post.id, id), visibleTo(viewer, post), boardReadable(viewer)));
  return row ?? null;
}

export async function createComment(
  viewer: Viewer,
  postId: unknown,
  input: { body?: unknown },
): Promise<Result<{ id: string }>> {
  const p = await visiblePost(viewer, postId);
  if (!p || p.deletedAt) return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const body = text(input.body, LIMITS.commentBody, "Comment");
  if (typeof body !== "string") return body;
  if (await overLimit(comment, viewer.userId, HOUR, LIMITS.commentsPerHour)) {
    return fail(429, "You've commented a lot this hour. Try again later.");
  }
  const [row] = await getDb()
    .insert(comment)
    .values({ postId: p.id, authorId: viewer.userId, body })
    .returning({ id: comment.id });
  const id = row?.id as string;
  await notifyReply(p.authorId, viewer.userId, p.id, id);
  return { ok: true, id };
}

export async function editComment(
  viewer: Viewer,
  id: unknown,
  input: { body?: unknown },
): Promise<Result> {
  if (!(await ownItem(viewer, "comment", id))) return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const body = text(input.body, LIMITS.commentBody, "Comment");
  if (typeof body !== "string") return body;
  await getDb()
    .update(comment)
    .set({ body, editedAt: new Date() })
    .where(eq(comment.id, id as string));
  return { ok: true };
}

export async function deleteComment(viewer: Viewer, id: unknown): Promise<Result> {
  if (!(await ownItem(viewer, "comment", id))) return notFound();
  await getDb()
    .update(comment)
    .set({ body: "", deletedAt: new Date() })
    .where(eq(comment.id, id as string));
  return { ok: true };
}

/**
 * What a viewer may see of one item. Safe to send to the browser: a display name and `mine`,
 * never a user id, email or student ID.
 */
export interface ThreadItem {
  id: string;
  body: string;
  authorName: string | null;
  createdAt: string;
  editedAt: string | null;
  hidden: boolean;
  deleted: boolean;
  mine: boolean;
  reported: boolean;
}

interface Row {
  id: string;
  body: string;
  authorId: string;
  authorName: string | null;
  createdAt: Date;
  editedAt: Date | null;
  hiddenAt: Date | null;
  deletedAt: Date | null;
}

const toItem = (viewer: Viewer, r: Row, reported: Set<string>): ThreadItem =>
  r.deletedAt
    ? {
        id: r.id,
        body: "",
        authorName: null,
        createdAt: r.createdAt.toISOString(),
        editedAt: null,
        hidden: false,
        deleted: true,
        mine: false,
        reported: true,
      }
    : {
        id: r.id,
        body: r.body,
        authorName: r.authorName ?? "Unknown",
        createdAt: r.createdAt.toISOString(),
        editedAt: r.editedAt?.toISOString() ?? null,
        hidden: Boolean(r.hiddenAt),
        deleted: false,
        mine: r.authorId === viewer.userId,
        reported: reported.has(r.id),
      };

/** The post or one of its comments has an open report: moderators may open it on a group board. */
const reportedThread = sql`exists (select 1 from report r where r.resolved_at is null and ((r.target_type = 'post' and r.target_id = ${post.id}) or (r.target_type = 'comment' and r.target_id in (select c.id from comment c where c.post_id = ${post.id}))))`;

/**
 * A post with its comments, or null when it doesn't exist for this viewer. Group board posts
 * exist only for members (and for moderators when reported; they still can't browse the group).
 */
export async function getThread(viewer: Viewer, postId: unknown) {
  if (!isUuid(postId)) return null;
  const db = getDb();
  const [p] = await db
    .select({
      id: post.id,
      title: post.title,
      body: post.body,
      authorId: post.authorId,
      authorName: profile.displayName,
      createdAt: post.createdAt,
      editedAt: post.editedAt,
      hiddenAt: post.hiddenAt,
      deletedAt: post.deletedAt,
      boardSlug: board.slug,
      boardTitle: board.title,
      groupId: board.groupId,
    })
    .from(post)
    .innerJoin(board, eq(board.id, post.boardId))
    .leftJoin(profile, eq(profile.userId, post.authorId))
    .where(
      and(
        eq(post.id, postId),
        visibleTo(viewer, post),
        viewer.moderator ? or(boardReadable(viewer), reportedThread) : boardReadable(viewer),
      ),
    );
  if (!p) return null;
  const comments = await db
    .select({
      id: comment.id,
      body: comment.body,
      authorId: comment.authorId,
      authorName: profile.displayName,
      createdAt: comment.createdAt,
      editedAt: comment.editedAt,
      hiddenAt: comment.hiddenAt,
      deletedAt: comment.deletedAt,
    })
    .from(comment)
    .leftJoin(profile, eq(profile.userId, comment.authorId))
    .where(and(eq(comment.postId, p.id), visibleTo(viewer, comment)))
    .orderBy(asc(comment.createdAt));
  if (p.deletedAt && comments.length === 0) return null;
  const ids = [p.id, ...comments.map((c) => c.id)];
  const mine = await db
    .select({ targetId: report.targetId })
    .from(report)
    .where(and(eq(report.reporterId, viewer.userId), inArray(report.targetId, ids)));
  const reported = new Set(mine.map((r) => r.targetId));
  return {
    board: { slug: p.boardSlug, title: p.boardTitle, groupId: p.groupId },
    post: { ...toItem(viewer, p, reported), title: p.deletedAt ? "[deleted]" : p.title },
    comments: comments.map((c) => toItem(viewer, c, reported)),
  };
}
