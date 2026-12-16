import { createComment } from "@/lib/community/content";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

/** New comment on a post: { body }. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(request, (viewer, body) => createComment(viewer, id, body));
}
