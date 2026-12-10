import { createGroup } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

/** New invite-only group: { name, description?, courseId? }. */
export async function POST(request: Request) {
  return handle(request, (viewer, body) => createGroup(viewer, body));
}
