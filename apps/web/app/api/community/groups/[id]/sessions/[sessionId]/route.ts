import { deleteSession, updateSession } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; sessionId: string }> };

/** Its creator or the owner: { title, date, start, end, location? }. */
export async function PATCH(request: Request, ctx: Ctx) {
  const { id, sessionId } = await ctx.params;
  return handle(request, (viewer, body) => updateSession(viewer, id, sessionId, body));
}

export async function DELETE(request: Request, ctx: Ctx) {
  const { id, sessionId } = await ctx.params;
  return handle(request, (viewer) => deleteSession(viewer, id, sessionId));
}
