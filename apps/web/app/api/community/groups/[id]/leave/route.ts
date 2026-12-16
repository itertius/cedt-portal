import { leaveGroup } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer) => leaveGroup(viewer, id));
}
