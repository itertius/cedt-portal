"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Markdown } from "../notes/markdown";
import { send } from "./api";
import { BodyField } from "./composer";

const REASONS = [
  ["spam", "Spam"],
  ["harassment", "Harassment"],
  ["personal_info", "Personal info"],
  ["off_topic", "Off-topic"],
  ["other", "Other"],
] as const;

/**
 * The body of a post or comment with its actions: Edit and Delete for the author, Report for
 * everyone else. Gets a display name and `mine`, never who the author is.
 */
export function ItemBody({
  type,
  id,
  board,
  title,
  body,
  authorName,
  mine,
  reported,
}: {
  type: "post" | "comment";
  id: string;
  board: string;
  title?: string;
  body: string;
  authorName: string;
  mine: boolean;
  reported: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title ?? "");
  const [draft, setDraft] = useState(body);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const url = type === "post" ? `/api/community/posts/${id}` : `/api/community/comments/${id}`;
  const max = type === "post" ? 10_000 : 4_000;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await send(
        "PATCH",
        url,
        type === "post" ? { title: draftTitle, body: draft } : { body: draft },
      );
      if (!r.ok) return setError(r.error ?? "");
      setError("");
      setEditing(false);
      router.refresh();
    });
  };

  const remove = () => {
    if (!confirm(`Delete this ${type}?`)) return;
    start(async () => {
      const r = await send("DELETE", url);
      if (!r.ok) return setError(r.error ?? "");
      if (type === "post") router.push(`/community/${board}`);
      router.refresh();
    });
  };

  if (editing) {
    return (
      <form className="form" aria-label={`Edit ${type}`} onSubmit={save}>
        <fieldset disabled={pending}>
          {type === "post" ? (
            <input
              aria-label="Title"
              maxLength={200}
              required
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.currentTarget.value)}
            />
          ) : null}
          <BodyField value={draft} onChange={setDraft} max={max} />
          <div className="inline">
            <button type="submit" className="button">
              Save
            </button>
            <button type="button" className="button secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <span className="error" role="status">
              {error}
            </span>
          </div>
        </fieldset>
      </form>
    );
  }

  return (
    <>
      <Markdown ugc>{body}</Markdown>
      <div className="inline">
        {mine ? (
          <>
            <button
              type="button"
              className="button secondary small"
              aria-label={`Edit ${type}`}
              onClick={() => setEditing(true)}
            >
              Edit
            </button>
            <button
              type="button"
              className="button secondary small"
              aria-label={`Delete ${type}`}
              disabled={pending}
              onClick={remove}
            >
              Delete
            </button>
          </>
        ) : (
          <Report type={type} id={id} authorName={authorName} reported={reported} />
        )}
        {error ? (
          <span className="error" role="status">
            {error}
          </span>
        ) : null}
      </div>
    </>
  );
}

function Report({
  type,
  id,
  authorName,
  reported,
}: {
  type: "post" | "comment";
  id: string;
  authorName: string;
  reported: boolean;
}) {
  const [done, setDone] = useState(reported);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (done) {
    return (
      <span className="muted small" role="status">
        Reported. Thanks.
      </span>
    );
  }
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    start(async () => {
      const r = await send("POST", "/api/community/reports", {
        targetType: type,
        targetId: id,
        reason: form.get("reason"),
        details: form.get("details"),
      });
      if (r.ok) setDone(true);
      else setError(r.error ?? "");
    });
  };
  return (
    <details>
      <summary aria-label={`Report ${type} by ${authorName}`}>Report</summary>
      <form className="form" onSubmit={submit}>
        <label>
          Reason
          <select name="reason" defaultValue="spam">
            {REASONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <textarea name="details" aria-label="Details" maxLength={500} rows={2} />
        <div className="inline">
          <button type="submit" className="button small" disabled={pending}>
            Send report
          </button>
          {error ? (
            <span className="error" role="status">
              {error}
            </span>
          ) : null}
        </div>
      </form>
    </details>
  );
}
