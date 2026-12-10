import Link from "next/link";
import { Fragment } from "react";
import { getSession } from "@/lib/auth";
import { unreadCount } from "@/lib/community/notifications";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/calendar", label: "Calendar" },
  { href: "/notes", label: "Notes" },
  { href: "/community", label: "Community" },
  { href: "/assistant", label: "Assistant" },
  { href: "/internships", label: "Internships" },
  { href: "/settings", label: "Settings" },
] as const;

/** Server component: reads the session itself so the bell's unread count needs no caller changes. */
export async function Nav({
  active,
}: {
  active: (typeof LINKS)[number]["href"] | "/notifications";
}) {
  const session = await getSession();
  const unread = session ? await unreadCount(session.user.id) : 0;
  return (
    <nav className="nav" aria-label="Main">
      <span className="brand">CEDT Hub</span>
      {LINKS.map((l) => (
        <Fragment key={l.href}>
          {l.href === "/settings" && session ? (
            <Link
              href="/notifications"
              aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
              aria-current={active === "/notifications" ? "page" : undefined}
            >
              🔔
              {unread > 0 ? (
                <span className="tag" aria-hidden="true">
                  {unread}
                </span>
              ) : null}
            </Link>
          ) : null}
          <Link href={l.href} aria-current={l.href === active ? "page" : undefined}>
            {l.label}
          </Link>
        </Fragment>
      ))}
    </nav>
  );
}
