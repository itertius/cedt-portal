"use client";

import { type FormEvent, useState } from "react";

const GENERIC = "Student ID or password is incorrect.";

export function CunetForm({ next, disabled }: { next: string; disabled: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setError(null);
    let status = 0;
    try {
      const res = await fetch("/api/auth/sign-in/cunet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: data.get("studentId"), password: data.get("password") }),
      });
      status = res.status;
    } catch {
      // network error: status stays 0
    }
    if (status === 200) {
      // A full navigation, so the new session cookie applies to the server render.
      window.location.assign(next);
      return;
    }
    const password = form.elements.namedItem("password");
    if (password instanceof HTMLInputElement) password.value = "";
    setError(
      status === 429
        ? "Too many attempts. Wait a minute and try again."
        : status === 0
          ? "Couldn't reach CEDT Hub. Try again."
          : GENERIC,
    );
    setPending(false);
  }

  return (
    <form className="form" aria-label="Log in with CUNET" onSubmit={onSubmit}>
      <p>Use your Chula student ID and CUNET password.</p>
      <label>
        Student ID
        <input
          name="studentId"
          inputMode="numeric"
          pattern="\d{10}"
          maxLength={10}
          autoComplete="username"
          required
        />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div>
        <button type="submit" className="button" disabled={disabled || pending}>
          {pending ? "Logging in…" : "Log in with CUNET"}
        </button>
      </div>
      <p className="muted small">
        Checked with Chula's login. Stored encrypted only if MCV password sync is on for your
        account.
      </p>
    </form>
  );
}
