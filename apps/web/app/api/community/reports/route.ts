import { handle } from "@/lib/community/http";
import { reportItem } from "@/lib/community/moderation";

export const dynamic = "force-dynamic";

/** Report a post or comment: { targetType, targetId, reason, details? }. */
export async function POST(request: Request) {
  return handle(request, async (viewer, body) => {
    const r = await reportItem(viewer, body);
    // Whether it got hidden is the moderators' business, not the reporter's.
    return r.ok ? { ok: true } : r;
  });
}
