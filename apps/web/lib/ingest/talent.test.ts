import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { talentScoreRequests, talentSemesters, talentSession } from "./fixtures/talent";
import { talentData } from "./talent";

const COLLECTOR = readFileSync(
  new URL("../../../extension/collectors/talent.js", import.meta.url),
  "utf8",
);

/** Run the real collector against a fake Talent site; returns what it hands the worker. */
async function collect(routes: Record<string, { status?: number; body?: unknown }>) {
  const sent: unknown[] = [];
  const calls: { path: string; auth?: string }[] = [];
  const fetch = async (path: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ path, auth: init?.headers?.Authorization });
    const route = Object.entries(routes).find(([p]) => path.startsWith(p))?.[1];
    return Response.json(route?.body ?? {}, { status: route?.status ?? (route ? 200 : 404) });
  };
  const chrome = { runtime: { sendMessage: (m: unknown) => sent.push(m) } };
  runInNewContext(COLLECTOR, { chrome, fetch, Response });
  await new Promise((r) => setTimeout(r, 20));
  return { sent, calls };
}

const site = {
  "/api/auth/session": { body: talentSession },
  "/api/v2/semesters": { body: talentSemesters },
  "/api/v2/score-requests": { body: talentScoreRequests },
};

describe("Talent collector", () => {
  it("sends only allowlisted fields, never the session or private request fields", async () => {
    const { sent, calls } = await collect(site);
    expect(sent).toHaveLength(1);
    const msg = sent[0] as { type: string; connector: string; body: { data: unknown } };
    expect(msg).toMatchObject({ type: "ingest", connector: "talent", body: { loggedIn: true } });
    const text = JSON.stringify(msg);
    for (const banned of [
      "fixture-bearer-not-real",
      "accessToken",
      "Authorization",
      "6900000000",
      "Test Student",
      "avatar",
      "evidenceFiles",
      "description",
      "location",
      "organization",
      "PRIVATE",
      "Example Society",
    ])
      expect(text).not.toContain(banned);
    // The latest term, with the bearer used only toward Talent itself.
    expect(calls.find((c) => c.path.startsWith("/api/v2/score-requests"))).toMatchObject({
      path: "/api/v2/score-requests?semester=12&pageNum=1&pageLimit=100",
      auth: "Bearer fixture-bearer-not-real",
    });
    // The hub's schema accepts exactly what the collector sends.
    const data = talentData.parse(msg.body.data);
    expect(data.semester).toEqual({ id: 12, year: 2569, sequence: 2 });
    expect(data.requests).toHaveLength(6);
    expect(data.requests[1]).toEqual({
      id: 102,
      semesterId: 12,
      topic: "Draft event",
      category: "Volunteering",
      score: 2,
      step: 1,
      updatedAt: "2026-11-03T00:00:00.000Z",
    });
  });

  it("reports logged out when there is no session, and sends nothing when Talent fails", async () => {
    expect((await collect({ "/api/auth/session": { body: {} } })).sent).toEqual([
      { type: "ingest", connector: "talent", body: { loggedIn: false } },
    ]);
    const expired = await collect({ ...site, "/api/v2/semesters": { status: 401 } });
    expect(expired.sent).toEqual([
      { type: "ingest", connector: "talent", body: { loggedIn: false } },
    ]);
    expect((await collect({ ...site, "/api/v2/score-requests": { status: 500 } })).sent).toEqual(
      [],
    );
  });

  it("drops hostile rows instead of failing the whole snapshot", async () => {
    const { sent } = await collect({
      ...site,
      "/api/v2/score-requests": {
        body: {
          data: [
            { id: 1, topic: "ok", step: 4, score: "3.5" },
            { id: "x", topic: "bad id", step: 1 },
            { id: 2, topic: "", step: 1 },
            { id: 3, topic: "bad step", step: 9 },
            { id: 4, topic: "huge score", step: 4, score: 1e9 },
            null,
            "text",
          ],
        },
      },
    });
    const body = (sent[0] as { body: { data: unknown } }).body;
    const data = talentData.parse(body.data);
    expect(data.requests.map((r) => [r.id, r.score, r.semesterId])).toEqual([[1, 3.5, 12]]);
  });
});

describe("Talent ingest schema", () => {
  const ok = {
    semester: { id: 1, year: 2569, sequence: 2 },
    requests: [
      {
        id: 1,
        semesterId: 1,
        topic: "t",
        category: null,
        score: 1,
        step: 1,
        updatedAt: null,
      },
    ],
  };
  it("accepts the collector shape and rejects anything extra", () => {
    expect(talentData.safeParse(ok).success).toBe(true);
    const extra = (o: object) => ({ ...ok, requests: [{ ...ok.requests[0], ...o }] });
    expect(talentData.safeParse(extra({ description: "x" })).success).toBe(false);
    expect(talentData.safeParse(extra({ evidenceFiles: [] })).success).toBe(false);
    expect(talentData.safeParse(extra({ step: 5 })).success).toBe(false);
    expect(talentData.safeParse(extra({ updatedAt: "soon" })).success).toBe(false);
    expect(talentData.safeParse({ ...ok, accessToken: "x" }).success).toBe(false);
    expect(talentData.safeParse({ ...ok, semester: { ...ok.semester, user: 1 } }).success).toBe(
      false,
    );
  });
});
