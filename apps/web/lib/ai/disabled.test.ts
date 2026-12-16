import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// A11: a deployment without ANTHROPIC_API_KEY. aiEnabled is read at import, so each test
// re-imports the modules under a stubbed env.
describe("no ANTHROPIC_API_KEY", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("turns the assistant off without calling the API", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.resetModules();
    const { aiEnabled } = await import("./client");
    const { runChat } = await import("./chat");
    expect(aiEnabled).toBe(false);
    expect(await runChat("anyone", "what's due")).toEqual({ status: "disabled" });
  });

  it("the dashboard has a briefing card only when AI is on", async () => {
    const { Dashboard } = await import("@/app/dashboard");
    const data = {
      sync: null,
      overdue: [],
      upcoming: [],
      undated: [],
      done: [],
      courses: [],
      term: null,
      activities: [],
      grader: { total: 0, solved: 0, inProgress: [] },
      bookmarks: [],
      internships: [],
      nisitez: { newForms: [], links: [] },
      talent: null,
      clubs: [],
    } as unknown as Parameters<typeof Dashboard>[0]["data"];
    const html = (ai: boolean) =>
      renderToStaticMarkup(createElement(Dashboard, { name: "S", data, ai }));
    expect(html(false)).not.toContain("Today&#x27;s briefing");
    expect(html(true)).toContain("Today&#x27;s briefing");
  });
});
