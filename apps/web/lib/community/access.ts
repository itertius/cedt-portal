import "server-only";
import { schema } from "@cedt-hub/db";
import { and, count, eq, gte } from "@cedt-hub/db/orm";
import { verifiedEmailAllowed } from "../allowlist";
import { getDb } from "../db";

const { profile } = schema;

/** Who is asking. Only ever built from the session, never from request data. */
export interface Viewer {
  userId: string;
  moderator: boolean;
}

/** MODERATOR_EMAILS, verified emails only. Empty means no moderators. */
export const isModerator = (user: { email?: string | null; emailVerified?: boolean | null }) =>
  verifiedEmailAllowed(user, process.env.MODERATOR_EMAILS);

export type Fail = { ok: false; status: 400 | 401 | 403 | 404 | 409 | 429; error: string };
export type Result<T extends object = object> = ({ ok: true } & T) | Fail;

export const fail = (status: Fail["status"], error: string): Fail => ({ ok: false, status, error });
export const notFound = () => fail(404, "Not found.");

export const BANNED_MESSAGE = "Your account can't post right now. You can still read.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids come from URLs and request bodies; Postgres rejects a malformed uuid with an error. */
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export async function getProfile(userId: string) {
  const [p] = await getDb()
    .select({ displayName: profile.displayName, bannedAt: profile.bannedAt })
    .from(profile)
    .where(eq(profile.userId, userId));
  return p ?? null;
}

/** Every write needs a profile (name + accepted rules) and no ban. */
export async function writeGate(userId: string): Promise<Fail | null> {
  const p = await getProfile(userId);
  if (!p) return fail(403, "Join the community first.");
  if (p.bannedAt) return fail(403, BANNED_MESSAGE);
  return null;
}

export const LIMITS = {
  postsPerHour: 10,
  commentsPerHour: 60,
  reportsPerDay: 20,
  title: 200,
  postBody: 10_000,
  commentBody: 4_000,
  reportDetails: 500,
} as const;

// shortcut: count-then-insert, so parallel requests can pass the limit by a few rows. Fine for
// spam control; move to an atomic counter if it is ever abused.
export async function overLimit(
  table: typeof schema.post | typeof schema.comment | typeof schema.report,
  userId: string,
  windowMs: number,
  max: number,
) {
  const who = "reporterId" in table ? table.reporterId : table.authorId;
  const [row] = await getDb()
    .select({ n: count() })
    .from(table)
    .where(and(eq(who, userId), gte(table.createdAt, new Date(Date.now() - windowMs))));
  return (row?.n ?? 0) >= max;
}

/** Trimmed text between 1 and `max` characters, or an error message. */
export function text(raw: unknown, max: number, what: string): string | Fail {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return fail(400, `${what} can't be empty.`);
  if (s.length > max)
    return fail(400, `${what} can be at most ${max.toLocaleString("en")} characters.`);
  return s;
}
