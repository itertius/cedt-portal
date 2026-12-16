import { schema } from "@cedt-hub/db";
import { eq, inArray } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "../db";
import type { Viewer } from "./access";
import { createComment, createPost } from "./content";
import { createGroup, createSession, leaveGroup } from "./groups";
import { moderate, reportItem } from "./moderation";
import { listNotifications, markAllRead, openNotification, unreadCount } from "./notifications";
import { createProfile } from "./profile";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("notifications (database)", () => {
  const tag = Date.now().toString(36);
  const ids = ["a", "b", "c", "d", "mod"].map((k) => `nt-${k}-${tag}`);
  const [a, b, c, d, mod] = ids as [string, string, string, string, string];
  const viewer = (userId: string): Viewer => ({ userId, moderator: userId === mod });
  const nameOf = (id: string) => `n${id.split("-")[1]}${tag}`.slice(0, 24);

  beforeAll(async () => {
    vi.stubEnv("MODERATOR_EMAILS", `${mod}@example.com`);
    await getDb()
      .insert(schema.user)
      .values(
        ids.map((id) => ({
          id,
          name: `Real Name ${id}`,
          email: `${id}@example.com`,
          emailVerified: true,
        })),
      );
    // CUNET logins: the account ID is the (synthetic) student ID behind the profile.
    await getDb()
      .insert(schema.account)
      .values(
        ids.map((id, i) => ({
          id: `acc-${id}`,
          accountId: `69000000${90 + i}`,
          providerId: "cunet",
          userId: id,
        })),
      );
    for (const id of ids) {
      const r = await createProfile({ id }, { displayName: nameOf(id), accept: true });
      expect(r).toEqual({ ok: true });
    }
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await getDb().delete(schema.user).where(inArray(schema.user.id, ids));
  });

  it("a reply notifies the post author by display name; own replies don't; only the owner opens it", async () => {
    const p = await createPost(viewer(a), { board: "general", title: "Ping", body: "x" });
    if (!p.ok) throw new Error(p.error);
    await createComment(viewer(a), p.id, { body: "my own reply" });
    expect(await unreadCount(a)).toBe(0);

    const cm = await createComment(viewer(b), p.id, { body: "hi" });
    if (!cm.ok) throw new Error(cm.error);
    expect(await unreadCount(a)).toBe(1);
    expect(await unreadCount(b)).toBe(0);

    const [n] = await listNotifications(a);
    expect(n).toMatchObject({
      kind: "reply",
      text: `${nameOf(b)} replied to your post “Ping”`,
      actorDisplayName: nameOf(b),
      href: `/community/general/${p.id}`,
      unread: true,
    });
    expect(JSON.stringify(n)).not.toMatch(/example\.com|Real Name|nt-b-/);

    // Someone else's notification looks like it doesn't exist, and stays unread.
    expect(await openNotification(b, n?.id)).toMatchObject({ ok: false, status: 404 });
    expect(await openNotification(b, "not-a-uuid")).toMatchObject({ ok: false, status: 404 });
    expect(await unreadCount(a)).toBe(1);
    expect(await openNotification(a, n?.id)).toEqual({ ok: true, href: n?.href });
    expect(await unreadCount(a)).toBe(0);

    await createComment(viewer(c), p.id, { body: "me too" });
    await createComment(viewer(d), p.id, { body: "and me" });
    expect(await unreadCount(a)).toBe(2);
    await markAllRead(b); // only the caller's own
    expect(await unreadCount(a)).toBe(2);
    await markAllRead(a);
    expect(await unreadCount(a)).toBe(0);
  });

  it("auto-hide notifies moderators; a moderator's action notifies the author, unnamed", async () => {
    const p = await createPost(viewer(a), { board: "general", title: "Thread", body: "x" });
    if (!p.ok) throw new Error(p.error);
    const cm = await createComment(viewer(b), p.id, { body: "rude" });
    if (!cm.ok) throw new Error(cm.error);
    await markAllRead(a);
    const target = { targetType: "comment", targetId: cm.id, reason: "harassment" };
    for (const r of [a, c]) await reportItem(viewer(r), target);
    expect(await unreadCount(mod)).toBe(0);
    expect(await reportItem(viewer(d), target)).toEqual({ ok: true, hidden: true });
    const [flag] = await listNotifications(mod);
    expect(flag).toMatchObject({
      kind: "auto_hidden",
      text: "A comment was hidden after reports",
      href: "/community/moderation",
      actorDisplayName: null,
    });
    // Reporters are anonymous: nobody else got anything from the reports.
    for (const u of [a, b, c, d]) expect(await unreadCount(u)).toBe(0);

    expect(
      await moderate(viewer(mod), { targetType: "comment", targetId: cm.id, action: "delete" }),
    ).toEqual({ ok: true });
    const [removed] = await listNotifications(b);
    expect(removed).toMatchObject({
      kind: "moderation",
      text: "A moderator removed your comment",
      actorDisplayName: null,
      href: `/community/general/${p.id}`,
    });
    expect(JSON.stringify(removed)).not.toContain(nameOf(mod));
    const [row] = await getDb()
      .select({ actorId: schema.notification.actorId })
      .from(schema.notification)
      .where(eq(schema.notification.userId, b));
    expect(row?.actorId).toBeNull();
  });

  it("a new group session notifies the other members by display name; leaving drops it", async () => {
    const g = await createGroup(viewer(c), { name: "Night owls" });
    if (!g.ok) throw new Error(g.error);
    await getDb()
      .insert(schema.groupMember)
      .values([d, b].map((userId) => ({ groupId: g.id, userId, role: "member" as const })));
    for (const u of [b, c, d]) await markAllRead(u);
    const s = await createSession(viewer(c), g.id, {
      title: "Exam prep",
      date: "2030-01-15",
      start: "18:00",
      end: "20:00",
    });
    if (!s.ok) throw new Error(s.error);
    expect(await unreadCount(c)).toBe(0);
    const [n] = await listNotifications(d);
    expect(n).toMatchObject({
      kind: "group_session",
      text: `${nameOf(c)} scheduled “Exam prep” in Night owls`,
      actorDisplayName: nameOf(c),
      href: `/community/groups/${g.id}`,
      unread: true,
    });
    expect(JSON.stringify(n)).not.toMatch(/example\.com|Real Name|nt-c-/);
    expect(await openNotification(d, n?.id)).toEqual({ ok: true, href: n?.href });

    // Leaving drops the notifications that name the group.
    expect(await unreadCount(b)).toBe(1);
    expect(await leaveGroup(viewer(b), g.id)).toEqual({ ok: true });
    expect(await unreadCount(b)).toBe(0);
    expect((await listNotifications(b)).some((x) => x.kind === "group_session")).toBe(false);
  });
});
