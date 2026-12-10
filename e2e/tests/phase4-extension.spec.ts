import { fileURLToPath } from "node:url";
import { type BrowserContext, test as base, chromium, expect } from "@playwright/test";
import { E2E } from "../support/env";
import { dbQuery, loginWithMcv, runCron } from "../support/helpers";

// The extension APIs the tests call inside the service worker.
declare const chrome: {
  action: { getBadgeText(details: object): Promise<string> };
  storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
};

// Phase 4 (first piece): the real CEDT Hub extension, loaded into Chromium, pairs with the hub in
// one click and keeps the Intern Portal session synced with no copy-pasting.
const EXTENSION = fileURLToPath(new URL("../../apps/extension", import.meta.url));

// Better Auth allows 3 sign-ins per IP per 10 s; each test logs in, so each gets its own IP.
let contexts = 0;

const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium", // new headless mode supports extensions
      baseURL: E2E.baseURL,
      timezoneId: "Asia/Bangkok",
      extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${141 + (contexts++ % 50)}` },
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker");
    await use(new URL(worker.url()).host);
  },
});

test.describe.configure({ mode: "serial" });

const popup = async (context: BrowserContext, id: string) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/popup.html`);
  return page;
};

/** Popup: Connect to the test hub, then Allow on the hub's pairing page. */
async function pair(context: BrowserContext, id: string) {
  const pop = await popup(context, id);
  await pop.locator("#hub").selectOption("custom");
  await pop.locator("#hub-custom").fill(E2E.baseURL);
  const [pairTab] = await Promise.all([
    context.waitForEvent("page"),
    pop.locator("#connect").click(),
  ]);
  await pairTab.waitForLoadState();
  await expect(pairTab).toHaveURL(/\/extension\/connect\?state=/);
  const allow = pairTab.getByRole("button", { name: "Allow" });
  await expect(allow).toBeEnabled();
  await allow.click();
  await expect(pairTab.getByRole("status")).toContainText("Connected.");
  return pairTab;
}

test("Phase 4 · extension: one-click pairing, automatic sync, login prompt, revoke", async ({
  context,
  extensionId,
}) => {
  // Logged into the hub in this browser.
  const hub = await context.newPage();
  await loginWithMcv(hub);

  // 1. Popup: point it at the mock portal, then Connect to the test hub.
  let pop = await popup(context, extensionId);
  await pop.locator("summary").click();
  await pop.locator("#portal").fill(E2E.internURL);
  await pop.locator("#save-portal").click();

  // 2. Hub pairing page: the extension is detected; one click on Allow.
  const pairTab = await pair(context, extensionId);
  // The token never appears on the page.
  expect(await pairTab.content()).not.toContain("cedtx_");

  // 3. Logging in to the Intern Portal (a cookie appears) syncs the hub by itself.
  await context.addCookies([{ name: "cedt_session", value: "good", url: E2E.internURL }]);
  await expect
    .poll(
      async () => (await dbQuery<{ n: number }>("select count(*)::int as n from internship"))[0]?.n,
      {
        timeout: 20_000,
      },
    )
    .toBe(3);
  const [cred] = await dbQuery<{ label: string; secret: string }>(
    `select label, secret from connector_credential where source = 'intern'`,
  );
  expect(cred?.label).toContain("browser extension");
  expect(cred?.secret.startsWith("v1.")).toBe(true);

  pop = await popup(context, extensionId); // like clicking the icon again
  await expect(pop.locator("#who")).toContainText("as Test Student");
  await expect(pop.locator("#intern-status")).toContainText("3 openings");

  // 4. Settings lists the browser, and the hub shows the openings.
  await hub.goto("/settings");
  const card = hub.locator("section#extension");
  await expect(card).toContainText("Chrome");
  await expect(card).toContainText("last update");
  await hub.goto("/internships");
  await expect(hub.locator(".internship")).toHaveCount(3);

  // 5. Logged out of the portal (session no longer valid): the popup asks to log in.
  await context.addCookies([{ name: "cedt_session", value: "expired", url: E2E.internURL }]);
  pop = await popup(context, extensionId); // like clicking the icon again
  await expect(pop.locator("#intern-status")).toContainText("Log in to the Intern Portal", {
    timeout: 15_000,
  });
  await expect(pop.getByRole("button", { name: "Open Intern Portal" })).toBeVisible();

  // 6. Disconnecting the browser in Settings: the extension notices and asks to connect again.
  await hub.goto("/settings");
  await card.getByRole("button", { name: "Disconnect" }).click();
  await expect(card).toContainText("Install it, click its icon");
  pop = await popup(context, extensionId); // like clicking the icon again
  await pop.locator("#sync").click();
  await expect(pop.locator("#unpaired")).toBeVisible();
  await expect(pop.locator("#unpaired p")).toContainText("disconnected in CEDT Hub");
});

