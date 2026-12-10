import { rotateInvite } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Owner: a new invite link; every earlier link stops working. */
export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer) => rotateInvite(viewer, id));
}
