"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { send } from "../api";

/** Runs one API call, then navigates or refreshes; shows the error otherwise. */
function useCall() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const run = (
    call: () => ReturnType<typeof send>,
    then: (id?: string) => string | null = () => null,
  ) =>
    start(async () => {
      const r = await call();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setError(undefined);
      const to = then(r.id);
      if (to) router.push(to);
      else router.refresh();
    });
  const status = (
    <span className={error ? "error" : "muted"} role="status">
      {error ?? (pending ? "Saving…" : "")}
    </span>
  );
  return { run, pending, status };
}

const fields = (form: HTMLFormElement) =>
  Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));

export function NewGroupForm({
  courses,
  disabled,
}: {
  courses: { id: string; code: string | null; title: string }[];
  disabled: boolean;
}) {
  const { run, pending, status } = useCall();
  return (
    <details>
      <summary className="button">New group</summary>
      <form
        className="form"
        aria-label="New group"
        onSubmit={(e) => {
          e.preventDefault();
          const f = fields(e.currentTarget);
          run(
            () => send("POST", "/api/community/groups", { ...f, courseId: f.courseId || null }),
            (id) => `/community/groups/${id}`,
          );
        }}
      >
        <fieldset disabled={disabled || pending}>
          <label>
            Name
            <input name="name" required maxLength={80} />
          </label>
          <label>
            Description
            <textarea name="description" rows={3} maxLength={500} />
          </label>
          <label>
            Course
            <select name="courseId" defaultValue="">
              <option value="">None</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code ? `${c.code} ${c.title}` : c.title}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">Groups are invite-only: members join through your link.</p>
          <div className="inline">
            <button type="submit" className="button">
              Create group
            </button>
            {status}
          </div>
        </fieldset>
      </form>
    </details>
  );
}

export function JoinButton({ token, name }: { token: string; name: string }) {
  const { run, pending, status } = useCall();
  return (
    <div className="inline">
      <button
        type="button"
        className="button"
        disabled={pending}
        aria-label={`Join ${name}`}
        onClick={() =>
          run(
            () => send("POST", "/api/community/groups/join", { token }),
            (id) => `/community/groups/${id}`,
          )
        }
      >
        Join group
      </button>
      {status}
    </div>
  );
}

/** Members leave; the owner deletes the group. */
export function LeaveButton({ groupId, owner }: { groupId: string; owner: boolean }) {
  const { run, pending, status } = useCall();
  return (
    <>
      <button
        type="button"
        className="button secondary"
        disabled={pending}
        onClick={() => {
          if (!confirm(owner ? "Delete this group for everyone?" : "Leave this group?")) return;
          run(
            () =>
              owner
                ? send("DELETE", `/api/community/groups/${groupId}`)
                : send("POST", `/api/community/groups/${groupId}/leave`, {}),
            () => "/community/groups",
          );
        }}
      >
        {owner ? "Delete group" : "Leave group"}
      </button>
      {status}
    </>
  );
}

export function InviteBox({ groupId, link }: { groupId: string; link: string }) {
  const { run, pending, status } = useCall();
  const [copied, setCopied] = useState(false);
  const [url, setUrl] = useState(link);
  useEffect(() => setUrl(new URL(link, window.location.origin).href), [link]);
  return (
    <>
      <div className="inline">
        <input readOnly aria-label="Invite link" className="search-field" value={url} />
        <button
          type="button"
          className="button small"
          onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          className="button secondary small"
          disabled={pending}
          onClick={() => {
            setCopied(false);
            run(() => send("POST", `/api/community/groups/${groupId}/invite`, {}));
          }}
        >
          New link
        </button>
        {status}
      </div>
      <p className="muted small">
        Anyone with this link can join for 7 days. "New link" stops every earlier link.
      </p>
    </>
  );
}

export interface SessionValues {
  id?: string;
  title: string;
  date: string;
  start: string;
  end: string;
  location: string;
}

/** Add a session, or edit one (its creator or the owner). */
export function SessionForm({
  groupId,
  values,
  disabled,
}: {
  groupId: string;
  values?: SessionValues;
  disabled: boolean;
}) {
  const { run, pending, status } = useCall();
  const v = values ?? { title: "", date: "", start: "", end: "", location: "" };
  const base = `/api/community/groups/${groupId}/sessions`;
  return (
    <form
      className="form"
      aria-label={v.id ? `Edit session ${v.title}` : "New session"}
      onSubmit={(e) => {
        e.preventDefault();
        const f = fields(e.currentTarget);
        const form = e.currentTarget;
        run(
          () => (v.id ? send("PATCH", `${base}/${v.id}`, f) : send("POST", base, f)),
          () => {
            if (!v.id) form.reset();
            return null;
          },
        );
      }}
    >
      <fieldset disabled={disabled || pending}>
        <label>
          Title
          <input name="title" defaultValue={v.title} required maxLength={200} />
        </label>
        <div className="row">
          <label>
            Date
            <input type="date" name="date" defaultValue={v.date} required />
          </label>
          <label>
            Start
            <input type="time" name="start" defaultValue={v.start} required />
          </label>
          <label>
            End
            <input type="time" name="end" defaultValue={v.end} required />
          </label>
        </div>
        <label>
          Location
          <input name="location" defaultValue={v.location} maxLength={200} />
        </label>
        <div className="inline">
          <button type="submit" className="button">
            {v.id ? "Save session" : "Add session"}
          </button>
          {status}
        </div>
      </fieldset>
    </form>
  );
}

export function DeleteSessionButton({
  groupId,
  sessionId,
  title,
}: {
  groupId: string;
  sessionId: string;
  title: string;
}) {
  const { run, pending, status } = useCall();
  return (
    <>
      <button
        type="button"
        className="button secondary small"
        disabled={pending}
        aria-label={`Delete session ${title}`}
        onClick={() => {
          if (!confirm("Delete this session from every member's calendar?")) return;
          run(() => send("DELETE", `/api/community/groups/${groupId}/sessions/${sessionId}`));
        }}
      >
        Delete
      </button>
      {status}
    </>
  );
}
