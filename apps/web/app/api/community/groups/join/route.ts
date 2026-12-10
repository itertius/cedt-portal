import { joinGroup } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

/** Redeem an invite link: { token }. */
export async function POST(request: Request) {
  return handle(request, (viewer, body) => joinGroup(viewer, body));
}
