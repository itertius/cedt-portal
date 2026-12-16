import Link from "next/link";
import { Nav } from "@/components/nav";
import { listCourses } from "@/lib/calendar/events";
import { listMyGroups } from "@/lib/community/groups";
import { requireMember } from "@/lib/community/page";
import { NewGroupForm } from "./group-forms";

export const dynamic = "force-dynamic";

// Invite-only by founder decision: no open groups, directory or course suggestions.
export default async function GroupsPage() {
  const { viewer, profile } = await requireMember();
  const [groups, courses] = await Promise.all([listMyGroups(viewer), listCourses(viewer.userId)]);

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <p>
        <Link href="/community">← All boards</Link>
      </p>
      <header className="cal-header">
        <h1>Study groups</h1>
      </header>
      {profile.bannedAt ? (
        <p className="error">Your account can't post right now. You can still read.</p>
      ) : null}
      <NewGroupForm courses={courses} disabled={Boolean(profile.bannedAt)} />
      <section className="card" aria-label="Your groups">
        <h2>Your groups</h2>
        {groups.length === 0 ? (
          <p className="muted">
            No groups yet. Create one, or ask a friend for their group's invite link.
          </p>
        ) : (
          <ul className="courses">
            {groups.map((g) => (
              <li key={g.id}>
                <Link href={`/community/groups/${g.id}`}>{g.name}</Link>
                {g.courseCode ? <span className="tag">{g.courseCode}</span> : null}{" "}
                <span className="muted small">
                  {g.members} {g.members === 1 ? "member" : "members"}
                  {g.owner ? " · owner" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
