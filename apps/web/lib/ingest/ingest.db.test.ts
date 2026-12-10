import { schema } from "@cedt-hub/db";
import { and, eq } from "@cedt-hub/db/orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { lastSeen, markSeen, pendingTaskCount } from "../dashboard";
import { getDb } from "../db";
import {
  createExtensionToken,
  listExtensionTokens,
  revokeExtensionToken,
} from "../extension/tokens";
import { saveTaskSnapshot } from "../sync/tasks";
import { defineIngester, handleIngest, INGEST_MAX_BYTES, ingestStatus } from "./index";

const run = process.env.DATABASE_URL ? describe : describe.skip;

run("ingest (database)", () => {
  const userA = `ingest-a-${Date.now()}`;
  const userB = `ingest-b-${Date.now()}`;
  const db = () => getDb();
  let tokenA = "";
  let tokenB = "";
  const saved: { userId: string; titles: string[] }[] = [];

  // A stand-in connector: tasks from a list of titles, stored with the shared snapshot path.
  const tasksOf = (userId: string) =>
    db()
      .select({ title: schema.task.title })
      .from(schema.task)
      .where(and(eq(schema.task.userId, userId), eq(schema.task.source, "nisitez")));
  const ingesters = {
    demo: defineIngester({
      source: "nisitez",
      data: z.strictObject({ titles: z.array(z.string().max(200)).max(50) }),
      save: async (userId, d) => {
        saved.push({ userId, titles: d.titles });
        await saveTaskSnapshot(
          userId,
          "nisitez",
          d.titles.map((t) => ({ sourceId: t, title: t })),
          { onMissing: "delete" },
        );
        return d.titles.length;
      },
      count: async (userId) => (await tasksOf(userId)).length,
    }),
  };
  const post = (connector: string, body: unknown, token = tokenA, headers = {}) =>
    handleIngest(
      new Request("http://hub.test/api/ingest/x", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      connector,
      ingesters,
    );
  const rewind = (userId: string) =>
    db()
      .update(schema.syncState)
      .set({ startedAt: new Date(Date.now() - 61_000) })
      .where(and(eq(schema.syncState.userId, userId), eq(schema.syncState.source, "nisitez")));

  beforeAll(async () => {
    await db()
      .insert(schema.user)
      .values([
        { id: userA, name: "A", email: `${userA}@mcv.invalid` },
        { id: userB, name: "B", email: `${userB}@mcv.invalid` },
      ]);
    tokenA = await createExtensionToken(userA, "Chrome");
    tokenB = await createExtensionToken(userB, "Chrome");
  });
  afterAll(async () => {
    for (const id of [userA, userB]) await db().delete(schema.user).where(eq(schema.user.id, id));
  });

  it("refuses bad tokens and unknown connectors before touching anything", async () => {
    expect((await post("demo", { loggedIn: false }, "cedtx_nope")).status).toBe(401);
    expect((await post("demo", { loggedIn: false }, "")).status).toBe(401);
    expect((await post("nope", { loggedIn: false })).status).toBe(404);
    expect((await post("__proto__", { loggedIn: false })).status).toBe(404);
    expect((await post("toString", { loggedIn: false })).status).toBe(404);
  });

  it("rejects oversized and invalid bodies without using the throttle slot", async () => {
    const big = JSON.stringify({
      loggedIn: true,
      data: { titles: ["x".repeat(INGEST_MAX_BYTES)] },
    });
    expect((await post("demo", big)).status).toBe(413);
    // A lying Content-Length is refused before the body is read.
    expect(
      (await post("demo", { loggedIn: false }, tokenA, { "content-length": "999999" })).status,
    ).toBe(413);
    expect((await post("demo", "{not json")).status).toBe(400);
    expect((await post("demo", { loggedIn: true, data: { titles: [1] } })).status).toBe(400);
    expect((await post("demo", { loggedIn: true, data: { titles: [], extra: 1 } })).status).toBe(
      400,
    );
    expect((await post("demo", { loggedIn: true })).status).toBe(400);
    expect((await post("demo", { loggedIn: false, cookie: "sid=1" })).status).toBe(400);
    expect(saved).toEqual([]);
  });

  it("stores a valid snapshot, then throttles a second one within 60 s", async () => {
    const res = await post("demo", { loggedIn: true, data: { titles: ["Form 1", "Form 2"] } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", items: 2 });
    const again = await post("demo", { loggedIn: true, data: { titles: [] } });
    expect(again.status).toBe(429);
    expect((await tasksOf(userA)).length).toBe(2); // nothing changed
    // Another user is not throttled by A.
    expect((await post("demo", { loggedIn: true, data: { titles: ["B"] } }, tokenB)).status).toBe(
      200,
    );
    expect((await tasksOf(userA)).map((t) => t.title).sort()).toEqual(["Form 1", "Form 2"]);

    const status = await ingestStatus(userA, ingesters);
    expect(status.demo?.items).toBe(2);
    expect(status.demo?.loggedOut).toBe(false);
    expect(status.demo?.lastSyncedAt).toBeInstanceOf(Date);
    expect(await pendingTaskCount(userA)).toBe(2);
  });

  it("a logged-out report keeps every row and shows in the status", async () => {
    await rewind(userA);
    const res = await post("demo", { loggedIn: false });
    expect(await res.json()).toEqual({ status: "logged-out", items: 2 });
    expect((await tasksOf(userA)).length).toBe(2);
    expect((await ingestStatus(userA, ingesters)).demo?.loggedOut).toBe(true);
    await rewind(userA);
    await post("demo", { loggedIn: true, data: { titles: ["Form 1"] } });
    expect((await ingestStatus(userA, ingesters)).demo).toMatchObject({
      items: 1,
      loggedOut: false,
    });
  });

  it("a logged-out report throttles another one, but not the snapshot after logging in", async () => {
    await rewind(userA);
    expect((await post("demo", { loggedIn: false })).status).toBe(200);
    expect((await post("demo", { loggedIn: false })).status).toBe(429);
    const res = await post("demo", { loggedIn: true, data: { titles: ["Form 1"] } });
    expect(res.status).toBe(200);
    expect((await post("demo", { loggedIn: true, data: { titles: [] } })).status).toBe(429);
    expect((await ingestStatus(userA, ingesters)).demo).toMatchObject({
      items: 1,
      loggedOut: false,
    });
  });

  it("a payload repeating a task id is stored once, not a 500", async () => {
    await rewind(userA);
    const res = await post("demo", { loggedIn: true, data: { titles: ["Form 1", "Form 1"] } });
    expect(res.status).toBe(200);
    expect((await tasksOf(userA)).map((t) => t.title)).toEqual(["Form 1"]);
  });

  it("a revoked token gets 401 and writes nothing", async () => {
    await rewind(userA);
    const [t] = await listExtensionTokens(userA);
    expect(await revokeExtensionToken(userA, t?.id as string)).toBe(true);
    const res = await post("demo", { loggedIn: true, data: { titles: [] } });
    expect(res.status).toBe(401);
    expect((await tasksOf(userA)).length).toBe(1);
  });

  it("the built-in connectors accept only a logged-out report until their schema lands", async () => {
    tokenA = await createExtensionToken(userA, "Chrome");
    const r = await handleIngest(
      new Request("http://hub.test/api/ingest/talent", {
        method: "POST",
        headers: { authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ loggedIn: true, data: {} }),
      }),
      "talent",
    );
    expect(r.status).toBe(400);
  });

  it("seen markers are per user and per source", async () => {
    expect((await lastSeen(userA, "nisitez")).getTime()).toBe(0);
    const at = new Date("2026-12-01T00:00:00Z");
    await markSeen(userA, "nisitez", at);
    expect(await lastSeen(userA, "nisitez")).toEqual(at);
    expect((await lastSeen(userB, "nisitez")).getTime()).toBe(0);
    expect((await lastSeen(userA, "talent")).getTime()).toBe(0);
    await db()
      .delete(schema.appState)
      .where(eq(schema.appState.key, `seen:nisitez:${userA}`));
  });
});
