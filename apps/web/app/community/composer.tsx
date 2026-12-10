"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Markdown } from "../notes/markdown";
import { send } from "./api";

/** Body editor with Write / Preview tabs (posts, comments, and editing either). */
export function BodyField({
  value,
  onChange,
  max,
}: {
  value: string;
  onChange: (v: string) => void;
  max: number;
}) {
  const [tab, setTab] = useState<"write" | "preview">("write");
  return (
    <>
      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "write"}
          onClick={() => setTab("write")}
        >
          Write
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "preview"}
          onClick={() => setTab("preview")}
        >
          Preview
        </button>
      </div>
      <textarea
        name="body"
        aria-label="Body"
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        rows={8}
        maxLength={max}
        required
        hidden={tab !== "write"}
        placeholder="Markdown: **bold**, - lists, `code`, [links](https://…)"
      />
      {tab === "preview" ? (
        value.trim() ? (
          <Markdown ugc>{value}</Markdown>
        ) : (
          <p className="muted">Nothing to preview.</p>
        )
      ) : null}
    </>
  );
}

/** New post (on a board) or new comment (on a post). */
export function Composer({
  kind,
  board,
  postId,
  banned,
}: {
  kind: "post" | "comment";
  board: string;
  postId?: string;
  banned: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<{ error?: string; text?: string }>({});
  const [pending, start] = useTransition();
  const isPost = kind === "post";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setStatus({ text: isPost ? "Posting…" : "Sending…" });
    start(async () => {
      const r = isPost
        ? await send("POST", "/api/community/posts", { board, title, body })
        : await send("POST", `/api/community/posts/${postId}/comments`, { body });
      if (!r.ok) {
        setStatus({ error: r.error });
        return;
      }
      setTitle("");
      setBody("");
      setStatus({});
      if (isPost) router.push(`/community/${board}/${r.id}`);
      else router.refresh();
    });
  };

  return (
    <>
      {banned ? (
        <p className="error">Your account can't post right now. You can still read.</p>
      ) : null}
      <form
        id="composer"
        className="form"
        aria-label={isPost ? "New post" : "Write a comment"}
        onSubmit={submit}
      >
        <fieldset disabled={banned || pending}>
          {isPost ? (
            <input
              name="title"
              aria-label="Title"
              placeholder="Title"
              maxLength={200}
              required
              value={title}
              onChange={(e) => setTitle(e.currentTarget.value)}
            />
          ) : null}
          <BodyField value={body} onChange={setBody} max={isPost ? 10_000 : 4_000} />
          <div className="inline">
            <button type="submit" className="button">
              {isPost ? "Post" : "Comment"}
            </button>
            <span className={status.error ? "error" : "muted"} role="status">
              {status.error ?? status.text ?? ""}
            </span>
          </div>
        </fieldset>
      </form>
    </>
  );
}
