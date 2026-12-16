import "server-only";
import { schema } from "@cedt-hub/db";
import { and, asc, desc, eq, gte, isNull, or, sql } from "@cedt-hub/db/orm";
import { getDb } from "./db";
import { talentOverview } from "./ingest/talent";
import { graderSummary } from "./sync/grader";
import { bookmarkedInternships, internshipCount } from "./sync/intern";
import { newNisitezForms, nisitezLinks } from "./sync/nisitez";
import { recruitingClubs, upcomingTalentActivities } from "./sync/talent";

const { appState, course, syncState, task } = schema;

export interface DashboardTask {
  id: string;
  title: string;
  dueAt: Date | null;
  url: string | null;
  source: string;
  courseCode: string | null;
  courseTitle: string | null;
  completedAt: Date | null;
}

const DAY = 24 * 60 * 60 * 1000;

/** Open tasks as the dashboard lists them: overdue up to 30 days back, ahead, and undated. */
const openTasks = (userId: string, now: Date) =>
  and(
    eq(task.userId, userId),
    isNull(task.completedAt),
    or(isNull(task.dueAt), gte(task.dueAt, new Date(now.getTime() - 30 * DAY))),
  );

/** The extension badge: how many tasks the dashboard shows as open. */
export async function pendingTaskCount(userId: string, now = new Date()) {
  const [r] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(task)
    .where(openTasks(userId, now));
  return r?.n ?? 0;
}

const seenKey = (userId: string, source: string) => `seen:${source}:${userId}`;

/** When the user last marked a source's "what's new" alert as seen (epoch if never). */
export async function lastSeen(userId: string, source: string) {
  const [r] = await getDb()
    .select({ at: appState.updatedAt })
    .from(appState)
    .where(eq(appState.key, seenKey(userId, source)));
  return r?.at ?? new Date(0);
}

export async function markSeen(userId: string, source: string, now = new Date()) {
  await getDb()
    .insert(appState)
    .values({ key: seenKey(userId, source), value: now.toISOString(), updatedAt: now })
    .onConflictDoUpdate({
      target: appState.key,
      set: { value: now.toISOString(), updatedAt: now },
    });
}

export async function getDashboard(userId: string, now = new Date()) {
  const db = getDb();

  const taskFields = {
    id: task.id,
    title: task.title,
    dueAt: task.dueAt,
    url: task.url,
    source: task.source,
    courseCode: course.code,
    courseTitle: course.title,
    completedAt: task.completedAt,
  };

  const [
    open,
    done,
    courses,
    [sync],
    activities,
    grader,
    bookmarks,
    internships,
    newForms,
    links,
    talent,
    clubs,
  ] = await Promise.all([
    // Open tasks: overdue up to 30 days back, everything ahead, and undated ones.
    db
      .select(taskFields)
      .from(task)
      .leftJoin(course, eq(task.courseId, course.id))
      .where(openTasks(userId, now))
      .orderBy(asc(task.dueAt)),
    db
      .select(taskFields)
      .from(task)
      .leftJoin(course, eq(task.courseId, course.id))
      .where(and(eq(task.userId, userId), gte(task.completedAt, new Date(now.getTime() - 7 * DAY))))
      .orderBy(desc(task.completedAt))
      .limit(10),
    db
      .select({
        id: course.id,
        code: course.code,
        title: course.title,
        year: course.year,
        semester: course.semester,
        url: course.url,
      })
      .from(course)
      .where(eq(course.userId, userId))
      .orderBy(desc(course.year), desc(course.semester), asc(course.code)),
    db
      .select()
      .from(syncState)
      .where(and(eq(syncState.userId, userId), eq(syncState.source, "mcv"))),
    upcomingTalentActivities(5, now),
    graderSummary(userId),
    bookmarkedInternships(userId, 5),
    internshipCount(userId),
    lastSeen(userId, "nisitez").then((since) => newNisitezForms(userId, since)),
    nisitezLinks(userId),
    lastSeen(userId, "talent").then((seen) => talentOverview(userId, seen)),
    recruitingClubs(),
  ]);

  const latest = courses[0];
  const currentCourses = latest
    ? courses.filter((c) => c.year === latest.year && c.semester === latest.semester)
    : [];

  const overdue = open.filter((t) => t.dueAt && t.dueAt < now);
  const upcoming = open.filter((t) => t.dueAt && t.dueAt >= now);
  const undated = open.filter((t) => !t.dueAt);

  return {
    overdue,
    upcoming,
    undated,
    done,
    courses: currentCourses,
    term: latest?.year ? { year: latest.year, semester: latest.semester } : null,
    sync: sync ?? null,
    activities,
    grader,
    bookmarks,
    internships,
    nisitez: { newForms, links },
    talent,
    clubs,
  };
}

export async function setTaskCompleted(userId: string, taskId: string, completed: boolean) {
  await getDb()
    .update(task)
    .set({ completedAt: completed ? new Date() : null })
    .where(and(eq(task.id, taskId), eq(task.userId, userId)));
}
