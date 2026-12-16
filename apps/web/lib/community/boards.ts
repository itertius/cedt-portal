import "server-only";
import { schema } from "@cedt-hub/db";
import { and, desc, eq, inArray, isNull, or, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import type { Viewer } from "./access";

const { board, post, profile } = schema;

/** Public boards, created on first use (an e2e run truncates every table, seeds included). */
export const SEED_BOARDS = [
  { slug: "general", title: "General", description: "Anything CEDT." },
  { slug: "courses", title: "Courses", description: "Questions and tips about courses." },
  { slug: "internships", title: "Internships", description: "Openings, interviews, experiences." },
  { slug: "help", title: "Help", description: "Ask for help with the hub or your studies." },
];
const ORDER = SEED_BOARDS.map((b) => b.slug);

async function seedBoards() {
  await getDb().insert(board).values(SEED_BOARDS).onConflictDoNothing({ target: board.slug });
}

export async function listBoards() {
  const query = () =>
    getDb()
      .select({
        slug: board.slug,
        title: board.title,
        description: board.description,
        posts:
          sql<number>`count(${post.id}) filter (where ${post.deletedAt} is null and ${post.hiddenAt} is null)`.mapWith(
            Number,
          ),
        lastActivity: sql<Date | null>`max(${post.createdAt})`.mapWith((v) =>
          v ? new Date(v) : null,
        ),
      })
      .from(board)
      .leftJoin(post, eq(post.boardId, board.id))
      .where(isNull(board.groupId))
      .groupBy(board.id);
  let rows = await query();
  if (rows.length < SEED_BOARDS.length) {
    await seedBoards();
    rows = await query();
  }
  const rank = (slug: string) => (ORDER.includes(slug) ? ORDER.indexOf(slug) : ORDER.length);
  return rows.sort((a, b) => rank(a.slug) - rank(b.slug) || a.title.localeCompare(b.title));
}

/**
 * Public boards, or a group board the viewer is a member of. To anyone else a group board does
 * not exist. (`${board.groupId}` needs `board` in the query's FROM.)
 */
export const boardReadable = (viewer: Viewer) =>
  sql`(${board.groupId} is null or exists (select 1 from group_member gm where gm.group_id = ${board.groupId} and gm.user_id = ${viewer.userId}))`;

/** A board by slug, if the viewer may read it. */
export async function getBoard(viewer: Viewer, slug: string) {
  const find = async () =>
    (
      await getDb()
        .select()
        .from(board)
        .where(and(eq(board.slug, slug), boardReadable(viewer)))
    )[0] ?? null;
  const found = await find();
  if (found || !ORDER.includes(slug)) return found;
  await seedBoards();
  return find();
}

/** Visible to everyone, or to its author and moderators while hidden. */
export const visibleTo = (viewer: Viewer, table: typeof post | typeof schema.comment) =>
  viewer.moderator
    ? sql`true`
    : (or(isNull(table.hiddenAt), eq(table.authorId, viewer.userId)) ?? sql`false`);

/** Comments that count and show for everyone. */
const visibleComments = sql<number>`(select count(*)::int from comment c where c.post_id = ${post.id} and c.deleted_at is null and c.hidden_at is null)`;

const excerpt = (body: string) => {
  const s = body.replace(/\s+/g, " ").trim();
  return s.length > 140 ? `${s.slice(0, 139)}…` : s;
};

/** The newest 50 posts of a board as the viewer may see them. Author shown by display name only. */
export async function listPosts(viewer: Viewer, boardId: string) {
  const rows = await getDb()
    .select({
      id: post.id,
      title: post.title,
      body: post.body,
      authorName: profile.displayName,
      createdAt: post.createdAt,
      editedAt: post.editedAt,
      hiddenAt: post.hiddenAt,
      deletedAt: post.deletedAt,
      comments: visibleComments.mapWith(Number),
    })
    .from(post)
    .leftJoin(profile, eq(profile.userId, post.authorId))
    .where(and(eq(post.boardId, boardId), visibleTo(viewer, post)))
    .orderBy(desc(post.createdAt))
    .limit(50);
  return (
    rows
      // A deleted post stays only while it holds a conversation.
      .filter((r) => !r.deletedAt || r.comments > 0)
      .map((r) => ({
        id: r.id,
        title: r.deletedAt ? "[deleted]" : r.title,
        excerpt: r.deletedAt ? "" : excerpt(r.body),
        authorName: r.deletedAt ? null : (r.authorName ?? "Unknown"),
        createdAt: r.createdAt,
        edited: Boolean(r.editedAt),
        hidden: Boolean(r.hiddenAt),
        deleted: Boolean(r.deletedAt),
        comments: r.comments,
      }))
  );
}

/** Display names for user ids (moderation lists). */
export async function displayNames(userIds: string[]) {
  if (userIds.length === 0) return new Map<string, string>();
  const rows = await getDb()
    .select({ userId: profile.userId, name: profile.displayName })
    .from(profile)
    .where(inArray(profile.userId, userIds));
  return new Map(rows.map((r) => [r.userId, r.name]));
}
