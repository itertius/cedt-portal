import { schema } from "@cedt-hub/db";
import { eq, inArray } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "../db";
import { isModerator, type Viewer } from "./access";
import { getBoard, listPosts } from "./boards";
import { createComment, createPost, deletePost, editComment, getThread } from "./content";
import { moderate, moderationQueue, reportItem, setBan } from "./moderation";
import { createProfile } from "./profile";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("community rules (database)", () => {
  const tag = Date.now().toString(36);
  const ids = ["a", "b", "c", "d", "e", "mod"].map((k) => `cm-${k}-${tag}`);
  const [a, b, c, d, e, mod] = ids as [string, string, string, string, string, string];
  const viewer = (userId: string): Viewer => ({ userId, moderator: userId === mod });
  const db = () => getDb();
  let board: string;

  beforeAll(async () => {
    await db()
      .insert(schema.user)
      .values(ids.map((id) => ({ id, name: `Real Name ${id}`, email: `${id}@example.com` })));
    // CUNET logins: the account ID is the (synthetic) student ID behind the profile.
    await db()
      .insert(schema.account)
      .values(
        ids.map((id, i) => ({
          id: `acc-${id}`,
          accountId: `69000000${80 + i}`,
          providerId: "cunet",
          userId: id,
        })),
      );
    for (const id of ids) {
      const r = await createProfile(
        { id },
        { displayName: `n${id.split("-")[1]}${tag}`.slice(0, 24), accept: true },
      );
      expect(r).toEqual({ ok: true });
    }
    board = (await getBoard(viewer(a), "general"))?.id as string;
  });
  afterAll(async () => {
    await db().delete(schema.user).where(inArray(schema.user.id, ids));
  });

  it("profiles: rules must be accepted, names are unique case-insensitively, one per student ID", async () => {
    const extra = ["x", "y", "m", "u"].map((k) => `cm-${k}-${tag}`);
    await db()
      .insert(schema.user)
      .values([
        {
          id: `cm-x-${tag}`,
          name: "X",
          email: "6900000098@student.chula.ac.th",
          emailVerified: true,
        },
        { id: `cm-y-${tag}`, name: "Y", email: `cm-y-${tag}@example.com` },
        { id: `cm-m-${tag}`, name: "M", email: `mcv-${tag}@mcv.invalid` },
        { id: `cm-u-${tag}`, name: "U", email: "6900000097@student.chula.ac.th" },
      ]);
    // Y is the same student as X on another login (CUNET proves the ID).
    await db()
      .insert(schema.account)
      .values({
        id: `acc-cm-y-${tag}`,
        accountId: "6900000098",
        providerId: "cunet",
        userId: `cm-y-${tag}`,
      });
    try {
      const x = { id: `cm-x-${tag}` };
      expect(await createProfile(x, { displayName: `Fresh${tag}` })).toMatchObject({
        ok: false,
        status: 400,
      });
      expect(await createProfile(x, { displayName: "6900000098", accept: true })).toMatchObject({
        ok: false,
        error: "Display names can't look like a student ID or email.",
      });
      const taken = `NA${tag}`.toUpperCase();
      expect(await createProfile(x, { displayName: taken, accept: true })).toMatchObject({
        ok: false,
        status: 409,
        error: "That name is taken.",
      });
      expect(await createProfile(x, { displayName: `Fresh${tag}`, accept: true })).toEqual({
        ok: true,
      });
      const [p] = await db().select().from(schema.profile).where(eq(schema.profile.userId, x.id));
      expect(p?.studentKey).toBe("6900000098");
      // A second login of the same student (same ID, other account) gets no second profile.
      expect(
        await createProfile({ id: `cm-y-${tag}` }, { displayName: `Other${tag}`, accept: true }),
      ).toMatchObject({ ok: false, status: 409 });
      // No proven student ID (MCV placeholder, unverified student email): no profile at all.
      for (const id of [`cm-m-${tag}`, `cm-u-${tag}`]) {
        expect(
          await createProfile(
            { id },
            { displayName: `Nokey${id.slice(3, 4)}${tag}`, accept: true },
          ),
        ).toMatchObject({ ok: false, status: 403 });
      }
    } finally {
      await db().delete(schema.user).where(inArray(schema.user.id, extra));
    }
  });

  it("3 distinct reporters hide a comment; duplicates don't count; a moderator restores it", async () => {
    const p = await createPost(viewer(a), { board: "general", title: "Hello", body: "First" });
    if (!p.ok) throw new Error(p.error);
    const cm = await createComment(viewer(b), p.id, { body: "B's comment" });
    if (!cm.ok) throw new Error(cm.error);
    const target = { targetType: "comment", targetId: cm.id, reason: "spam" };

    expect(await reportItem(viewer(b), target)).toMatchObject({ ok: false, status: 400 }); // own
    expect(await reportItem(viewer(a), target)).toEqual({ ok: true, hidden: false });
    expect(await reportItem(viewer(a), target)).toEqual({ ok: true, hidden: false }); // no-op
    expect(await reportItem(viewer(c), target)).toEqual({ ok: true, hidden: false });
    const shown = await getThread(viewer(e), p.id);
    expect(shown?.comments.map((x) => x.id)).toContain(cm.id);

    expect(await reportItem(viewer(d), target)).toEqual({ ok: true, hidden: true });
    expect((await getThread(viewer(e), p.id))?.comments).toHaveLength(0);
    const own = await getThread(viewer(b), p.id);
    expect(own?.comments[0]).toMatchObject({ id: cm.id, hidden: true, mine: true });
    expect((await getThread(viewer(mod), p.id))?.comments[0]?.hidden).toBe(true);

    // Editing a hidden item does not unhide it.
    expect(await editComment(viewer(b), cm.id, { body: "edited" })).toEqual({ ok: true });
    expect((await getThread(viewer(e), p.id))?.comments).toHaveLength(0);

    // Only moderators see the queue or act.
    expect(await moderationQueue(viewer(a))).toBeNull();
    expect(
      await moderate(viewer(a), { targetType: "comment", targetId: cm.id, action: "restore" }),
    ).toMatchObject({ ok: false, status: 404 });
    const queue = await moderationQueue(viewer(mod));
    const item = queue?.find((q) => q.targetId === cm.id);
    expect(item).toMatchObject({ reports: 3, hidden: true, reasons: "Spam ×3" });
    expect(JSON.stringify(item)).not.toMatch(/example\.com|Real Name|cm-b-/);

    expect(
      await moderate(viewer(mod), { targetType: "comment", targetId: cm.id, action: "restore" }),
    ).toEqual({ ok: true });
    expect((await getThread(viewer(e), p.id))?.comments[0]?.id).toBe(cm.id);
    const reports = await db()
      .select()
      .from(schema.report)
      .where(eq(schema.report.targetId, cm.id));
    expect(reports.every((r) => r.resolvedBy === mod && r.action === "restore")).toBe(true);
    expect((await moderationQueue(viewer(mod)))?.some((q) => q.targetId === cm.id)).toBe(false);
  });

  it("a moderator delete keeps the body as evidence; the post is gone for readers", async () => {
    const p = await createPost(viewer(c), { board: "general", title: "Bad", body: "evidence" });
    if (!p.ok) throw new Error(p.error);
    await reportItem(viewer(a), { targetType: "post", targetId: p.id, reason: "harassment" });
    expect(
      await moderate(viewer(mod), { targetType: "post", targetId: p.id, action: "delete" }),
    ).toEqual({ ok: true });
    const [row] = await db().select().from(schema.post).where(eq(schema.post.id, p.id));
    expect(row).toMatchObject({ body: "evidence", hiddenReason: "moderator" });
    expect(row?.deletedAt).not.toBeNull();
    expect(await getThread(viewer(e), p.id)).toBeNull();
    expect((await listPosts(viewer(e), board)).some((x) => x.id === p.id)).toBe(false);
  });

  it("restore never undoes the author's own delete, even after a moderator delete", async () => {
    const p = await createPost(viewer(d), { board: "general", title: "Gone", body: "mine" });
    if (!p.ok) throw new Error(p.error);
    await reportItem(viewer(a), { targetType: "post", targetId: p.id, reason: "spam" });
    expect(await deletePost(viewer(d), p.id)).toEqual({ ok: true });
    const act = (action: string) =>
      moderate(viewer(mod), { targetType: "post", targetId: p.id, action });
    expect(await act("delete")).toEqual({ ok: true });
    expect(await act("restore")).toEqual({ ok: true });
    const [row] = await db().select().from(schema.post).where(eq(schema.post.id, p.id));
    expect(row?.deletedAt).not.toBeNull();
    expect(await getThread(viewer(e), p.id)).toBeNull();
  });

  it("a banned user reads but every write is refused and creates no row", async () => {
    const p = await createPost(viewer(a), { board: "general", title: "Ban test", body: "x" });
    if (!p.ok) throw new Error(p.error);
    expect(await setBan(viewer(a), { targetType: "post", targetId: p.id }, true)).toMatchObject({
      status: 404,
    });
    const cm = await createComment(viewer(b), p.id, { body: "before ban" });
    if (!cm.ok) throw new Error(cm.error);
    expect(
      await setBan(viewer(mod), { targetType: "comment", targetId: cm.id, reason: "spam" }, true),
    ).toEqual({ ok: true });
    const [prof] = await db().select().from(schema.profile).where(eq(schema.profile.userId, b));
    expect(prof).toMatchObject({ bannedBy: mod, bannedReason: "spam" });

    const before = await db().select().from(schema.comment).where(eq(schema.comment.authorId, b));
    expect(await createComment(viewer(b), p.id, { body: "after" })).toMatchObject({ status: 403 });
    expect(await createPost(viewer(b), { board: "general", title: "t", body: "x" })).toMatchObject({
      status: 403,
    });
    expect(await editComment(viewer(b), cm.id, { body: "x" })).toMatchObject({ status: 403 });
    expect(
      await reportItem(viewer(b), { targetType: "post", targetId: p.id, reason: "spam" }),
    ).toMatchObject({ status: 403 });
    const after = await db().select().from(schema.comment).where(eq(schema.comment.authorId, b));
    expect(after).toHaveLength(before.length);
    expect(await getThread(viewer(b), p.id)).not.toBeNull(); // still reads

    const name = (await db().select().from(schema.profile).where(eq(schema.profile.userId, b)))[0]
      ?.displayName;
    expect(await setBan(viewer(mod), { name: name?.toUpperCase() }, false)).toEqual({ ok: true });
    expect(await createComment(viewer(b), p.id, { body: "back" })).toMatchObject({ ok: true });
  });

  it("only the author edits; sizes are capped", async () => {
    const p = await createPost(viewer(c), { board: "general", title: "Mine", body: "x" });
    if (!p.ok) throw new Error(p.error);
    const cm = await createComment(viewer(c), p.id, { body: "mine" });
    if (!cm.ok) throw new Error(cm.error);
    expect(await editComment(viewer(d), cm.id, { body: "hijack" })).toMatchObject({ status: 404 });
    expect(
      await createPost(viewer(c), { board: "general", title: "Big", body: "x".repeat(10_001) }),
    ).toMatchObject({ status: 400, error: "Post can be at most 10,000 characters." });
    expect(await createComment(viewer(c), p.id, { body: "x".repeat(4_001) })).toMatchObject({
      status: 400,
    });
    expect(await createPost(viewer(c), { board: "nope", title: "t", body: "x" })).toMatchObject({
      status: 404,
    });
  });

  it("rate limits: 10 posts per hour, 60 comments per hour, 20 reports per day", async () => {
    // e has made no posts yet.
    for (let i = 0; i < 10; i++) {
      expect(
        await createPost(viewer(e), { board: "general", title: `p${i}`, body: "x" }),
      ).toMatchObject({ ok: true });
    }
    expect(await createPost(viewer(e), { board: "general", title: "11", body: "x" })).toMatchObject(
      { status: 429 },
    );

    const p = await createPost(viewer(d), { board: "general", title: "Thread", body: "x" });
    if (!p.ok) throw new Error(p.error);
    await db()
      .insert(schema.comment)
      .values(Array.from({ length: 60 }, () => ({ postId: p.id, authorId: d, body: "c" })));
    expect(await createComment(viewer(d), p.id, { body: "61" })).toMatchObject({ status: 429 });

    const targets = await db()
      .insert(schema.post)
      .values(
        Array.from({ length: 21 }, (_, i) => ({
          boardId: board,
          authorId: a,
          title: `r${i}`,
          body: "x",
        })),
      )
      .returning({ id: schema.post.id });
    for (const t of targets.slice(0, 20)) {
      expect(
        await reportItem(viewer(mod), { targetType: "post", targetId: t.id, reason: "spam" }),
      ).toMatchObject({ ok: true });
    }
    expect(
      await reportItem(viewer(mod), {
        targetType: "post",
        targetId: targets[20]?.id,
        reason: "spam",
      }),
    ).toMatchObject({ status: 429 });
  });

  it("thread JSON carries display names and `mine`, never ids, emails or real names", async () => {
    const p = await createPost(viewer(b), { board: "general", title: "PII", body: "x" });
    if (!p.ok) throw new Error(p.error);
    await createComment(viewer(c), p.id, { body: "hi" });
    const json = JSON.stringify(await getThread(viewer(c), p.id));
    expect(json).toContain(`"mine":true`);
    expect(json).not.toMatch(/example\.com|Real Name|cm-b-|cm-c-|authorId/);
  });

  it("MODERATOR_EMAILS: verified emails only, empty means nobody", () => {
    const user = { email: "mod@example.com", emailVerified: true };
    vi.stubEnv("MODERATOR_EMAILS", "");
    expect(isModerator(user)).toBe(false);
    vi.stubEnv("MODERATOR_EMAILS", "mod@example.com");
    expect(isModerator(user)).toBe(true);
    expect(isModerator({ ...user, emailVerified: false })).toBe(false);
    vi.unstubAllEnvs();
  });
});
