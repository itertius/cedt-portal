import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Nav } from "@/components/nav";
import { invitedGroup, roleIn } from "@/lib/community/groups";
import { requireMember } from "@/lib/community/page";
import { JoinButton } from "../group-forms";

export const dynamic = "force-dynamic";
// The token is in this page's URL: never send it on as a Referer (also set as a header in
// next.config.ts).
export const metadata: Metadata = { referrer: "no-referrer" };

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { viewer } = await requireMember();
  const { token } = await searchParams;
  const group = await invitedGroup(token);
  // Already in: go to the clean group URL.
  if (group && (await roleIn(viewer, group.id))) redirect(`/community/groups/${group.id}`);

  return (
    <main className="shell wide">
      <Nav active="/community" />
      {group ? (
        <section className="card">
          <h1>Join {group.name}?</h1>
          <p className="muted">
            Members see each other's display names, the group board and its sessions.
          </p>
          <JoinButton token={token as string} name={group.name} />
        </section>
      ) : (
        <section className="card">
          <h1>Join a study group</h1>
          <p className="error" role="alert">
            This invite link is invalid or expired.
          </p>
          <Link href="/community/groups">Back to study groups</Link>
        </section>
      )}
    </main>
  );
}
