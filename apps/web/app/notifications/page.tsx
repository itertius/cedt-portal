import { redirect } from "next/navigation";
import { Nav } from "@/components/nav";
import { getSession } from "@/lib/auth";
import { listNotifications } from "@/lib/community/notifications";
import { relative } from "@/lib/format";
import { markAllReadAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  const items = await listNotifications(session.user.id);
  const anyUnread = items.some((n) => n.unread);

  return (
    <main className="shell wide">
      <Nav active="/notifications" />
      <header className="cal-header">
        <h1>Notifications</h1>
        {anyUnread ? (
          <form action={markAllReadAction}>
            <button type="submit" className="button secondary small">
              Mark all read
            </button>
          </form>
        ) : null}
      </header>
      {items.length === 0 ? (
        <p className="muted">You're all caught up.</p>
      ) : (
        <ul className="note-list">
          {items.map((n) => (
            <li key={n.id} className="card" aria-label={n.unread ? `Unread: ${n.text}` : n.text}>
              {/* A plain <a>: opening marks the item read, so it must not be prefetched. */}
              <a href={`/notifications/${n.id}`} className="note-link">
                {n.unread ? <strong>{n.text}</strong> : n.text}
              </a>
              <p className="muted small">{relative(new Date(n.createdAt))}</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
