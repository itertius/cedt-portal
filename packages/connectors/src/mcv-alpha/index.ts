/**
 * MyCourseVille Alpha (alpha.mycourseville.com), the newer MCV front end with exact due dates
 * and submission state. Endpoints come from Alpha's public web bundle (v0.16.9), see
 * docs/discovery/mcv-alpha-findings.md. Alpha is unofficial for us: callers must fall back
 * to the panel scrape when anything here fails.
 *
 * Token: Alpha's own OAuth client on mycourseville.com. A logged-in MCV cookie jar (from
 * mcvLogin) gets a code from /api/oauth/authorize without any password post, then
 * /v2/auth/login trades it for an access + refresh token.
 *
 * Override hosts with MCV_ALPHA_BASE_URL (API) and MCV_WEB_BASE_URL (authorize), e.g. the mock.
 */
import type { CookieJar } from "tough-cookie";
import { McvSessionExpiredError, mcvWebBase, sessionFetch } from "../mcv-session";
import type { NormalizedCourse, NormalizedTask } from "../types";

export const ALPHA_CLIENT_ID = "raZMrnZyw8hQAoFwjkzMV6hvoqd8bvcDD5HdfeJx";
export const ALPHA_REDIRECT_URI = "https://alpha.mycourseville.com/";
export const ALPHA_SITE = "https://alpha.mycourseville.com";
/** The four tabs of Alpha's "all assignments" page; together they cover every assignment. */
export const ALPHA_FILTERS = ["TO_DO_THIS_WEEK", "TO_DO_LATER", "OVERDUE", "SUBMITTED"] as const;

export function mcvAlphaBase() {
  return (process.env.MCV_ALPHA_BASE_URL ?? "https://api-v2.alpha.mycourseville.com").replace(
    /\/$/,
    "",
  );
}

export class AlphaAuthError extends Error {
  constructor(readonly status: number) {
    super(`MyCourseVille Alpha rejected the token (${status}).`);
    this.name = "AlphaAuthError";
  }
}

export interface AlphaTokens {
  accessToken: string;
  refreshToken: string | null;
}

type Scalar = string | number | null | undefined;
const str = (v: Scalar): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
};
const int = (v: Scalar): number | null => {
  const n = Number(str(v) ?? Number.NaN);
  return Number.isInteger(n) ? n : null;
};

async function postAuth(path: string, body: unknown, fetchImpl: typeof fetch) {
  const res = await fetchImpl(`${mcvAlphaBase()}/v2/auth${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401 || res.status === 403) throw new AlphaAuthError(res.status);
  if (res.status !== 200) throw new Error(`MyCourseVille Alpha auth ${res.status}`);
  const json = (await res.json()) as {
    data?: { access_token?: string; refresh_token?: string };
  };
  const accessToken = json.data?.access_token;
  if (!accessToken) throw new Error("MyCourseVille Alpha returned no access token.");
  return { accessToken, refreshToken: json.data?.refresh_token ?? null };
}

/**
 * Get Alpha tokens with an MCV session. Never posts a password: a logged-out jar gets the login
 * form instead of a redirect, which throws McvSessionExpiredError.
 */
export async function alphaLogin(
  jar: CookieJar,
  fetchImpl: typeof fetch = fetch,
): Promise<AlphaTokens> {
  const { fetch: f } = sessionFetch(jar, fetchImpl);
  const authorize = `${mcvWebBase()}/api/oauth/authorize?response_type=code&client_id=${ALPHA_CLIENT_ID}&redirect_uri=${encodeURIComponent(ALPHA_REDIRECT_URI)}`;
  const res = await f(authorize, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
  const location = res.headers.get("location");
  const code = location ? new URL(location, authorize).searchParams.get("code") : null;
  if (!code) throw new McvSessionExpiredError();
  return postAuth("/login", { code }, fetchImpl);
}

export function alphaRefresh(refreshToken: string, fetchImpl: typeof fetch = fetch) {
  return postAuth("/refresh", { refresh_token: refreshToken }, fetchImpl);
}

async function alphaGet<T>(path: string, token: string, fetchImpl: typeof fetch): Promise<T> {
  const res = await fetchImpl(`${mcvAlphaBase()}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401 || res.status === 403) throw new AlphaAuthError(res.status);
  if (!res.ok) throw new Error(`MyCourseVille Alpha ${res.status} for ${path.split("?")[0]}`);
  const body = (await res.json()) as { data?: unknown };
  // Never save a half-read snapshot: a missing list is an error, not "no items".
  if (!Array.isArray(body.data)) throw new Error(`MyCourseVille Alpha: no list from ${path}`);
  return body.data as T;
}

