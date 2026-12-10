import { schema } from "@cedt-hub/db";
import { and, eq } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "../db";
import { saveTaskSnapshot } from "./tasks";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("saveTaskSnapshot (database)", () => {
  const userA = `snap-a-${Date.now()}`;
  const userB = `snap-b-${Date.now()}`;
  const db = () => getDb();
  const rows = (userId: string) =>
    db()
      .select({
        sourceId: schema.task.sourceId,
        title: schema.task.title,
        completedAt: schema.task.completedAt,
      })
      .from(schema.task)
      .where(and(eq(schema.task.userId, userId), eq(schema.task.source, "nisitez")))
      .orderBy(schema.task.sourceId);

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
  });

  it("delete mode: upserts, prunes what is missing, keeps the user's done, isolates users", async () => {
    await saveTaskSnapshot(
      userA,
      "nisitez",
      [
        { sourceId: "1", title: "One" },
        { sourceId: "2", title: "Two" },
      ],
      { onMissing: "delete" },
    );
    await saveTaskSnapshot(userB, "nisitez", [{ sourceId: "1", title: "B one" }], {
      onMissing: "delete",
    });
    const userDone = new Date("2026-01-01T00:00:00Z");
    await db()
      .update(schema.task)
      .set({ completedAt: userDone })
      .where(and(eq(schema.task.userId, userA), eq(schema.task.sourceId, "1")));

    await saveTaskSnapshot(userA, "nisitez", [{ sourceId: "1", title: "One renamed" }], {
      onMissing: "delete",
    });
    expect(await rows(userA)).toEqual([
      { sourceId: "1", title: "One renamed", completedAt: userDone },
    ]);
    expect((await rows(userB)).map((r) => r.title)).toEqual(["B one"]); // other user untouched

    await saveTaskSnapshot(userA, "nisitez", [], { onMissing: "delete" });
    expect(await rows(userA)).toEqual([]);
  });

  it("complete mode: missing and done tasks complete once; a user's completedAt is never overwritten", async () => {
    await saveTaskSnapshot(
      userA,
      "nisitez",
      [
        { sourceId: "1", title: "Open" },
        { sourceId: "2", title: "Answered", done: true },
        { sourceId: "3", title: "User done" },
      ],
      { onMissing: "complete" },
    );
    const userDone = new Date("2026-01-01T00:00:00Z");
    await db()
      .update(schema.task)
      .set({ completedAt: userDone })
      .where(and(eq(schema.task.userId, userA), eq(schema.task.sourceId, "3")));
    let r = await rows(userA);
    expect(r[0]?.completedAt).toBeNull();
    expect(r[1]?.completedAt).not.toBeNull();
    const answeredAt = r[1]?.completedAt;

    // "1" disappears (complete it), "2" still answered (keep its first time), "3" now done there.
    await saveTaskSnapshot(
      userA,
      "nisitez",
      [
        { sourceId: "2", title: "Answered", done: true },
        { sourceId: "3", title: "User done", done: true },
      ],
      { onMissing: "complete" },
    );
    r = await rows(userA);
    expect(r).toHaveLength(3);
    expect(r[0]?.completedAt).not.toBeNull();
    expect(r[1]?.completedAt).toEqual(answeredAt);
    expect(r[2]?.completedAt).toEqual(userDone);
    expect((await rows(userB)).every((x) => x.completedAt === null)).toBe(true);
  });

  it("a snapshot with a repeated sourceId keeps the last one instead of failing", async () => {
    await saveTaskSnapshot(
      userB,
      "nisitez",
      [
        { sourceId: "9", title: "First" },
        { sourceId: "9", title: "Second" },
      ],
      { onMissing: "delete" },
    );
    expect((await rows(userB)).map((r) => r.title)).toEqual(["Second"]);
  });
});
