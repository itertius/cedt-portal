import { schema } from "@cedt-hub/db";
import { and, eq, like } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lastSeen, markSeen } from "../dashboard";
import { getDb } from "../db";
import { countTalentRequests, saveTalentRequests, type TalentData, talentOverview } from "./talent";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("Talent score requests (database)", () => {
  const userA = `talent-a-${Date.now()}`;
  const userB = `talent-b-${Date.now()}`;
  const db = () => getDb();
  const semester = { id: 12, year: 2569, sequence: 2 };
  const r = (id: number, step: number, score: number | null, semesterId = 12) => ({
    id,
    semesterId,
    topic: `Event ${id}`,
    category: "Volunteering",
    score,
    step,
    updatedAt: "2026-11-03T00:00:00.000Z",
  });
  const snapshot = (requests: TalentData["requests"]): TalentData => ({ semester, requests });
  const tasksOf = (userId: string) =>
    db()
      .select({ title: schema.task.title, url: schema.task.url, done: schema.task.completedAt })
      .from(schema.task)
      .where(and(eq(schema.task.userId, userId), eq(schema.task.source, "talent")));

  beforeAll(async () => {
    await db()
      .insert(schema.user)
      .values([
        { id: userA, name: "A", email: `${userA}@mcv.invalid` },
        { id: userB, name: "B", email: `${userB}@mcv.invalid` },
      ]);
  });
  afterAll(async () => {
    for (const id of [userA, userB]) await db().delete(schema.user).where(eq(schema.user.id, id));
    await db().delete(schema.appState).where(like(schema.appState.key, "%:talent-%"));
  });

  it("is empty until the extension sends a term", async () => {
    expect(await talentOverview(userA, new Date(0))).toBeNull();
    expect(await countTalentRequests(userA)).toBe(0);
  });

  it("turns only drafts into tasks and sums only done requests; cancelled counts nowhere", async () => {
    const t0 = new Date("2026-12-01T00:00:00Z");
    const items = await saveTalentRequests(
      userA,
      snapshot([
        r(101, 0, 50),
        r(102, 1, 2),
        r(103, 2, 3),
        r(104, 3, 4),
        r(105, 4, 8),
        r(106, 4, 4),
      ]),
      t0,
    );
    expect(items).toBe(5);
    expect(await countTalentRequests(userA)).toBe(5);
    expect(await tasksOf(userA)).toEqual([
      {
        title: "Submit score request: Event 102",
        url: "https://talent.cedt.community/score-requests",
        done: null,
      },
    ]);
    const o = await talentOverview(userA, new Date(0));
    expect(o).toMatchObject({ semester, points: 12, review: 2, draft: 1 });
    // The first snapshot is not a status change.
    expect(o?.updates).toEqual([]);
    // Another user sees nothing of A's.
    expect(await talentOverview(userB, new Date(0))).toBeNull();
    expect(await tasksOf(userB)).toEqual([]);
  });

  it("a step change raises an alert until seen; a submitted draft drops its task", async () => {
    const t1 = new Date("2026-12-02T00:00:00Z");
    // 102 submitted (1 -> 2), 104 done (3 -> 4); the rest unchanged; a repeated id is harmless.
    await saveTalentRequests(
      userA,
      snapshot([
        r(101, 0, 50),
        r(102, 2, 2),
        r(102, 2, 2),
        r(103, 2, 3),
        r(104, 4, 4),
        r(105, 4, 8),
        r(106, 4, 4),
      ]),
      t1,
    );
    expect(await tasksOf(userA)).toEqual([]);
    const o = await talentOverview(userA, await lastSeen(userA, "talent"));
    expect(o).toMatchObject({ points: 16, review: 2, draft: 0 });
    expect(o?.updates.map((u) => [u.id, u.step])).toEqual([
      [102, 2],
      [104, 4],
    ]);
    expect(o?.updates[0]?.statusChangedAt).toEqual(t1);

    await markSeen(userA, "talent", new Date("2026-12-02T01:00:00Z"));
    expect((await talentOverview(userA, await lastSeen(userA, "talent")))?.updates).toEqual([]);
    // An unchanged snapshot later does not bring the alert back.
    await saveTalentRequests(
      userA,
      snapshot([
        r(101, 0, 50),
        r(102, 2, 2),
        r(103, 2, 3),
        r(104, 4, 4),
        r(105, 4, 8),
        r(106, 4, 4),
      ]),
      new Date("2026-12-03T00:00:00Z"),
    );
    expect((await talentOverview(userA, await lastSeen(userA, "talent")))?.updates).toEqual([]);
  });

  it("a request missing from the snapshot is removed, and other terms are not counted", async () => {
    await saveTalentRequests(userA, snapshot([r(105, 4, 8), r(201, 4, 99, 11)]));
    const o = await talentOverview(userA, new Date(0));
    expect(o).toMatchObject({ points: 8, review: 0, draft: 0 });
    expect(await countTalentRequests(userA)).toBe(2);
    await saveTalentRequests(userA, snapshot([]));
    expect(await countTalentRequests(userA)).toBe(0);
    expect(await talentOverview(userA, new Date(0))).toMatchObject({ points: 0 });
  });

  it("a draft task the user ticked stays ticked on the next snapshot", async () => {
    await saveTalentRequests(userB, snapshot([r(301, 1, 1)]));
    await db()
      .update(schema.task)
      .set({ completedAt: new Date("2026-12-05T00:00:00Z") })
      .where(eq(schema.task.userId, userB));
    await saveTalentRequests(userB, snapshot([r(301, 1, 1)]));
    expect((await tasksOf(userB))[0]?.done).toEqual(new Date("2026-12-05T00:00:00Z"));
  });
});
