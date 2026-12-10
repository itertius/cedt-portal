import "server-only";
import { schema } from "@cedt-hub/db";
import { and, asc, count, desc, eq, gte, sql } from "@cedt-hub/db/orm";
import { eventInputSchema } from "../calendar/events";
import { getDb } from "../db";
import { fail, isUuid, notFound, type Result, text, type Viewer, writeGate } from "./access";
import { signInvite, verifyInvite } from "./invite";
import { forgetGroupSessions, notifyGroupSession } from "./notifications";
import { syncGroupCopies } from "./sessions";

const { board, course, groupMember, groupSession, profile, studyGroup } = schema;
const DAY = 86_400_000;

export const GROUP_LIMITS = {
  name: 80,
  description: 500,
  ownedGroups: 20,
  sessionsPerDay: 20,
  sessionTitle: 200,
} as const;

/** Board slug of a group's private board. */
export const groupBoardSlug = (groupId: string) => `group-${groupId}`;

function inviteSecret() {
  const s = process.env.BETTER_AUTH_SECRET;
  if (!s) throw new Error("BETTER_AUTH_SECRET is not set");
  return s;
}

/** The viewer's role in a group, or null. Every group read and write starts here. */
export async function roleIn(viewer: Viewer, groupId: unknown) {
  if (!isUuid(groupId)) return null;
  const [m] = await getDb()
    .select({ role: groupMember.role })
    .from(groupMember)
    .where(and(eq(groupMember.groupId, groupId), eq(groupMember.userId, viewer.userId)));
  return m?.role ?? null;
}

export async function createGroup(
  viewer: Viewer,
  input: { name?: unknown; description?: unknown; courseId?: unknown },
): Promise<Result<{ id: string }>> {
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const name = text(input.name, GROUP_LIMITS.name, "Name");
  if (typeof name !== "string") return name;
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (description.length > GROUP_LIMITS.description) {
    return fail(400, `Description can be at most ${GROUP_LIMITS.description} characters.`);
  }
  const db = getDb();
  // The course label must be one of the viewer's own courses.
  let label: { sourceId: string; code: string | null } | undefined;
  if (input.courseId) {
    if (!isUuid(input.courseId)) return fail(400, "Pick one of your courses.");
    [label] = await db
      .select({ sourceId: course.sourceId, code: course.code })
      .from(course)
      .where(and(eq(course.id, input.courseId), eq(course.userId, viewer.userId)));
    if (!label) return fail(400, "Pick one of your courses.");
  }
  // shortcut: caps groups owned now, not creations; deleting one frees a slot.
  const [owned] = await db
    .select({ n: count() })
    .from(studyGroup)
    .where(eq(studyGroup.ownerId, viewer.userId));
  if ((owned?.n ?? 0) >= GROUP_LIMITS.ownedGroups) {
    return fail(429, `You can own at most ${GROUP_LIMITS.ownedGroups} groups.`);
  }
  const id = await db.transaction(async (tx) => {
    const [g] = await tx
      .insert(studyGroup)
      .values({
        name,
        description,
        courseSourceId: label?.sourceId ?? null,
        courseCode: label?.code ?? null,
        ownerId: viewer.userId,
      })
      .returning({ id: studyGroup.id });
    const groupId = g?.id as string;
    await tx.insert(groupMember).values({ groupId, userId: viewer.userId, role: "owner" });
    await tx
      .insert(board)
      .values({ slug: groupBoardSlug(groupId), title: name, description, groupId });
    return groupId;
  });
  return { ok: true, id };
}

const memberCount = sql<number>`(select count(*)::int from group_member gm where gm.group_id = ${studyGroup.id})`;

/** The viewer's groups (invite-only: nobody else sees them listed). */
export async function listMyGroups(viewer: Viewer) {
  return getDb()
    .select({
      id: studyGroup.id,
      name: studyGroup.name,
      courseCode: studyGroup.courseCode,
      members: memberCount.mapWith(Number),
      owner: sql<boolean>`${groupMember.role} = 'owner'`,
    })
    .from(groupMember)
    .innerJoin(studyGroup, eq(studyGroup.id, groupMember.groupId))
    .where(eq(groupMember.userId, viewer.userId))
    .orderBy(desc(groupMember.joinedAt));
}

/**
 * A group as a member sees it, or null for everyone else (non-members can't tell it exists).
 * Members appear by display name only; sessions say `canEdit`, never who created them.
 */
export async function getGroup(viewer: Viewer, groupId: unknown) {
  const role = await roleIn(viewer, groupId);
  if (!role) return null;
  const id = groupId as string;
  const db = getDb();
  const [[g], members, sessions] = await Promise.all([
    db.select().from(studyGroup).where(eq(studyGroup.id, id)),
    db
      .select({ name: profile.displayName, role: groupMember.role })
      .from(groupMember)
      .leftJoin(profile, eq(profile.userId, groupMember.userId))
      .where(eq(groupMember.groupId, id))
      .orderBy(asc(groupMember.joinedAt)),
    db
      .select({
        id: groupSession.id,
        title: groupSession.title,
        startsAt: groupSession.startsAt,
        endsAt: groupSession.endsAt,
        location: groupSession.location,
        createdBy: groupSession.createdBy,
      })
      .from(groupSession)
      .where(eq(groupSession.groupId, id))
      .orderBy(asc(groupSession.startsAt)),
  ]);
  if (!g) return null;
  const owner = role === "owner";
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    courseCode: g.courseCode,
    owner,
    boardSlug: groupBoardSlug(g.id),
    members: members.map((m) => ({ name: m.name ?? "Unknown", owner: m.role === "owner" })),
    sessions: sessions.map(({ createdBy, ...s }) => ({
      ...s,
      canEdit: owner || createdBy === viewer.userId,
    })),
    inviteToken: owner ? signInvite(g.id, g.inviteVersion, inviteSecret()) : null,
  };
}

