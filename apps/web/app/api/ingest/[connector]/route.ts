import { authConfigured } from "@/lib/auth";
import { handleIngest } from "@/lib/ingest";

export const dynamic = "force-dynamic";

/** Normalized platform data from the paired browser extension (see lib/ingest). */
export async function POST(request: Request, ctx: { params: Promise<{ connector: string }> }) {
  if (!authConfigured) return Response.json({ error: "not-configured" }, { status: 503 });
  return handleIngest(request, (await ctx.params).connector);
}
