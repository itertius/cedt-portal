import { deleteGroup } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Owner: delete the group. */
export async function DELETE(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer) => deleteGroup(viewer, id));
}
