import { handle } from "@/lib/community/http";
import { createProfile } from "@/lib/community/profile";

export const dynamic = "force-dynamic";

/** Join the community: { displayName, accept: true }. */
export async function POST(request: Request) {
  return handle(request, (viewer, body) =>
    createProfile({ id: viewer.userId, email: viewer.email }, body),
  );
}
