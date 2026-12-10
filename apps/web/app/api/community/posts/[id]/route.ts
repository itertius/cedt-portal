import { fail, getProfile, notFound } from "@/lib/community/access";
import { deletePost, editPost, getThread } from "@/lib/community/content";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** The post and its comments as this viewer may see them (display names only). */
export async function GET(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, async (viewer) => {
    if (!(await getProfile(viewer.userId))) return fail(403, "Join the community first.");
    const thread = await getThread(viewer, id);
    return thread ? { ok: true, ...thread } : notFound();
  });
}

/** Edit your post: { title, body }. */
export async function PATCH(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer, body) => editPost(viewer, id, body));
}

export async function DELETE(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer) => deletePost(viewer, id));
}
