import { briefingUserIds, generateBriefings } from "@/lib/ai/briefing";
import { aiEnabled } from "@/lib/ai/client";
import { authConfigured } from "@/lib/auth";
import { credentialUserIds } from "@/lib/connectors/credentials";
import { gcalUserIds, syncGcal } from "@/lib/sync/gcal";
import { syncGrader } from "@/lib/sync/grader";
import { syncIntern } from "@/lib/sync/intern";
import { mcvUserIds, syncMcv } from "@/lib/sync/mcv";
import { syncTalent } from "@/lib/sync/talent";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily background sync (MCV + Google Calendar) for every connected user. Always a full sync.
 * Then, if AI is set up, a morning briefing for each user who used the assistant recently.
 * Vercel Cron calls this with `Authorization: Bearer $CRON_SECRET`. On the club server, call it
 * the same way from a system cron.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!authConfigured) return Response.json({ error: "not configured" }, { status: 503 });

  type Counts = { users: number; ok: number; skipped: number; error: number };
  const empty = (): Counts => ({ users: 0, ok: 0, skipped: 0, error: 0 });
  const summary = {
    mcv: empty(),
    gcal: empty(),
    grader: empty(),
    intern: empty(),
    talent: (await syncTalent({ force: true })).status,
  };
  const mcvUsers = new Set([...(await mcvUserIds()), ...(await credentialUserIds("mcv"))]);
  for (const userId of mcvUsers) {
    summary.mcv.users++;
    summary.mcv[(await syncMcv(userId, { force: true })).status]++;
  }
  for (const userId of await gcalUserIds()) {
    summary.gcal.users++;
    summary.gcal[(await syncGcal(userId, { force: true })).status]++;
  }
  for (const userId of await credentialUserIds("grader")) {
    summary.grader.users++;
    summary.grader[(await syncGrader(userId, { force: true })).status]++;
  }
  for (const userId of await credentialUserIds("intern")) {
    summary.intern.users++;
    summary.intern[(await syncIntern(userId, { force: true })).status]++;
  }
  const ai = aiEnabled ? await generateBriefings(await briefingUserIds()) : "disabled";
  return Response.json({ ...summary, ai });
}
