"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { send } from "../api";

export function WelcomeForm() {
  const router = useRouter();
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const displayName = new FormData(e.currentTarget).get("displayName");
    start(async () => {
      const r = await send("POST", "/api/community/profile", { displayName, accept: accepted });
      if (!r.ok) return setError(r.error ?? "Something went wrong.");
      router.push("/community");
      router.refresh();
    });
  };

  return (
    <form className="form" aria-label="Join community" onSubmit={submit}>
      <label>
        Display name
        <input name="displayName" minLength={3} maxLength={24} required autoComplete="off" />
      </label>
      <p className="muted small">
        Shown to other students instead of your name. Not your student ID or email. You can't change
        it later.
      </p>
      <label className="check">
        <input
          type="checkbox"
          name="accept"
          required
          checked={accepted}
          onChange={(e) => setAccepted(e.currentTarget.checked)}
        />{" "}
        I accept the community rules
      </label>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="inline">
        <button type="submit" className="button" disabled={!accepted || pending}>
          Join community
        </button>
      </div>
    </form>
  );
}
