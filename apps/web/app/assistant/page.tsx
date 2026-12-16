import { redirect } from "next/navigation";
import { Nav } from "@/components/nav";
import {
  type EventProposal,
  listActions,
  parseEventProposal,
  parseTaskProposal,
  type TaskProposal,
} from "@/lib/ai/actions";
import { loadMessages, toTurns } from "@/lib/ai/chat";
import { aiEnabled } from "@/lib/ai/client";
import { aiAllowed } from "@/lib/ai/gate";
import { formatUsd, isOverCap, monthlyCapUsd, monthSpend } from "@/lib/ai/usage";
import { getSession } from "@/lib/auth";
import { dateKeyOf, formatDayKey, timeOf } from "@/lib/calendar/time";
import { formatDue } from "@/lib/format";
import { type Card, Chat } from "./assistant-client";

export const dynamic = "force-dynamic";

type ActionRow = Awaited<ReturnType<typeof listActions>>[number];

function toCard(a: ActionRow): Card | null {
  if (a.kind === "event") {
    const p = a.payload as EventProposal;
    const parsed = parseEventProposal(p);
    if (!parsed.success) return null;
    const { startsAt, endsAt, allDay, location } = parsed.data;
    const day = dateKeyOf(startsAt);
    const when = allDay
      ? `${formatDayKey(day)} · All day`
      : `${formatDayKey(day)} · ${timeOf(startsAt)}–${timeOf(endsAt)}`;
    return {
      id: a.id,
      kind: "event",
      title: parsed.data.title,
      preview: location ? `${when} · ${location}` : when,
      status: a.status,
      href: `/calendar?date=${day}`,
    };
  }
  const parsed = parseTaskProposal(a.payload as TaskProposal);
  if (!parsed.data) return null;
  return {
    id: a.id,
    kind: "task",
    title: parsed.data.title,
    preview: `Due ${formatDue(parsed.data.dueAt)}`,
    status: a.status,
    href: "/",
  };
}

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const userId = session.user.id;
  const { q } = await searchParams;

  if (!aiEnabled || !aiAllowed(session.user)) {
    return (
      <main className="shell wide">
        <Nav active="/assistant" />
        <header className="cal-header">
          <h1>Assistant</h1>
        </header>
        <p className="meta">
          {aiEnabled
            ? "The assistant is unavailable for your account."
            : "AI is not set up on this deployment."}
        </p>
      </main>
    );
  }

  const [rows, actions, spent] = await Promise.all([
    loadMessages(userId),
    listActions(userId),
    monthSpend(userId),
  ]);
  const cards: Record<string, Card[]> = {};
  for (const a of [...actions].reverse()) {
    const card = a.turnId ? toCard(a) : null;
    if (card && a.turnId) cards[a.turnId] = [...(cards[a.turnId] ?? []), card];
  }
  const cap = monthlyCapUsd();

  return (
    <main className="shell wide">
      <Nav active="/assistant" />
      <Chat
        turns={toTurns(rows)}
        cards={cards}
        initialText={typeof q === "string" ? q.slice(0, 4000) : ""}
        overCap={isOverCap(spent, cap)}
      />
      <p className="meta">
        AI spend this month: {formatUsd(spent)} of{" "}
        {Number.isNaN(cap) ? "an invalid cap" : `$${cap.toFixed(2)}`}
      </p>
    </main>
  );
}
