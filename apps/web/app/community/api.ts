/** Browser side of /api/community/*: every reply is { ok, error?, id? }. */
export async function send(
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  body?: object,
): Promise<{ ok: boolean; error?: string; id?: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      id?: string;
    };
    return {
      ok: res.ok && data.ok === true,
      error: data.error ?? (res.ok ? undefined : "Something went wrong."),
      id: data.id,
    };
  } catch {
    return { ok: false, error: "Network error. Try again." };
  }
}
