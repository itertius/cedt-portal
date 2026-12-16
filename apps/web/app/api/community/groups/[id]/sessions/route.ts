import { createSession } from "@/lib/community/groups";
import { handle } from "@/lib/community/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Member: new session { title, date, start, end, location? } (Bangkok local time). */
export async function POST(request: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return handle(request, (viewer, body) => createSession(viewer, id, body));
}
