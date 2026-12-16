import { describe, expect, it, vi } from "vitest";

describe("POST /api/ingest/:connector", () => {
  it("answers 503 when auth is not configured, before reading anything", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    vi.resetModules();
    const { POST } = await import("./route");
    const res = await POST(
      new Request("http://hub.test/api/ingest/talent", { method: "POST", body: "{}" }),
      { params: Promise.resolve({ connector: "talent" }) },
    );
    expect(res.status).toBe(503);
    vi.unstubAllEnvs();
  });
});
