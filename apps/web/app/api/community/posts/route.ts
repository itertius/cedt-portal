import { createPost } from "@/lib/community/content";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

/** New post: { board: slug, title, body }. */
export async function POST(request: Request) {
  return handle(request, (viewer, body) => createPost(viewer, body));
}