test("Phase 4 · Grader in-progress tasks, ingest API errors, popup platforms and badge, disconnect", async ({
  context,
  extensionId,
  request,
}) => {
  // A clean Grader for this test (also on a retry), with one problem started but unsolved.
  await dbQuery(`delete from connector_credential where source = 'grader'`);
  await dbQuery(`delete from grader_problem`);
  await dbQuery(`delete from task where source = 'grader'`);
  // No browsers paired from earlier runs, and no ingest throttle left over.
  await dbQuery(`delete from extension_token`);
  await dbQuery(`delete from sync_state where source in ('talent', 'nisitez')`);
  const solve = (best: number) =>
    request.patch(`${E2E.graderURL}/__test/problems/102`, {
      data: { best_score: best, last_score: best },
    });
  expect((await solve(40)).ok()).toBe(true);

  const hub = await context.newPage();
  await loginWithMcv(hub);

  // Advanced: an address the manifest does not grant is refused; localhost is accepted.
  let pop = await popup(context, extensionId);
  await pop.locator("summary").click();
  await pop.getByLabel("Talent Journey address").fill("https://evil.example");
  await pop.locator("#save-portal").click();
  await expect(pop.locator("#advanced-error")).toContainText("is not allowed");
  await pop.getByLabel("Talent Journey address").fill(E2E.talentURL);
  await pop.locator("#save-portal").click();
  await expect(pop.locator("#advanced-error")).toHaveText("");
  await pair(context, extensionId);

  // MV3 may restart the worker when idle; always talk to the current one.
  const sw = async () =>
    context.serviceWorkers().at(-1) ?? (await context.waitForEvent("serviceworker"));
  const token = String(
    await (await sw()).evaluate(async () => (await chrome.storage.local.get("token")).token),
  );
  expect(token.startsWith("cedtx_")).toBe(true);
  const status = async () =>
    (
      await request.get("/api/extension/status", { headers: { authorization: `Bearer ${token}` } })
    ).json() as Promise<{
      pendingTasks: number;
      connectors: Record<
        string,
        { lastSyncedAt: string | null; items: number; loggedOut: boolean }
      >;
    }>;
  const badge = async () => (await sw()).evaluate(() => chrome.action.getBadgeText({}));
  const badgeFor = (n: number) => (n ? `${Math.min(n, 99)}${n > 99 ? "+" : ""}` : "");

  // T5: connecting the Grader turns the started problem into a task; untouched ones never do.
  await hub.goto("/settings");
  const grader = hub.locator("section#grader");
  await grader.getByLabel("Grader login").fill(E2E.mockGrader.login);
  await grader.getByLabel("Grader password").fill(E2E.mockGrader.phrase);
  await grader.getByRole("button", { name: "Connect Grader" }).click();
  await expect(grader).toContainText("3 problems, 1 solved.");
  await hub.goto("/");
  const noDeadline = hub
    .locator("section")
    .filter({ has: hub.getByRole("heading", { name: /^No deadline/ }) });
  const started = noDeadline.getByRole("checkbox", {
    name: 'Mark "01_Loop_23 (best 40/100)" as done',
  });
  await expect(started).toBeVisible();
  await expect(noDeadline.getByRole("link", { name: "01_Loop_23 (best 40/100)" })).toHaveAttribute(
    "href",
    "https://cedt-grader.nattee.net/submissions/direct_edit_problem/102",
  );
  await expect(noDeadline.getByText(/02_Func_01|00_Intro_11/)).toHaveCount(0);

  // T7 (badge): the badge shows the hub's open-task count after a sync.
  const before = (await status()).pendingTasks;
  expect(before).toBeGreaterThan(0);
  pop = await popup(context, extensionId);
  await pop.locator("#sync").click();
  await expect.poll(badge).toBe(badgeFor(before));

  // T6: ingest errors, in the order the hub checks them.
  const ingest = (connector: string, body: unknown, auth = `Bearer ${token}`) =>
    request.post(`/api/ingest/${connector}`, {
      headers: { authorization: auth, "content-type": "application/json" },
      data: typeof body === "string" ? body : JSON.stringify(body),
    });
  expect((await ingest("talent", { loggedIn: false }, "")).status()).toBe(401);
  expect((await ingest("talent", { loggedIn: false }, "Bearer cedtx_not-a-token")).status()).toBe(
    401,
  );
  expect((await ingest("nope", { loggedIn: false })).status()).toBe(404);
  const big = JSON.stringify({ loggedIn: true, data: { x: "x".repeat(300 * 1024) } });
  expect((await ingest("talent", big)).status()).toBe(413);
  expect((await ingest("talent", "{not json")).status()).toBe(400);
  expect((await ingest("talent", { loggedIn: false, cookie: "sid=1" })).status()).toBe(400);
  const ok = await ingest("talent", { loggedIn: false });
  expect(ok.status()).toBe(200);
  expect(await ok.json()).toEqual({ status: "logged-out", items: 0 });
  expect((await ingest("talent", { loggedIn: false })).status()).toBe(429);

  // T7 (popup): one row per platform with its state, a hint and an Open button.
  pop = await popup(context, extensionId);
  const rows = pop.getByRole("list", { name: "Platforms" }).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  const talent = rows.filter({ hasText: "Talent Journey" });
  await expect(talent).toContainText("Not synced yet");
  await expect(talent).toContainText("Log in to Talent Journey to sync.");
  const nisitez = rows.filter({ hasText: "Nisitez" });
  await expect(nisitez).toContainText("Not synced yet");
  await expect(nisitez.locator(".hint")).toHaveCount(0);
  // No portal cookie in this browser: the Intern row asks to log in.
  await expect(rows.filter({ hasText: "Intern Portal" })).toContainText(
    "Log in to the Intern Portal",
  );
  const [opened] = await Promise.all([
    context.waitForEvent("page"),
    talent.getByRole("button", { name: "Open Talent Journey" }).click(),
  ]);
  await expect(opened).toHaveURL(`${E2E.talentURL}/score-requests`);
  await opened.close();

  // Data older than 3 days asks for a visit.
  await dbQuery(
    `update sync_state set last_synced_at = now() - interval '4 days', last_error = null
     where source = 'talent'`,
  );
  pop = await popup(context, extensionId);
  const stale = pop
    .getByRole("list", { name: "Platforms" })
    .getByRole("listitem")
    .filter({ hasText: "Talent Journey" });
  await expect(stale).toContainText("synced 4 d ago · 0 items");
  await expect(stale).toContainText("Not synced in 3 days. Open it to refresh.");

  // T5: once the problem scores 100, the next sync removes its task (and the badge follows).
  expect((await solve(100)).ok()).toBe(true);
  await runCron(request);
  await hub.goto("/");
  await expect(started).toHaveCount(0);
  const after = (await status()).pendingTasks;
  expect(after).toBeLessThan(before);
  await pop.locator("#sync").click();
  await expect.poll(badge).toBe(badgeFor(after));

  // T8: disconnecting in Settings: ingest gets 401 and writes nothing; the extension unpairs.
  const [stateBefore] = await dbQuery<{ updated_at: Date }>(
    `select updated_at from sync_state where source = 'talent'`,
  );
  await hub.goto("/settings");
  await hub.locator("section#extension").getByRole("button", { name: "Disconnect" }).click();
  await expect(hub.locator("section#extension")).toContainText("Install it, click its icon");
  expect((await ingest("talent", { loggedIn: false })).status()).toBe(401);
  const [stateAfter] = await dbQuery<{ updated_at: Date }>(
    `select updated_at from sync_state where source = 'talent'`,
  );
  expect(stateAfter?.updated_at).toEqual(stateBefore?.updated_at);
  pop = await popup(context, extensionId);
  await pop.locator("#sync").click();
  await expect(pop.locator("#unpaired")).toBeVisible();
  await expect.poll(badge).toBe("");

  // Leave the Grader as the other specs expect it.
  expect((await solve(40)).ok()).toBe(true);
  await dbQuery(`delete from connector_credential where source = 'grader'`);
  await dbQuery(`delete from grader_problem`);
  await dbQuery(`delete from task where source = 'grader'`);
});

