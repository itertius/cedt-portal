import Link from "next/link";
import { notFound } from "next/navigation";
import { Nav } from "@/components/nav";
import { getBoard, listPosts } from "@/lib/community/boards";
import { requireMember } from "@/lib/community/page";
import { relative } from "@/lib/format";
import { Composer } from "../composer";

export const dynamic = "force-dynamic";

export default async function BoardPage({ params }: { params: Promise<{ slug: string }> }) {
  const { viewer, profile } = await requireMember();
  const { slug } = await params;
  const board = await getBoard(viewer, slug);
  if (!board) notFound();
  const posts = await listPosts(viewer, board.id);

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <p>
        {board.groupId ? (
          <Link href={`/community/groups/${board.groupId}`}>← {board.title} (study group)</Link>
        ) : (
          <Link href="/community">← All boards</Link>
        )}
      </p>
      <header className="cal-header">
        <h1>{board.title}</h1>
        <Link href="#composer" className="button">
          New post
        </Link>
      </header>
      {board.description ? <p className="muted">{board.description}</p> : null}

      {posts.length === 0 ? (
        <p className="muted">No posts yet. Start the conversation.</p>
      ) : (
        <ul className="note-list">
          {posts.map((p) => (
            <li key={p.id} className="card">
              <Link href={`/community/${board.slug}/${p.id}`} className="note-link">
                <strong>
                  {p.hidden ? <span className="tag">HIDDEN</span> : null} {p.title}
                </strong>
                {p.excerpt ? <span className="muted"> {p.excerpt}</span> : null}
              </Link>
              <p className="muted small">
                {p.authorName ? `${p.authorName} · ` : ""}
                {relative(p.createdAt)} · {p.comments} {p.comments === 1 ? "comment" : "comments"}
                {p.edited ? " · edited" : ""}
              </p>
            </li>
          ))}
        </ul>
      )}

      <Composer kind="post" board={board.slug} banned={Boolean(profile.bannedAt)} />
    </main>
  );
}
