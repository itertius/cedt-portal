import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Nav } from "@/components/nav";
import { getThread, type ThreadItem } from "@/lib/community/content";
import { requireMember } from "@/lib/community/page";
import { relative } from "@/lib/format";
import { Composer } from "../../composer";
import { ItemBody } from "../../item";

export const dynamic = "force-dynamic";

function Meta({ item }: { item: ThreadItem }) {
  return (
    <p className="meta">
      {item.authorName} · {relative(new Date(item.createdAt))}
      {item.editedAt ? <span title={item.editedAt}> · edited</span> : null}
    </p>
  );
}

const HiddenNote = () => (
  <p className="muted small">
    <span className="tag">HIDDEN</span> Hidden after reports, pending review.
  </p>
);

export default async function PostPage({
  params,
}: {
  params: Promise<{ slug: string; postId: string }>;
}) {
  const { viewer, profile } = await requireMember();
  const { slug, postId } = await params;
  const thread = await getThread(viewer, postId);
  if (!thread) notFound();
  if (thread.board.slug !== slug) redirect(`/community/${thread.board.slug}/${postId}`);
  const { post, comments, board } = thread;

  return (
    <main className="shell wide">
      <Nav active="/community" />
      <p>
        <Link href={`/community/${board.slug}`}>← {board.title}</Link>
      </p>
      <article className="card" aria-label="Post">
        <h1>{post.title}</h1>
        {post.deleted ? (
          <p className="muted">[deleted]</p>
        ) : (
          <>
            <Meta item={post} />
            {post.hidden ? <HiddenNote /> : null}
            <ItemBody
              type="post"
              id={post.id}
              board={board.slug}
              title={post.title}
              body={post.body}
              authorName={post.authorName ?? ""}
              mine={post.mine}
              reported={post.reported}
            />
          </>
        )}
      </article>

      <section>
        <h2>
          Comments <span className="muted">{comments.filter((c) => !c.deleted).length}</span>
        </h2>
        {comments.length === 0 ? <p className="muted">No comments yet.</p> : null}
        <ul className="note-list">
          {comments.map((c) =>
            c.deleted ? (
              <li key={c.id} className="card">
                <p className="muted">[deleted]</p>
              </li>
            ) : (
              <li key={c.id} className="card" aria-label={`Comment by ${c.authorName}`}>
                <Meta item={c} />
                {c.hidden ? <HiddenNote /> : null}
                <ItemBody
                  type="comment"
                  id={c.id}
                  board={board.slug}
                  body={c.body}
                  authorName={c.authorName ?? ""}
                  mine={c.mine}
                  reported={c.reported}
                />
              </li>
            ),
          )}
        </ul>
        {post.deleted ? null : (
          <Composer
            kind="comment"
            board={board.slug}
            postId={post.id}
            banned={Boolean(profile.bannedAt)}
          />
        )}
      </section>
    </main>
  );
}
