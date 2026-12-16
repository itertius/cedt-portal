"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { send } from "../api";

function useModAction() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const run = (body: object) =>
    start(async () => {
      const r = await send("POST", "/api/community/moderation", body);
      setError(r.ok ? "" : (r.error ?? "Something went wrong."));
      router.refresh();
    });
  return { error, pending, run };
}

export function ModButtons({
  targetType,
  targetId,
  authorName,
  banned,
}: {
  targetType: "post" | "comment";
  targetId: string;
  authorName: string;
  banned: boolean;
}) {
  const { error, pending, run } = useModAction();
  const target = { targetType, targetId };
  return (
    <div className="inline">
      {(["Restore", "Hide", "Delete"] as const).map((label) => (
        <button
          key={label}
          type="button"
          className="button secondary small"
          aria-label={`${label} ${targetType} by ${authorName}`}
          disabled={pending}
          onClick={() => run({ ...target, action: label.toLowerCase() })}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className="button secondary small"
        aria-label={`${banned ? "Unban" : "Ban"} ${authorName}`}
        disabled={pending}
        onClick={() => run({ ...target, action: banned ? "unban" : "ban" })}
      >
        {banned ? "Unban author" : "Ban author"}
      </button>
      {error ? (
        <span className="error" role="status">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function UnbanButton({ name }: { name: string }) {
  const { pending, run } = useModAction();
  return (
    <button
      type="button"
      className="button secondary small"
      aria-label={`Unban ${name}`}
      disabled={pending}
      onClick={() => run({ action: "unban", name })}
    >
      Unban
    </button>
  );
}