test("Phase 4 · Talent: draft task, score card, status alert, logged out, recruiting clubs", async ({
  context,
  extensionId,
  request,
}) => {
  // A clean Talent state for this test (also on a retry).
  await dbQuery(`delete from extension_token`);
  await dbQuery(`delete from sync_state where source = 'talent'`);
  await dbQuery(`delete from talent_score_request`);
  await dbQuery(`delete from task where source = 'talent'`);
  await dbQuery(`delete from app_state where key like 'seen:talent:%' or key like 'talent.term:%'`);
  expect((await request.post(`${E2E.talentURL}/__test/reset`)).ok()).toBe(true);
  await runCron(request); // no recruiting clubs left from an earlier run
  // The hub accepts one ingest per minute; let the next one through at once.
  const unthrottle = () =>
    dbQuery(
      `update sync_state set started_at = now() - interval '2 minutes' where source = 'talent'`,
    );
  const requestsInDb = async () =>
    (
      await dbQuery<{ id: number; step: number }>(
        `select id, step from talent_score_request order by id`,
      )
    ).map((r) => `${r.id}:${r.step}`);

  const hub = await context.newPage();
  await loginWithMcv(hub);
  let pop = await popup(context, extensionId);
  await pop.locator("summary").click();
  await pop.getByLabel("Talent Journey address").fill(E2E.talentURL);
  await pop.locator("#save-portal").click();
  await expect(pop.locator("#advanced-error")).toHaveText("");
  await pair(context, extensionId);

  // Record what the worker sends to the hub (privacy check below).
  const sw = async () =>
    context.serviceWorkers().at(-1) ?? (await context.waitForEvent("serviceworker"));
  await (await sw()).evaluate(() => {
    const g = globalThis as unknown as { fetch: typeof fetch; __ingestBodies?: string[] };
    const original = g.fetch;
    g.__ingestBodies = [];
    g.fetch = (input, init) => {
      if (String(input).includes("/api/ingest/")) g.__ingestBodies?.push(String(init?.body));
      return original(input, init);
    };
  });

  // T3: logged in to Talent, visiting /score-requests syncs the requests (steps 0-4).
  await context.addCookies([{ name: "mock_talent_session", value: "ok", url: E2E.talentURL }]);
  const talentTab = await context.newPage();
  await talentTab.goto(`${E2E.talentURL}/score-requests`);
  await expect
    .poll(requestsInDb, { timeout: 20_000 })
    .toEqual(["101:0", "102:1", "103:2", "104:3", "105:4", "106:4"]);

  // Privacy: the body has the allowlisted fields only, never the session or private fields.
  const bodies = await (await sw()).evaluate(
    () => (globalThis as unknown as { __ingestBodies?: string[] }).__ingestBodies ?? [],
  );
  expect(bodies.length).toBeGreaterThan(0);
  for (const body of bodies) {
    for (const banned of [
      "accessToken",
      "mock-talent-bearer",
      "Authorization",
      "cookie",
      "mock_talent_session",
      "studentId",
      "6900000000",
      "Test Student",
      "profilePictureUrl",
      "MOCK-PRIVATE",
      "Mock Society",
    ])
      expect(body).not.toContain(banned);
  }

  // The badge refreshes after an ingest: it shows the hub's open tasks, the draft included.
  const token = String(
    await (await sw()).evaluate(async () => (await chrome.storage.local.get("token")).token),
  );
  const pending = async () =>
    (
      (await (
        await request.get("/api/extension/status", {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json()) as { pendingTasks: number }
    ).pendingTasks;
  const badge = async () => (await sw()).evaluate(() => chrome.action.getBadgeText({}));
  const withDraft = await pending();
  await expect.poll(badge).toBe(String(withDraft));

  // Exactly one task, for the draft, linking to the score-requests page.
  await hub.goto("/");
  const talentTasks = hub.locator("li.task").filter({ hasText: "Submit score request" });
  await expect(talentTasks).toHaveCount(1);
  const noDeadline = hub
    .locator("section")
    .filter({ has: hub.getByRole("heading", { name: /^No deadline/ }) });
  await expect(
    noDeadline.getByRole("link", { name: "Submit score request: Mock beach cleanup" }),
  ).toHaveAttribute("href", "https://talent.cedt.community/score-requests");
  // Points are the done requests only (8 + 4); the cancelled one counts nowhere.
  const score = hub.getByRole("region", { name: "Talent score" });
  await expect(score).toContainText("2569/2");
  await expect(score).toContainText("12 points this term");
  await expect(score).toContainText("2 under review · 1 draft");
  await expect(hub.getByText("Cancelled mock event")).toHaveCount(0);
  // The first sync is not a status change.
  await expect(hub.getByRole("region", { name: "Talent updates" })).toHaveCount(0);

  // The draft is submitted (step 1 -> 2): the task goes and an alert shows until seen.
  expect(
    (await request.patch(`${E2E.talentURL}/__test/score-requests/102`, { data: { step: 2 } })).ok(),
  ).toBe(true);
  await unthrottle();
  await talentTab.reload();
  await expect.poll(requestsInDb, { timeout: 20_000 }).toContain("102:2");
  await expect.poll(badge).toBe(String(withDraft - 1 || ""));
  await hub.goto("/");
  await expect(talentTasks).toHaveCount(0);
  const updates = hub.getByRole("region", { name: "Talent updates" });
  await expect(updates).toContainText("Mock beach cleanup");
  await expect(updates).toContainText("Under review");
  await expect(score).toContainText("3 under review");
  await updates.getByRole("button", { name: "Mark Talent updates as seen" }).click();
  await expect(updates).toHaveCount(0);
  await hub.reload();
  await expect(hub.getByRole("region", { name: "Talent updates" })).toHaveCount(0);

  // Logged out of Talent: the hub records it, keeps every row, and the popup asks to log in.
  await context.clearCookies({ name: "mock_talent_session" });
  await unthrottle();
  await talentTab.reload();
  await expect
    .poll(
      async () =>
        (
          await dbQuery<{ e: string | null }>(
            `select last_error as e from sync_state where source = 'talent'`,
          )
        )[0]?.e,
      { timeout: 20_000 },
    )
    .toBe("logged-out");
  expect(await requestsInDb()).toHaveLength(6);
  pop = await popup(context, extensionId);
  await expect(
    pop.getByRole("list", { name: "Platforms" }).getByRole("listitem").filter({
      hasText: "Talent Journey",
    }),
  ).toContainText("Log in to Talent Journey to sync.");
  await hub.goto("/");
  await expect(score).toContainText("12 points this term");

  // T4: recruiting clubs from the public feed show after the cron sync; none, no card.
  await hub.goto("/");
  await expect(hub.getByRole("region", { name: "Clubs recruiting" })).toHaveCount(0);
  expect(
    (
      await request.put(`${E2E.talentURL}/__test/clubs`, {
        data: [
          {
            name: "Mock Robotics Club",
            url: "https://example.com/robotics",
            description: "Builds",
          },
          { name: "Mock Chess Club", url: "javascript:alert(1)" },
        ],
      })
    ).ok(),
  ).toBe(true);
  await runCron(request);
  await hub.goto("/");
  const clubs = hub.getByRole("region", { name: "Clubs recruiting" });
  await expect(clubs.getByRole("link", { name: /Mock Robotics Club/ })).toHaveAttribute(
    "href",
    "https://example.com/robotics",
  );
  await expect(clubs).toContainText("Builds");
  // A javascript: link never reaches an href.
  await expect(clubs.getByRole("link", { name: /Mock Chess Club/ })).toHaveAttribute(
    "href",
    "https://talent.cedt.community/",
  );

  // Leave Talent as the other specs expect it.
  expect((await request.post(`${E2E.talentURL}/__test/reset`)).ok()).toBe(true);
  await runCron(request);
  await dbQuery(`delete from talent_score_request`);
  await dbQuery(`delete from task where source = 'talent'`);
  await dbQuery(`delete from sync_state where source = 'talent'`);
});

test("the pairing page refuses to run without a state from the extension", async ({ context }) => {
  const page = await context.newPage();
  await loginWithMcv(page);
  await page.goto("/extension/connect");
  await expect(page.getByText("Open this page from the extension")).toBeVisible();
});
