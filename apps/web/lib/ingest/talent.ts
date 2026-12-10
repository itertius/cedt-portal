import "server-only";
import { summarizeTalentRequests, TALENT_REQUESTS_URL } from "@cedt-hub/connectors/talent";
import { schema } from "@cedt-hub/db";
import { and, eq, ne, notInArray, sql } from "@cedt-hub/db/orm";
import { z } from "zod";
import { getDb } from "../db";
import { saveTaskSnapshot } from "../sync/tasks";

const { appState, talentScoreRequest: req } = schema;

const isoDate = z
  .string()
  .max(40)
  .refine((s) => !Number.isNaN(Date.parse(s)));

/**
 * What the Talent collector (apps/extension/collectors/talent.js) may send: the current term and
 * its score requests, allowlisted fields only. Strict, so nothing else (descriptions, evidence
 * files, the session) gets through.
 */
export const talentData = z.strictObject({
  semester: z.strictObject({
    id: z.number().int(),
    year: z.number().int().min(1900).max(3000),
    sequence: z.number().int().min(0).max(9),
  }),
  requests: z
    .array(
      z.strictObject({
        id: z.number().int().positive(),
        semesterId: z.number().int(),
        topic: z.string().trim().min(1).max(300),
        category: z.string().max(200).nullable(),
        score: z.number().min(-1000).max(1000).nullable(),
        step: z.number().int().min(0).max(4),
        updatedAt: isoDate.nullable(),
      }),
    )
    .max(500),
});
export type TalentData = z.infer<typeof talentData>;

const termKey = (userId: string) => `talent.term:${userId}`;

/** Requests that count anywhere: cancelled ones (step 0) are kept only for the status alert. */
const live = (userId: string) => and(eq(req.userId, userId), ne(req.step, 0));

export async function countTalentRequests(userId: string) {
  const [r] = await getDb().select({ n: sql<number>`count(*)::int` }).from(req).where(live(userId));
  return r?.n ?? 0;
}

/**
 * Replace the user's score requests with this snapshot. A step that differs from the stored one
 * sets statusChangedAt (the dashboard alert); drafts become "Submit score request" tasks, and a
 * draft that was submitted drops its task.
 */
export async function saveTalentRequests(userId: string, data: TalentData, now = new Date()) {
  // One row per id (a repeated id would make the upsert fail).
  const rows = [...new Map(data.requests.map((r) => [r.id, r])).values()];
  await getDb().transaction(async (tx) => {
    if (rows.length > 0) {
      await tx
        .insert(req)
        .values(
          rows.map((r) => ({
            userId,
            id: r.id,
            semesterId: r.semesterId,
            topic: r.topic,
            category: r.category,
            score: r.score,
            step: r.step,
            requestUpdatedAt: r.updatedAt ? new Date(r.updatedAt) : null,
            firstSeenAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [req.userId, req.id],
          set: {
            semesterId: sql`excluded.semester_id`,
            topic: sql`excluded.topic`,
            category: sql`excluded.category`,
            score: sql`excluded.score`,
            step: sql`excluded.step`,
            requestUpdatedAt: sql`excluded.request_updated_at`,
            statusChangedAt: sql`case when ${req.step} <> excluded.step then ${now.toISOString()}::timestamptz else ${req.statusChangedAt} end`,
            updatedAt: now,
          },
        });
    }
    await tx.delete(req).where(
      and(
        eq(req.userId, userId),
        rows.length
          ? notInArray(
              req.id,
              rows.map((r) => r.id),
            )
          : undefined,
      ),
    );
    await saveTaskSnapshot(
      userId,
      "talent",
      rows
        .filter((r) => r.step === 1)
        .map((r) => ({
          sourceId: String(r.id),
          title: `Submit score request: ${r.topic}`,
          url: TALENT_REQUESTS_URL,
        })),
      { onMissing: "delete" },
      tx,
    );
    const term = JSON.stringify(data.semester);
    await tx
      .insert(appState)
      .values({ key: termKey(userId), value: term, updatedAt: now })
      .onConflictDoUpdate({ target: appState.key, set: { value: term, updatedAt: now } });
  });
  return rows.filter((r) => r.step !== 0).length;
}

/** The dashboard's Talent score card and status alerts. Null until the extension sent a term. */
export async function talentOverview(userId: string, seenAt: Date) {
  const db = getDb();
  const [[term], rows] = await Promise.all([
    db
      .select({ value: appState.value })
      .from(appState)
      .where(eq(appState.key, termKey(userId))),
    db.select().from(req).where(eq(req.userId, userId)).orderBy(req.topic),
  ]);
  if (!term?.value) return null;
  const semester = talentData.shape.semester.parse(JSON.parse(term.value));
  return {
    semester,
    ...summarizeTalentRequests(rows.filter((r) => r.semesterId === semester.id)),
    updates: rows.filter((r) => r.statusChangedAt && r.statusChangedAt > seenAt),
  };
}
