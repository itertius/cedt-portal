import Link from "next/link";
import { Fragment } from "react";
import { getSession } from "@/lib/auth";
import { unreadCount } from "@/lib/community/notifications";
import { ThemeToggle } from "./theme-toggle";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/calendar", label: "Calendar" },
  { href: "/notes", label: "Notes" },
  { href: "/community", label: "Community" },
  { href: "/assistant", label: "Assistant" },
  { href: "/internships", label: "Internships" },
  { href: "/settings", label: "Settings" },
] as const;

function Bell() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 17h12l-1.6-2.4V10a4.4 4.4 0 0 0-8.8 0v4.6L6 17Zm4 2.5a2 2 0 0 0 4 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Server component: reads the session itself so the bell's unread count needs no caller changes. */
export async function Nav({
  active,
}: {
  active: (typeof LINKS)[number]["href"] | "/notifications";
}) {
  const session = await getSession();
  const unread = session ? await unreadCount(session.user.id) : 0;
  return (
    <header className="topbar">
      <nav className="nav" aria-label="Main">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            CH
          </span>
          <span>CEDT Hub</span>
        </Link>
        <div className="nav-links">
          {LINKS.map((l) => (
            <Fragment key={l.href}>
              {l.href === "/settings" && session ? (
                <Link
                  href="/notifications"
                  className="nav-bell"
                  aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
                  aria-current={active === "/notifications" ? "page" : undefined}
                >
                  <Bell />
                  {unread > 0 ? (
                    <span className="badge" aria-hidden="true">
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
        </div>
        <ThemeToggle />
      </nav>
    </header>
  );
}