/** Owner: revoke every earlier invite link. */
export async function rotateInvite(viewer: Viewer, groupId: unknown): Promise<Result> {
  if ((await roleIn(viewer, groupId)) !== "owner") return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  await getDb()
    .update(studyGroup)
    .set({ inviteVersion: sql`${studyGroup.inviteVersion} + 1` })
    .where(eq(studyGroup.id, groupId as string));
  return { ok: true };
}

/** The group a valid, current invite token names (for the "Join {name}?" screen). */
export async function invitedGroup(token: unknown) {
  const t = verifyInvite(token, inviteSecret());
  if (!t) return null;
  const [g] = await getDb()
    .select({ id: studyGroup.id, name: studyGroup.name, version: studyGroup.inviteVersion })
    .from(studyGroup)
    .where(eq(studyGroup.id, t.groupId));
  return g && g.version === t.version ? { id: g.id, name: g.name } : null;
}

export async function joinGroup(
  viewer: Viewer,
  input: { token?: unknown },
): Promise<Result<{ id: string }>> {
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const g = await invitedGroup(input.token);
  if (!g) return fail(400, "This invite link is invalid or expired.");
  await getDb()
    .insert(groupMember)
    .values({ groupId: g.id, userId: viewer.userId, role: "member" })
    .onConflictDoNothing();
  await syncGroupCopies(g.id);
  return { ok: true, id: g.id };
}

/** Members leave; the owner deletes the group instead. Not ban-gated, so a banned user can leave. */
export async function leaveGroup(viewer: Viewer, groupId: unknown): Promise<Result> {
  const role = await roleIn(viewer, groupId);
  if (!role) return notFound();
  if (role === "owner") return fail(400, "Owners delete the group instead of leaving.");
  await getDb()
    .delete(groupMember)
    .where(and(eq(groupMember.groupId, groupId as string), eq(groupMember.userId, viewer.userId)));
  await syncGroupCopies(groupId as string);
  await forgetGroupSessions(viewer.userId, groupId as string);
  return { ok: true };
}

/** Owner: delete the group, its board, posts, sessions and every member's copies. */
export async function deleteGroup(viewer: Viewer, groupId: unknown): Promise<Result> {
  if ((await roleIn(viewer, groupId)) !== "owner") return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  await getDb()
    .delete(studyGroup)
    .where(eq(studyGroup.id, groupId as string));
  await syncGroupCopies(groupId as string);
  return { ok: true };
}

/** Session form: title, date, start, end (Bangkok local), location. */
function parseSession(input: Record<string, unknown>) {
  const str = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined);
  const parsed = eventInputSchema.safeParse({
    title: str("title") ?? "",
    date: str("date") ?? "",
    allDay: false,
    start: str("start"),
    end: str("end"),
    location: str("location"),
  });
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Check the session.");
  const { title, startsAt, endsAt, location } = parsed.data;
  return { title, startsAt, endsAt, location };
}

export async function createSession(
  viewer: Viewer,
  groupId: unknown,
  input: Record<string, unknown>,
): Promise<Result<{ id: string }>> {
  if (!(await roleIn(viewer, groupId))) return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const s = parseSession(input);
  if ("ok" in s) return s;
  const db = getDb();
  // shortcut: counts live sessions only, so deleting one frees a slot and updates are uncapped;
  // add a per-user creation counter if create/delete loops show up.
  const [made] = await db
    .select({ n: count() })
    .from(groupSession)
    .where(
      and(
        eq(groupSession.createdBy, viewer.userId),
        gte(groupSession.createdAt, new Date(Date.now() - DAY)),
      ),
    );
  if ((made?.n ?? 0) >= GROUP_LIMITS.sessionsPerDay) {
    return fail(429, "You've scheduled a lot of sessions today. Try again tomorrow.");
  }
  const [row] = await db
    .insert(groupSession)
    .values({ ...s, groupId: groupId as string, createdBy: viewer.userId })
    .returning({ id: groupSession.id });
  await syncGroupCopies(groupId as string);
  await notifyGroupSession(groupId as string, row?.id as string, viewer.userId);
  return { ok: true, id: row?.id as string };
}

/** A session the viewer may change: its creator or the group owner. */
async function editableSession(viewer: Viewer, groupId: unknown, sessionId: unknown) {
  const role = await roleIn(viewer, groupId);
  if (!role || !isUuid(sessionId)) return null;
  const [s] = await getDb()
    .select({ id: groupSession.id, createdBy: groupSession.createdBy })
    .from(groupSession)
    .where(and(eq(groupSession.id, sessionId), eq(groupSession.groupId, groupId as string)));
  return s && (role === "owner" || s.createdBy === viewer.userId) ? s : null;
}

export async function updateSession(
  viewer: Viewer,
  groupId: unknown,
  sessionId: unknown,
  input: Record<string, unknown>,
): Promise<Result> {
  const s = await editableSession(viewer, groupId, sessionId);
  if (!s) return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  const values = parseSession(input);
  if ("ok" in values) return values;
  await getDb().update(groupSession).set(values).where(eq(groupSession.id, s.id));
  await syncGroupCopies(groupId as string);
  return { ok: true };
}

export async function deleteSession(
  viewer: Viewer,
  groupId: unknown,
  sessionId: unknown,
): Promise<Result> {
  const s = await editableSession(viewer, groupId, sessionId);
  if (!s) return notFound();
  const gate = await writeGate(viewer.userId);
  if (gate) return gate;
  await getDb().delete(groupSession).where(eq(groupSession.id, s.id));
  await syncGroupCopies(groupId as string);
  return { ok: true };
}