export interface AlphaSemester {
  semester?: Scalar;
  year?: Scalar;
  isDefault?: boolean;
}
export interface AlphaCourse {
  courseId?: Scalar;
  courseNo?: Scalar;
  title?: Scalar;
  semester?: Scalar;
  year?: Scalar;
}
export interface AlphaAssignment {
  courseId?: Scalar;
  courseTitle?: Scalar;
  assignmentId?: Scalar;
  title?: Scalar;
  type?: Scalar;
  isSubmitted?: boolean;
  submittedAt?: Scalar;
  outDate?: Scalar;
  dueDate?: Scalar;
}

export interface AlphaSnapshot {
  courses: NormalizedCourse[];
  tasks: NormalizedTask[];
  /** Every course: the assignment list is complete for each. */
  fetchedCourses: string[];
  failedCourses: { sourceId: string; error: string }[];
  /** sourceIds of tasks Alpha says were handed in, with when (if known). */
  submitted: { sourceId: string; at: Date | null }[];
}

const date = (v: Scalar) => {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  // Alpha uses the Unix epoch for "no date".
  return Number.isNaN(d.getTime()) || d.getTime() <= 0 ? null : d;
};

export const alphaLinks = {
  course: (id: string) => `${ALPHA_SITE}/course/${encodeURIComponent(id)}`,
  assignment: (courseId: string, id: string) =>
    `${ALPHA_SITE}/course/${encodeURIComponent(courseId)}/assignments/${encodeURIComponent(id)}`,
};

export function normalizeAlpha(
  courseList: AlphaCourse[],
  assignments: AlphaAssignment[],
): AlphaSnapshot {
  const courses = new Map<string, NormalizedCourse>();
  for (const c of courseList) {
    const id = str(c.courseId);
    if (!id || courses.has(id)) continue;
    courses.set(id, {
      source: "mcv",
      sourceId: id,
      code: str(c.courseNo),
      title: str(c.title) ?? str(c.courseNo) ?? `Course ${id}`,
      year: int(c.year),
      semester: int(c.semester),
      role: "student",
      url: alphaLinks.course(id),
    });
  }
  const tasks = new Map<string, NormalizedTask>();
  const submitted: AlphaSnapshot["submitted"] = [];
  for (const a of assignments) {
    const id = str(a.assignmentId);
    const courseId = str(a.courseId);
    if (!id || !courseId || tasks.has(id)) continue;
    if (!courses.has(courseId)) {
      // Assignment of a course outside the default term list: keep it with what we know.
      courses.set(courseId, {
        source: "mcv",
        sourceId: courseId,
        code: null,
        title: str(a.courseTitle) ?? `Course ${courseId}`,
        year: null,
        semester: null,
        role: "student",
        url: alphaLinks.course(courseId),
      });
    }
    tasks.set(id, {
      source: "mcv",
      sourceId: id,
      courseSourceId: courseId,
      title: str(a.title) ?? `Assignment ${id}`,
      dueAt: date(a.dueDate),
      url: alphaLinks.assignment(courseId, id),
    });
    if (a.isSubmitted === true) submitted.push({ sourceId: id, at: date(a.submittedAt) });
  }
  return {
    courses: [...courses.values()],
    tasks: [...tasks.values()],
    fetchedCourses: [...courses.keys()],
    failedCourses: [],
    submitted,
  };
}

/** Courses of the default term plus every assignment. Throws on any failure (all or nothing). */
export async function fetchAlphaSnapshot(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AlphaSnapshot> {
  const semesters = await alphaGet<AlphaSemester[]>("/v2/me/semesters", accessToken, fetchImpl);
  const term = semesters.find((s) => s.isDefault) ?? semesters[0];
  const courses = term
    ? await alphaGet<AlphaCourse[]>(
        `/v2/student/courses?${new URLSearchParams({ semester: String(term.semester ?? ""), year: String(term.year ?? "") })}`,
        accessToken,
        fetchImpl,
      )
    : [];
  const lists = await Promise.all(
    ALPHA_FILTERS.map((filter) =>
      alphaGet<AlphaAssignment[]>(
        `/v2/student/assignments?filter=${filter}`,
        accessToken,
        fetchImpl,
      ),
    ),
  );
  return normalizeAlpha(courses, lists.flat());
}
