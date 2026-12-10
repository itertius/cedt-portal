import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/nav";
import { dateKeyOf, formatDayKey, timeOf } from "@/lib/calendar/time";
import { getGroup } from "@/lib/community/groups";
import { requireMember } from "@/lib/community/page";
import { DeleteSessionButton, InviteBox, LeaveButton, SessionForm } from "../group-forms";

export const dynamic = "force-dynamic";

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { viewer, profile } = await requireMember();
  const { id } = await params;
  // Non-members (moderators included) get a 404: the group does not exist for them.
  const group = await getGroup(viewer, id);
  if (!group) notFound();
  const banned = Boolean(profile.bannedAt);

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <p>
        <Link href="/community/groups">← Study groups</Link>
      </p>
      <header className="cal-header">
        <div>
          <h1>{group.name}</h1>
          <p className="muted">
            {group.courseCode ? <span className="tag">{group.courseCode}</span> : null} Invite only
            · {group.members.length} {group.members.length === 1 ? "member" : "members"}
          </p>
        </div>
        <div className="inline">
          <Link href={`/community/${group.boardSlug}`} className="button">
            Group board
          </Link>
          <LeaveButton groupId={group.id} owner={group.owner} />
        </div>
      </header>
      {group.description ? <p>{group.description}</p> : null}

      <section className="card" aria-label="Members">
        <h2>Members</h2>
        <ul className="courses">
          {group.members.map((m) => (
            <li key={m.name}>
              {m.name} {m.owner ? <span className="tag">OWNER</span> : null}
            </li>
          ))}
        </ul>
      </section>

      {group.inviteToken ? (
        <section className="card" aria-label="Invite link">
          <h2>Invite link</h2>
          <InviteBox
            groupId={group.id}
            link={`/community/groups/join?token=${encodeURIComponent(group.inviteToken)}`}
          />
        </section>
      ) : null}

      <section className="card" aria-label="Sessions">
        <h2>Sessions</h2>
        {group.sessions.length === 0 ? <p className="muted">No sessions yet.</p> : null}
        <ul className="tasks">
          {group.sessions.map((s) => (
            <li key={s.id} className="task activity" aria-label={`Session ${s.title}`}>
              <span className="tag">GROUP</span> <strong>{s.title}</strong>{" "}
              <span className="due">
                {formatDayKey(dateKeyOf(s.startsAt))} {timeOf(s.startsAt)}–{timeOf(s.endsAt)}
              </span>
              {s.location ? <span className="muted"> · {s.location}</span> : null}
              {s.canEdit ? (
                <div className="inline">
                  <details>
                    <summary className="button secondary small">Edit</summary>
                    <SessionForm
                      groupId={group.id}
                      disabled={banned}
                      values={{
                        id: s.id,
                        title: s.title,
                        date: dateKeyOf(s.startsAt),
                        start: timeOf(s.startsAt),
                        end: timeOf(s.endsAt),
                        location: s.location ?? "",
                      }}
                    />
                  </details>
                  <DeleteSessionButton groupId={group.id} sessionId={s.id} title={s.title} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <h3>Add a session</h3>
        <SessionForm groupId={group.id} disabled={banned} />
        <p className="muted small">
          Sessions appear in every member's calendar (in the hub only, never pushed to Google).
        </p>
      </section>
    </main>
  );
}
