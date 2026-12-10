import { expect, type Page, test } from "@playwright/test";
import { E2E } from "../support/env";
import {
  bkkDay,
  claudeRequests,
  dbQuery,
  eventually,
  runCron,
  scriptClaude,
  toolResults,
} from "../support/helpers";

// Phase 3: AI assistant against scripts/mock-anthropic.mjs (never the real API).
// The tests share the mock student and the mock's request log, so they run in order.
test.describe.configure({ mode: "serial" });

test.describe("Phase 3 · AI assistant", () => {
  let userId: string;

  test.beforeAll(async () => {
    const [u] = await dbQuery<{ id: string }>(
      `select u.id from "user" u join account a on a.user_id = u.id
       where a.provider_id = 'mcv' order by u.created_at limit 1`,
    );
    if (!u) throw new Error("mock MCV student not found: run the setup project first");
    userId = u.id;
    await dbQuery(`delete from ai_usage where user_id = $1`, [userId]);
    await dbQuery(`delete from ai_message where user_id = $1`, [userId]);
  });

  const toolUse = (id: string, name: string, input: Record<string, unknown> = {}) => ({
    content: [{ type: "tool_use", id, name, input }],
  });
  const text = (t: string) => ({ content: [{ type: "text", text: t }] });

  async function send(page: Page, message: string) {
    await page.getByRole("textbox", { name: "Message" }).fill(message);
    await page.getByRole("button", { name: "Send" }).click();
    // The composer is cleared only when the turn succeeded.
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
  }

  test("chat uses tools on real hub data, only the student's own", async ({ page, request }) => {
    await dbQuery(
      `insert into task (user_id, source, source_id, title, due_at)
       values ($1, 'hub', gen_random_uuid()::text, 'PW HW3 essay', now() + interval '2 days')`,
      [userId],
    );
    // Another student's task, due in the same window, must never reach the model.
    await dbQuery(
      `insert into "user" (id, name, email) values ('pw-ai-other', 'PW Other', 'pw-ai-other@mcv.invalid')
       on conflict (id) do nothing`,
    );
    await dbQuery(
      `insert into task (user_id, source, source_id, title, due_at)
       values ('pw-ai-other', 'hub', gen_random_uuid()::text, 'PW other-user task', now() + interval '2 days')`,
    );
    // The model tries to inject another user's id; tools take userId from the session only.
    await scriptClaude(request, [
      toolUse("tu_1", "list_tasks", { userId: "someone-else" }),
      text("PW HW3 essay is due in 2 days."),
    ]);
    await page.goto("/assistant");
    await send(page, "what's due this week");

    const conv = page.getByRole("list", { name: "Conversation" });
    await expect(conv.getByRole("listitem").last()).toContainText("PW HW3 essay is due in 2 days.");
    const reqs = await claudeRequests(request);
    expect(reqs).toHaveLength(2);
    const seen = toolResults(reqs[1] as { messages: { content: unknown }[] });
    expect(seen).toContain("PW HW3 essay");
    expect(seen).not.toContain("PW other-user task");
    // Settings the backend must always send.
    expect(reqs[0]).toMatchObject({
      model: "claude-opus-5-5",
      thinking: { type: "adaptive" },
      output_config: { effort: "low" },
      fallbacks: "default",
    });
    expect(reqs[0]).not.toHaveProperty("temperature");
  });

  test("Plan my week: confirm cards gate every write", async ({ page, request }) => {
    const day = bkkDay(2);
    await scriptClaude(request, [
      {
        content: [
          {
            type: "tool_use",
            id: "tu_e1",
            name: "create_event",
            input: { title: "PW HW3 study", date: day, start: "19:00", end: "21:00" },
          },
          {
            type: "tool_use",
            id: "tu_e2",
            name: "create_event",
            input: { title: "PW skipped block", date: day, start: "09:00", end: "10:00" },
          },
          {
            type: "tool_use",
            id: "tu_t1",
            name: "create_task",
            input: { title: "PW read chapter 4", dueDate: day },
          },
        ],
      },
      text("I proposed two study blocks and a task. Confirm the ones you want."),
    ]);

    await page.goto("/");
    await page.getByRole("link", { name: "Plan my week" }).click();
    await expect(page).toHaveURL(/\/assistant\?q=Plan/);
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Plan my week");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");

    const study = page.getByRole("region", { name: "Proposed event: PW HW3 study" });
    await expect(study).toContainText("19:00–21:00");
    await expect(study.getByRole("button", { name: "Confirm" })).toBeVisible();
    await expect(study.getByRole("button", { name: "Dismiss" })).toBeVisible();

    // Nothing reaches the calendar before Confirm.
    await page.goto(`/calendar?date=${day}`);
    await expect(page.locator(".cal-item").filter({ hasText: "PW HW3 study" })).toHaveCount(0);

    await page.goto("/assistant");
    await study.getByRole("button", { name: "Confirm" }).click();
    await expect(study.getByRole("status")).toContainText("Added");
    const task = page.getByRole("region", { name: "Proposed task: PW read chapter 4" });
    await task.getByRole("button", { name: "Confirm" }).click();
    await expect(task.getByRole("status")).toContainText("Added");

    const skipped = page.getByRole("region", { name: "Proposed event: PW skipped block" });
    await skipped.getByRole("button", { name: "Dismiss" }).click();
    await expect(skipped).toContainText("Dismissed");
    await page.reload();
    await expect(skipped).toContainText("Dismissed");
    await expect(skipped.getByRole("button", { name: "Confirm" })).toHaveCount(0);

    await page.goto(`/calendar?date=${day}`);
    await expect(page.locator(".cal-item").filter({ hasText: "PW HW3 study" })).toHaveCount(1);
    await expect(page.locator(".cal-item").filter({ hasText: "PW skipped block" })).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByText("PW read chapter 4")).toBeVisible();
  });

  test("every turn is costed and the spend line shows it", async ({ page, request }) => {
    await scriptClaude(request, [text("Noted.")]);
    await page.goto("/assistant");
    await expect(page.getByText(/AI spend this month: .* of \$5\.00/)).toBeVisible();
    await send(page, "thanks");
    const rows = await dbQuery<{
      input_tokens: number;
      output_tokens: number;
      cost_micros: number;
    }>(`select input_tokens, output_tokens, cost_micros from ai_usage where user_id = $1`, [
      userId,
    ]);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.input_tokens).toBeGreaterThan(0);
      expect(r.cost_micros).toBeGreaterThan(0);
    }
    await expect(page.getByText(/AI spend this month/)).not.toContainText("$0.00 of");
  });

  test("New chat clears the thread; the next request carries no earlier turns", async ({
    page,
    request,
  }) => {
    await page.goto("/assistant");
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByText("Ask about your deadlines, calendar or notes.")).toBeVisible();
    await scriptClaude(request, [text("Fresh start.")]);
    await send(page, "hello again");
    const [req] = await claudeRequests(request);
    expect(req?.messages).toHaveLength(1);
  });

  test("a turn cut short still answers in words and leaves a valid history", async ({
    page,
    request,
  }) => {
    // 8 tool calls in a row hit max_iterations; the mock 400s if the stored history is broken.
    await scriptClaude(
      request,
      Array.from({ length: 8 }, (_, i) => toolUse(`tu_loop_${i}`, "list_tasks")),
    );
    await page.goto("/assistant");
    await send(page, "keep checking my tasks");
    const last = page.getByRole("list", { name: "Conversation" }).getByRole("listitem").last();
    await expect(last).toContainText("I stopped after several steps");
    expect(await claudeRequests(request)).toHaveLength(8);

    await scriptClaude(request, [{ content: [], stop_reason: "refusal" }]);
    await send(page, "something it refuses");
    await expect(last).toContainText("Sorry, I can't help with that one.");

    // Both stored turns are sent back: the mock accepts the history and the turn succeeds.
    await scriptClaude(request, [text("PW after refusal.")]);
    await send(page, "and now?");
    await expect(last).toContainText("PW after refusal.");
  });

  test("over the monthly cap: limit message and no API call", async ({ page, request }) => {
    await dbQuery(
      `insert into ai_usage (user_id, kind, model, cost_micros) values ($1, 'chat', 'claude-opus-5-5', $2)`,
      [userId, (E2E.aiCapUsd + 1) * 1_000_000],
    );
    try {
      await scriptClaude(request, []);
      await page.goto("/assistant");
      await expect(page.getByRole("alert").filter({ hasText: "limit reached" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
      // The cron skips the briefing for an over-cap user too.
      await runCron(request);
      expect(await claudeRequests(request)).toHaveLength(0);
    } finally {
      await dbQuery(`delete from ai_usage where user_id = $1 and cost_micros = $2`, [
        userId,
        (E2E.aiCapUsd + 1) * 1_000_000,
      ]);
    }
  });

  test("daily briefing from the cron shows on the dashboard", async ({ page, request }) => {
    await scriptClaude(request, [text("PW briefing: HW3 essay is due in 2 days.")]);
    const summary = await runCron(request);
    expect(summary.ai).toMatchObject({ ok: 1 });
    await page.goto("/");
    const card = page.getByRole("region", { name: /Today's briefing/ });
    await eventually(page, () =>
      expect(card).toContainText("PW briefing: HW3 essay is due in 2 days."),
    );
  });

  test("ask my notes: a Thai note reaches the model through search_notes", async ({
    page,
    request,
  }) => {
    await dbQuery(`insert into note (user_id, title, body) values ($1, $2, $3)`, [
      userId,
      "PW โน้ตแคลคูลัส",
      "การอินทิเกรตแบบแยกส่วน ใช้สูตร uv - ∫v du",
    ]);
    await scriptClaude(request, [
      toolUse("tu_n1", "search_notes", { query: "อินทิเกรต" }),
      text("ในโน้ตของคุณ: ใช้สูตร uv - ∫v du"),
    ]);
    await page.goto("/assistant");
    await send(page, "สรุปโน้ตเรื่องอินทิเกรตให้หน่อย");
    const reqs = await claudeRequests(request);
    expect(toolResults(reqs[1] as { messages: { content: unknown }[] })).toContain(
      "การอินทิเกรตแบบแยกส่วน",
    );
    await expect(
      page.getByRole("list", { name: "Conversation" }).getByRole("listitem").last(),
    ).toContainText("uv - ∫v du");
  });
});
