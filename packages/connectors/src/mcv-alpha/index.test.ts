import { CookieJar } from "tough-cookie";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McvSessionExpiredError } from "../mcv-session";
import {
  ALPHA_CLIENT_ID,
  AlphaAuthError,
  alphaLogin,
  alphaRefresh,
  fetchAlphaSnapshot,
  normalizeAlpha,
} from "./index";

afterEach(() => {
  delete process.env.MCV_ALPHA_BASE_URL;
  delete process.env.MCV_WEB_BASE_URL;
});

type Route = (req: Request) => Response | Promise<Response>;
function fake(routes: Record<string, Route>) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const route = routes[`${req.method} ${url.pathname}`];
    return route ? route(req) : new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

const assignment = (id: string, extra: Record<string, unknown> = {}) => ({
  courseId: "C101",
  courseTitle: "Introduction to Computing",
  assignmentId: id,
  title: `Problem Set ${id}`,
  type: "INDIVIDUAL",
  isSubmitted: false,
  submittedAt: "1970-01-01T00:00:00Z",
  outDate: "2026-01-12T09:00:00+07:00",
  dueDate: "2026-01-19T23:59:00+07:00",
  ...extra,
});

describe("normalizeAlpha", () => {
  it("maps courses and assignments, keeps leading zeros, marks submissions", () => {
    const snap = normalizeAlpha(
      [
        {
          courseId: "C101",
          courseNo: "0000001",
          title: "Introduction to Computing",
          semester: 2,
          year: "2025",
        },
      ],
      [
        assignment("A01"),
        assignment("A02", { isSubmitted: true, submittedAt: "2026-01-18T10:00:00Z", dueDate: "" }),
        assignment("A01"), // listed under two filters: kept once
        { title: "no id" },
      ],
    );
    expect(snap.courses).toEqual([
      {
        source: "mcv",
        sourceId: "C101",
        code: "0000001",
        title: "Introduction to Computing",
        year: 2025,
        semester: 2,
        role: "student",
        url: "https://alpha.mycourseville.com/course/C101",
      },
    ]);
    expect(snap.tasks.map((t) => [t.sourceId, t.dueAt?.toISOString() ?? null])).toEqual([
      ["A01", "2026-01-19T16:59:00.000Z"],
      ["A02", null],
    ]);
    expect(snap.tasks[0]?.url).toBe("https://alpha.mycourseville.com/course/C101/assignments/A01");
    expect(snap.submitted).toEqual([{ sourceId: "A02", at: new Date("2026-01-18T10:00:00Z") }]);
    expect(snap.fetchedCourses).toEqual(["C101"]);
  });

  it("adds a course it only knows from an assignment", () => {
    const snap = normalizeAlpha([], [assignment("A01", { courseId: "C9", courseTitle: "Other" })]);
    expect(snap.courses).toMatchObject([{ sourceId: "C9", title: "Other", code: null }]);
  });
});

describe("fetchAlphaSnapshot", () => {
  const ok = (data: unknown) => () => Response.json({ data });
  it("reads the default term's courses and all four assignment tabs", async () => {
    const seen: string[] = [];
    const fetchImpl = fake({
      "GET /v2/me/semesters": ok([
        { semester: 1, year: "2025", isDefault: false },
        { semester: 2, year: "2025", isDefault: true },
      ]),
      "GET /v2/student/courses": (req) => {
        seen.push(new URL(req.url).search);
        return Response.json({ data: [{ courseId: "C101", courseNo: "2110101", title: "T" }] });
      },
      "GET /v2/student/assignments": (req) => {
        const f = new URL(req.url).searchParams.get("filter");
        seen.push(f ?? "");
        expect(req.headers.get("authorization")).toBe("Bearer tok");
        return Response.json({
          data: f === "SUBMITTED" ? [assignment("A2", { isSubmitted: true })] : [],
        });
      },
    });
    const snap = await fetchAlphaSnapshot("tok", fetchImpl);
    expect(seen.sort()).toEqual([
      "?semester=2&year=2025",
      "OVERDUE",
      "SUBMITTED",
      "TO_DO_LATER",
      "TO_DO_THIS_WEEK",
    ]);
    expect(snap.tasks.map((t) => t.sourceId)).toEqual(["A2"]);
    expect(snap.submitted.map((s) => s.sourceId)).toEqual(["A2"]);
  });

  it("401 is an AlphaAuthError; a missing list is an error, never an empty snapshot", async () => {
    await expect(
      fetchAlphaSnapshot(
        "bad",
        fake({ "GET /v2/me/semesters": () => new Response("", { status: 401 }) }),
      ),
    ).rejects.toBeInstanceOf(AlphaAuthError);
    await expect(
      fetchAlphaSnapshot(
        "tok",
        fake({
          "GET /v2/me/semesters": ok([]),
          "GET /v2/student/assignments": () => Response.json({ data: null }),
        }),
      ),
    ).rejects.toThrow(/no list/);
  });
});

describe("alphaLogin", () => {
  it("trades the authorize code for tokens without following the redirect", async () => {
    process.env.MCV_WEB_BASE_URL = "https://mcv.test";
    process.env.MCV_ALPHA_BASE_URL = "https://alpha-api.test";
    const fetchImpl = fake({
      "GET /api/oauth/authorize": (req) => {
        expect(new URL(req.url).searchParams.get("client_id")).toBe(ALPHA_CLIENT_ID);
        return new Response(null, {
          status: 302,
          headers: { Location: "https://alpha.mycourseville.com/?code=c-123" },
        });
      },
      "POST /v2/auth/login": async (req) => {
        expect(await req.json()).toEqual({ code: "c-123" });
        return Response.json({ data: { access_token: "a", refresh_token: "r" } });
      },
    });
    expect(await alphaLogin(new CookieJar(), fetchImpl)).toEqual({
      accessToken: "a",
      refreshToken: "r",
    });
  });

  it("a logged-out session (login form, no code) is McvSessionExpiredError", async () => {
    const fetchImpl = fake({ "GET /api/oauth/authorize": () => new Response("<form>") });
    await expect(alphaLogin(new CookieJar(), fetchImpl)).rejects.toBeInstanceOf(
      McvSessionExpiredError,
    );
  });

  it("refresh: a rejected refresh token is an AlphaAuthError", async () => {
    await expect(
      alphaRefresh("r", fake({ "POST /v2/auth/refresh": () => new Response("", { status: 401 }) })),
    ).rejects.toBeInstanceOf(AlphaAuthError);
  });
});
