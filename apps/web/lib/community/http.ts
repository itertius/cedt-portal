import "server-only";
import { getSession } from "../auth";
import { fail, isModerator, type Result, type Viewer } from "./access";

/** The signed-in viewer, from the session only. */
export async function currentViewer(): Promise<(Viewer & { email: string }) | null> {
  const session = await getSession();
  if (!session) return null;
  return {
    userId: session.user.id,
    email: session.user.email,
    moderator: isModerator(session.user),
  };
}

/**
 * JSON API wrapper for /api/community/*: same-origin JSON only, a session, and a reply of
 * `{ ok, error? }` plus ids, never rows or database errors.
 */
export async function handle<T extends object>(
  request: Request,
  run: (viewer: Viewer & { email: string }, body: Record<string, unknown>) => Promise<Result<T>>,
) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reply(fail(403, "Forbidden."));
  let body: Record<string, unknown> = {};
  if (request.method !== "GET" && request.method !== "DELETE") {
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return reply(fail(400, "Send JSON."));
    }
    try {
      const parsed = await request.json();
      if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {
      return reply(fail(400, "Send JSON."));
    }
  }
  const viewer = await currentViewer();
  if (!viewer) return reply(fail(401, "Log in first."));
  return reply(await run(viewer, body));
}

function reply<T extends object>(r: Result<T>) {
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: r.status });
  return Response.json(r);
}
