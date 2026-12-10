import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/nav";
import { bannedProfiles, moderationQueue, resolvedLog } from "@/lib/community/moderation";
import { requireMember } from "@/lib/community/page";
import { relative } from "@/lib/format";
import { Markdown } from "../../notes/markdown";
import { ModButtons, UnbanButton } from "./mod-buttons";

export const dynamic = "force-dynamic";

/** Moderators only; everyone else gets a 404. Authors by display name, reporters never shown. */
export default async function ModerationPage() {
  const { viewer } = await requireMember();
  const queue = await moderationQueue(viewer);
  if (!queue) notFound();
  const [banned, resolved] = await Promise.all([bannedProfiles(viewer), resolvedLog(viewer)]);

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <p>
        <Link href="/community">← Community</Link>
      </p>
      <header className="cal-header">
        <h1>Moderation queue</h1>
      </header>
      {queue.length === 0 ? (
        <p className="muted">Queue is empty.</p>
      ) : (
        <ul className="note-list">
          {queue.map((q) => (
            <li
              key={q.targetId}
              className="card"
              aria-label={`Reported ${q.targetType} by ${q.authorName}`}
            >
              <p className="meta">
                <span className="tag">{q.targetType.toUpperCase()}</span>{" "}
                {q.hidden ? <span className="tag">HIDDEN</span> : null}{" "}
                {q.deleted ? <span className="tag">DELETED</span> : null} {q.reports}{" "}
                {q.reports === 1 ? "report" : "reports"} · {q.board}
              </p>
              <p>
                <strong>{q.authorName}</strong>
              </p>
              <p className="muted small">
                {q.authorBanned ? "Banned" : `${q.authorRemoved} items removed`}
              </p>
              {q.title ? <p>{q.title}</p> : null}
              <Markdown ugc>{q.body || "(no text)"}</Markdown>
              <p className="small">{q.reasons}</p>
              <ModButtons
                targetType={q.targetType}
                targetId={q.targetId}
                authorName={q.authorName}
                banned={q.authorBanned}
              />
            </li>
          ))}
        </ul>
      )}

      <section className="card" aria-labelledby="banned-h">
        <h2 id="banned-h">Banned</h2>
        {banned.length === 0 ? (
          <p className="muted">Nobody is banned.</p>
        ) : (
          <ul>
            {banned.map((b) => (
              <li key={b.name} className="inline">
                {b.name}{" "}
                <span className="muted small">
                  {b.bannedAt ? `since ${relative(b.bannedAt)}` : ""}
                </span>
                <UnbanButton name={b.name} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <details>
        <summary>Resolved (last 50)</summary>
        <ul className="muted small">
          {resolved.map((r) => (
            <li key={`${r.targetType}-${r.resolvedAt?.toISOString()}-${r.action}`}>
              {r.action} {r.targetType} by {r.moderator}
              {r.resolvedAt ? ` · ${relative(r.resolvedAt)}` : ""}
            </li>
          ))}
        </ul>
      </details>
    </main>
  );
}
