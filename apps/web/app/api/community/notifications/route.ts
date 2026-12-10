import { handle } from "@/lib/community/http";
import { listNotifications, markAllRead } from "@/lib/community/notifications";

export const dynamic = "force-dynamic";

/** The viewer's notifications (actor as a display name only). */
export async function GET(request: Request) {
  return handle(request, async (viewer) => ({
    ok: true,
    notifications: await listNotifications(viewer.userId),
  }));
}

/** Mark all of the viewer's notifications read. */
export async function POST(request: Request) {
  return handle(request, (viewer) => markAllRead(viewer.userId));
}
