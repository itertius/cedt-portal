import { getSession } from "@/lib/auth";
import { openNotification } from "@/lib/community/notifications";

export const dynamic = "force-dynamic";

/** Open a notification: mark it read, then go to its item. Someone else's id is a 404. */
// A relative Location: the item is on this host, whatever host the proxy forwarded.
const go = (location: string) => new Response(null, { status: 303, headers: { location } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return go("/login");
  const r = await openNotification(session.user.id, (await params).id);
  if (!r.ok) return new Response("Not found.", { status: 404 });
  return go(r.href);
}
