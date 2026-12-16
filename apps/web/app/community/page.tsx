import Link from "next/link";
import { Nav } from "@/components/nav";
import { listBoards } from "@/lib/community/boards";
import { moderationQueue } from "@/lib/community/moderation";
import { requireMember } from "@/lib/community/page";
import { relative } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function CommunityPage() {
  const { viewer } = await requireMember();
  const [boards, queue] = await Promise.all([listBoards(), moderationQueue(viewer)]);

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <header className="cal-header">
        <h1>Community</h1>
        <Link href="/community/groups" className="button secondary">
          Study groups
        </Link>
        {queue ? (
          <Link href="/community/moderation" className="button secondary">
            Moderation queue <span className="tag">{queue.length}</span>
          </Link>
        ) : null}
      </header>
      <ul className="note-list">
        {boards.map((b) => (
          <li key={b.slug} className="card">
            <Link href={`/community/${b.slug}`} className="note-link">
              <strong>{b.title}</strong>
            </Link>
            <p className="muted small">
              {b.description}
              <br />
              {b.posts} {b.posts === 1 ? "post" : "posts"}
              {b.lastActivity ? ` · last activity ${relative(b.lastActivity)}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
