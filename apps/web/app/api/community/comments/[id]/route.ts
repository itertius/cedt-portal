import { deleteComment, editComment } from "@/lib/community/content";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Edit your comment: { body }. */
export async function PATCH(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer, body) => editComment(viewer, id, body));
}

export async function DELETE(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer) => deleteComment(viewer, id));
}
