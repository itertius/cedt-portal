"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import type { ChatTurn } from "@/lib/ai/chat";
import { confirmActionAction, dismissActionAction, newChat, sendMessage } from "./actions";

export interface Card {
  id: string;
  kind: "event" | "task";
  title: string;
  preview: string;
  status: "pending" | "done" | "dismissed";
  href: string;
}

const LIMIT = "Monthly AI limit reached. It resets on the 1st.";
const FAILED = "Couldn't reach the assistant. Try again.";
const BUSY = "The assistant is still answering in another tab. Try again in a moment.";

export function Chat({
  turns,
  cards,
  initialText,
  overCap,
}: {
  turns: ChatTurn[];
  cards: Record<string, Card[]>;
  initialText: string;
  overCap: boolean;
}) {
  const [text, setText] = useState(initialText);
  const [error, setError] = useState<string | null>(overCap ? LIMIT : null);
  const [limited, setLimited] = useState(overCap);
  const [pending, start] = useTransition();
  const [optimistic, addOptimistic] = useOptimistic<ChatTurn[], string>(turns, (list, t) => [
    ...list,
    { id: "pending", role: "user", text: t, turnId: null },
  ]);

  function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = text.trim();
    if (!value || pending || limited) return;
    setError(null);
    start(async () => {
      addOptimistic(value);
      try {
        const r = await sendMessage(value);
        if (r.status === "ok") setText("");
        else if (r.status === "limit") {
          setLimited(true);
          setError(LIMIT);
        } else setError(r.status === "busy" ? BUSY : FAILED);
      } catch {
        setError(FAILED);
      }
    });
  }

  return (
    <>
      <header className="cal-header">
        <h1>Assistant</h1>
        <div className="cal-controls">
          <form action={newChat}>
            <button type="submit" className="button secondary small" disabled={pending}>
              New chat
            </button>
          </form>
        </div>
      </header>

      {optimistic.length === 0 && !pending ? (
        <p className="muted">Ask about your deadlines, calendar or notes.</p>
      ) : (
        <ol className="note-list" aria-label="Conversation">
          {optimistic.map((t) => (
            <li key={t.id}>
              <span className="tag">{t.role === "user" ? "YOU" : "AI"}</span>
              <p className="msg">{t.text}</p>
              {t.role === "assistant" && t.turnId
                ? (cards[t.turnId] ?? []).map((c) => <ActionCard key={c.id} card={c} />)
                : null}
            </li>
          ))}
          {pending ? (
            <li aria-busy="true">
              <span className="muted" role="status">
                Thinking…
              </span>
            </li>
          ) : null}
        </ol>
      )}

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <form className="form" aria-label="Message the assistant" onSubmit={send}>
        <label>
          Message
          <textarea
            name="text"
            rows={3}
            maxLength={4000}
            required
            value={text}
            readOnly={pending}
            onChange={(e) => setText(e.currentTarget.value)}
          />
        </label>
        <div>
          <button type="submit" className="button" disabled={pending || limited}>
            {pending ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </>
  );
}

function ActionCard({ card }: { card: Card }) {
  const [status, setStatus] = useState(card.status);
  const [href, setHref] = useState(card.href);
  const [gone, setGone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const label = card.kind === "event" ? "EVENT" : "TASK";

  const run = (confirm: boolean) =>
    start(async () => {
      setFailed(false);
      try {
        if (confirm) {
          const r = await confirmActionAction(card.id);
          if (r.ok) {
            setStatus("done");
            setHref(r.href);
          } else setGone(true);
        } else {
          const r = await dismissActionAction(card.id);
          if (r.ok) setStatus("dismissed");
          else setGone(true);
        }
      } catch {
        setFailed(true); // the action is still pending server-side, so the buttons stay
      }
    });

  return (
    <section
      className={status === "dismissed" ? "card muted" : "card"}
      aria-label={`Proposed ${card.kind}: ${card.title}`}
    >
      <h2>
        <span className="tag">{label}</span> {card.title}
      </h2>
      <p className="muted small">{card.preview}</p>
      {gone ? (
        <p className="error" role="alert">
          This suggestion is no longer available.
        </p>
      ) : status === "done" ? (
        <p className="small" role="status">
          Added.{" "}
          <Link href={href}>{card.kind === "event" ? "Open calendar" : "Open dashboard"}</Link>
        </p>
      ) : status === "dismissed" ? (
        <p className="small">Dismissed</p>
      ) : (
        <span className="inline">
          {failed ? (
            <span className="error" role="alert">
              Couldn't save that. Try again.
            </span>
          ) : null}
          <button
            type="button"
            className="button small"
            disabled={pending}
            onClick={() => run(true)}
          >
            {pending ? "Adding…" : "Confirm"}
          </button>
          <button
            type="button"
            className="button secondary small"
            disabled={pending}
            onClick={() => run(false)}
          >
            Dismiss
          </button>
        </span>
      )}
    </section>
  );
}
