import { schema } from "@cedt-hub/db";
import { and, eq, inArray } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { updateEvent } from "../calendar/events";
import { getDb } from "../db";
import type { Viewer } from "./access";
import { getBoard, listBoards, listPosts } from "./boards";
import {
  createComment,
  createPost,
  deleteComment,
  deletePost,
  editComment,
  editPost,
  getThread,
} from "./content";
import {
  createGroup,
  createSession,
  deleteGroup,
  deleteSession,
  GROUP_LIMITS,
  getGroup,
  joinGroup,
  leaveGroup,
  listMyGroups,
  rotateInvite,
  updateSession,
} from "./groups";
import { moderate, reportItem, setBan } from "./moderation";
import { createProfile } from "./profile";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("study groups (database)", () => {
  const tag = Date.now().toString(36);
  const ids = ["a", "b", "c", "mod"].map((k) => `gr-${k}-${tag}`);
  const [a, b, c, mod] = ids as [string, string, string, string];
  const viewer = (userId: string): Viewer => ({ userId, moderator: userId === mod });
  const db = () => getDb();
  let groupId = "";
  let courseId = "";
  let postId = "";

  /** A user's calendar copies of this group's sessions. */
  const copies = (userId: string) =>
    db()
      .select({ id: schema.event.id, startsAt: schema.event.startsAt, title: schema.event.title })
      .from(schema.event)
      .where(and(eq(schema.event.userId, userId), eq(schema.event.source, "group")));

  const session = { title: "Study night", date: "2030-01-15", start: "18:00", end: "20:00" };

  beforeAll(async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "groups-db-test-secret");
    await db()
      .insert(schema.user)
      .values(ids.map((id) => ({ id, name: `Real Name ${id}`, email: `${id}@example.com` })));
    // CUNET logins: the account ID is the (synthetic) student ID behind the profile.
    await db()
      .insert(schema.account)
      .values(
        ids.map((id, i) => ({
          id: `acc-${id}`,
          accountId: `69000000${70 + i}`,
          providerId: "cunet",
          userId: id,
        })),
      );
    for (const id of ids) {
      const r = await createProfile(
        { id },
        { displayName: `g${id.split("-")[1]}${tag}`.slice(0, 24), accept: true },
      );
      expect(r).toEqual({ ok: true });
    }
    const [row] = await db()
      .insert(schema.course)
      .values({ userId: a, source: "mcv", sourceId: `crs-${tag}`, code: "2110101", title: "Prog" })
      .returning({ id: schema.course.id });
    courseId = row?.id as string;
  });
  afterAll(async () => {
    await db().delete(schema.user).where(inArray(schema.user.id, ids));
    vi.unstubAllEnvs();
  });

  it("creates an invite-only group with a course label, owner and private board", async () => {
    // Someone else's course is refused.
    expect(await createGroup(viewer(b), { name: "X", courseId })).toMatchObject({ status: 400 });
    const r = await createGroup(viewer(a), { name: "Prog pals", courseId });
    expect(r.ok).toBe(true);
    groupId = (r as { id: string }).id;
    const g = await getGroup(viewer(a), groupId);
    expect(g).toMatchObject({ name: "Prog pals", courseCode: "2110101", owner: true });
    expect(g?.members).toEqual([{ name: `ga${tag}`.slice(0, 24), owner: true }]);
    expect(g?.inviteToken).toBeTruthy();
    // The group board never appears among public boards.
    expect((await listBoards()).some((x) => x.slug === g?.boardSlug)).toBe(false);
  });

  it("a non-member gets nothing from any query, moderators included", async () => {
    const slug = `group-${groupId}`;
    const p = await createPost(viewer(a), { board: slug, title: "Secret", body: "members only" });
    expect(p.ok).toBe(true);
    postId = (p as { id: string }).id;
    expect((await getBoard(viewer(a), slug))?.groupId).toBe(groupId);
    for (const v of [viewer(c), viewer(mod)]) {
      expect(await getGroup(v, groupId)).toBeNull();
      expect(await getBoard(v, slug)).toBeNull();
      expect(await getThread(v, postId)).toBeNull();
      expect(await listMyGroups(v)).toEqual([]);
      expect(await createPost(v, { board: slug, title: "x", body: "x" })).toMatchObject({
        status: 404,
      });
      expect(await createComment(v, postId, { body: "x" })).toMatchObject({ status: 404 });
      expect(
        await reportItem(v, { targetType: "post", targetId: postId, reason: "spam" }),
      ).toMatchObject({ status: 404 });
      expect(await leaveGroup(v, groupId)).toMatchObject({ status: 404 });
      expect(await rotateInvite(v, groupId)).toMatchObject({ status: 404 });
      expect(await createSession(v, groupId, session)).toMatchObject({ status: 404 });
      expect(await deleteGroup(v, groupId)).toMatchObject({ status: 404 });
    }
    const board = await getBoard(viewer(a), slug);
    expect(await listPosts(viewer(a), board?.id as string)).toHaveLength(1);
  });

  it("joins by invite link; tampered and revoked links fail", async () => {
    const token = (await getGroup(viewer(a), groupId))?.inviteToken as string;
    expect(await joinGroup(viewer(b), { token: `${token.slice(0, -2)}xx` })).toMatchObject({
      status: 400,
    });
    expect(await joinGroup(viewer(b), {})).toMatchObject({ status: 400 });
    expect(await joinGroup(viewer(b), { token })).toEqual({ ok: true, id: groupId });
    expect(await joinGroup(viewer(b), { token })).toEqual({ ok: true, id: groupId }); // no-op
    expect((await getGroup(viewer(b), groupId))?.inviteToken).toBeNull(); // owner only
    expect(await rotateInvite(viewer(b), groupId)).toMatchObject({ status: 404 });
    expect(await rotateInvite(viewer(a), groupId)).toEqual({ ok: true });
    expect(await joinGroup(viewer(c), { token })).toMatchObject({ status: 400 });
    // A reported group post opens for moderators, but they still can't browse the group.
    expect(await getThread(viewer(mod), postId)).toBeNull();
    expect(
      await reportItem(viewer(b), { targetType: "post", targetId: postId, reason: "spam" }),
    ).toEqual({ ok: true, hidden: false });
    expect((await getThread(viewer(mod), postId))?.post.title).toBe("Secret");
    expect(await getBoard(viewer(mod), `group-${groupId}`)).toBeNull();
    expect(await getGroup(viewer(mod), groupId)).toBeNull();
    // Once the report is resolved, the moderator's access ends.
    expect(
      await moderate(viewer(mod), { targetType: "post", targetId: postId, action: "restore" }),
    ).toEqual({ ok: true });
    expect(await getThread(viewer(mod), postId)).toBeNull();
    const members = (await getGroup(viewer(b), groupId))?.members.map((m) => m.name);
    expect(members).toHaveLength(2);
    expect(JSON.stringify(await getGroup(viewer(b), groupId))).not.toMatch(/Real Name|@|gr-/);
  });

  it("session copies follow create, update, leave, join, ban and delete", async () => {
    const s = await createSession(viewer(b), groupId, session);
    expect(s.ok).toBe(true);
    const sessionId = (s as { id: string }).id;
    for (const u of [a, b]) expect(await copies(u)).toHaveLength(1);
    expect(await copies(c)).toHaveLength(0);
    const [copy] = await copies(b);
    expect(copy?.startsAt.toISOString()).toBe("2030-01-15T11:00:00.000Z");

    // Copies are read-only for the calendar.
    expect(
      await updateEvent(b, copy?.id as string, {
        title: "Mine now",
        allDay: false,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 1000),
        location: null,
        description: null,
        courseId: null,
      }),
    ).toBe(false);

    // Creator and owner edit; the owner's edit reaches every member.
    expect(
      await updateSession(viewer(a), groupId, sessionId, { ...session, start: "19:00" }),
    ).toEqual({ ok: true });
    expect((await copies(b))[0]?.startsAt.toISOString()).toBe("2030-01-15T12:00:00.000Z");
    expect(
      await updateSession(viewer(b), groupId, sessionId, { ...session, end: "17:00" }),
    ).toMatchObject({ status: 400 });

    // Ban drops a member's copies, unban restores them.
    expect(await setBan(viewer(mod), { name: `gb${tag}` }, true)).toEqual({ ok: true });
    expect(await copies(b)).toHaveLength(0);
    expect(await createSession(viewer(b), groupId, session)).toMatchObject({ status: 403 });
    expect(await setBan(viewer(mod), { name: `gb${tag}` }, false)).toEqual({ ok: true });
    expect(await copies(b)).toHaveLength(1);

    expect(await leaveGroup(viewer(a), groupId)).toMatchObject({ status: 400 }); // owner
    const bPost = await createPost(viewer(b), {
      board: `group-${groupId}`,
      title: "B's",
      body: "b",
    });
    const bComment = await createComment(viewer(b), postId, { body: "b" });
    const bPostId = (bPost as { id: string }).id;
    const bCommentId = (bComment as { id: string }).id;
    expect(await leaveGroup(viewer(b), groupId)).toEqual({ ok: true });
    expect(await copies(b)).toHaveLength(0);
    // A former member can't rewrite or delete what members still read.
    expect(await editPost(viewer(b), bPostId, { title: "x", body: "x" })).toMatchObject({
      status: 404,
    });
    expect(await editComment(viewer(b), bCommentId, { body: "x" })).toMatchObject({
      status: 404,
    });
    expect(await deletePost(viewer(b), bPostId)).toMatchObject({ status: 404 });
    expect(await deleteComment(viewer(b), bCommentId)).toMatchObject({ status: 404 });
    expect(await copies(a)).toHaveLength(1);
    // A former member can no longer change the session they created.
    expect(await deleteSession(viewer(b), groupId, sessionId)).toMatchObject({ status: 404 });

    await rotateInvite(viewer(a), groupId);
    const token = (await getGroup(viewer(a), groupId))?.inviteToken;
    expect(await joinGroup(viewer(b), { token })).toEqual({ ok: true, id: groupId });
    expect(await copies(b)).toHaveLength(1);

    expect(await deleteSession(viewer(a), groupId, sessionId)).toEqual({ ok: true });
    for (const u of [a, b]) expect(await copies(u)).toHaveLength(0);
  });

  it("a banned owner can't delete the group, its sessions or rotate the invite", async () => {
    const s = await createSession(viewer(a), groupId, session);
    const sessionId = (s as { id: string }).id;
    expect(await setBan(viewer(mod), { name: `ga${tag}` }, true)).toEqual({ ok: true });
    expect(await rotateInvite(viewer(a), groupId)).toMatchObject({ status: 403 });
    expect(await deleteSession(viewer(a), groupId, sessionId)).toMatchObject({ status: 403 });
    expect(await deleteGroup(viewer(a), groupId)).toMatchObject({ status: 403 });
    expect(await getGroup(viewer(a), groupId)).not.toBeNull();
    expect(await setBan(viewer(mod), { name: `ga${tag}` }, false)).toEqual({ ok: true });
    expect(await deleteSession(viewer(a), groupId, sessionId)).toEqual({ ok: true });
  });

  it("caps sessions per member per day and groups per owner", async () => {
    const r = await createGroup(viewer(c), { name: "C's" });
    const cGroup = (r as { id: string }).id;
    await db()
      .insert(schema.groupSession)
      .values(
        Array.from({ length: GROUP_LIMITS.sessionsPerDay }, (_, i) => ({
          groupId: cGroup,
          title: `Filler ${i}`,
          startsAt: new Date("2030-02-01T10:00:00Z"),
          endsAt: new Date("2030-02-01T11:00:00Z"),
          createdBy: c,
        })),
      );
    expect(await createSession(viewer(c), cGroup, session)).toMatchObject({ status: 429 });
    await db()
      .insert(schema.studyGroup)
      .values(
        Array.from({ length: GROUP_LIMITS.ownedGroups - 1 }, (_, i) => ({
          name: `Filler ${i}`,
          ownerId: c,
        })),
      );
    expect(await createGroup(viewer(c), { name: "One too many" })).toMatchObject({ status: 429 });
  });

  it("deleting the group removes its board, posts and every copy", async () => {
    await createSession(viewer(a), groupId, session);
    expect(await copies(b)).toHaveLength(1);
    expect(await deleteGroup(viewer(b), groupId)).toMatchObject({ status: 404 });
    expect(await deleteGroup(viewer(a), groupId)).toEqual({ ok: true });
    for (const u of [a, b]) expect(await copies(u)).toHaveLength(0);
    const boards = await db().select().from(schema.board).where(eq(schema.board.groupId, groupId));
    expect(boards).toHaveLength(0);
  });
});
