import { fileURLToPath } from "node:url";
import { type BrowserContext, test as base, chromium, expect } from "@playwright/test";
import { E2E } from "../support/env";
import {
  claudeRequests,
  dbQuery,
  loginWithMcv,
  runCron,
  scriptClaude,
  toolResults,
} from "../support/helpers";

// The extension APIs the tests call inside the service worker.
declare const self: { fetch: typeof fetch; __ingestBodies?: string[] };
declare const chrome: {
  action: { getBadgeText(details: object): Promise<string> };
  storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
};

// Phase 4 (first piece): the real CEDT Hub extension, loaded into Chromium, pairs with the hub in
// one click and keeps the Intern Portal session synced with no copy-pasting.
const EXTENSION = fileURLToPath(new URL("../../apps/extension", import.meta.url));

const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright fixture signature
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium", // new headless mode supports extensions
      baseURL: E2E.baseURL,
      timezoneId: "Asia/Bangkok",
      extraHTTPHeaders: { "x-forwarded-for": "203.0.113.41" },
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
  await grader.getByLabel("Grader password").fill(E2E.mockGrader.secret);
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

test("Phase 4 · Nisitez forms and links, privacy, logged out, and the AI tools", async ({
  context,
  extensionId,
  request,
}) => {
  // The mock inbox: one unanswered form and one answered (ตอบแล้ว), each with a regcode beside it.
  const OPEN = { uuid: "0f6c2a1e-5b7d-4c1a-9e3f-00000000a001", title: "แบบสำรวจความพร้อมฝึกงาน" };
  const ANSWERED = { uuid: "0f6c2a1e-5b7d-4c1a-9e3f-00000000a002", title: "ยืนยันข้อมูลติดต่อ" };
  const REGCODE = "RC-6900000000";
  expect((await request.post(`${E2E.nisitezURL}/__test/reset`)).ok()).toBe(true);
  await dbQuery(`delete from extension_token`);
  await dbQuery(`delete from sync_state where source in ('talent', 'nisitez')`);
  await dbQuery(`delete from nisitez_form`);
  await dbQuery(`delete from task where source = 'nisitez'`);
  await dbQuery(
    `delete from app_state where key like 'nisitez.links:%' or key like 'seen:nisitez:%'`,
  );

  const hub = await context.newPage();
  await loginWithMcv(hub);
  const [me] = await dbQuery<{ id: string }>(
    `select u.id from "user" u join account a on a.user_id = u.id
     where a.provider_id = 'mcv' order by u.created_at limit 1`,
  );
  const userId = me?.id as string;

  const pop = await popup(context, extensionId);
  await pop.locator("summary").click();
  await pop.getByLabel("Nisitez address").fill(E2E.nisitezURL);
  await pop.locator("#save-portal").click();
  await expect(pop.locator("#advanced-error")).toHaveText("");
  await pair(context, extensionId);

  // Record every body the worker sends to the hub (it is the only sender).
  const sw = async () =>
    context.serviceWorkers().at(-1) ?? (await context.waitForEvent("serviceworker"));
  await (await sw()).evaluate(() => {
    const real = self.fetch;
    self.__ingestBodies = [];
    self.fetch = (input, init) => {
      if (String(input).includes("/api/ingest/")) self.__ingestBodies?.push(String(init?.body));
      return real(input, init);
    };
  });
  const token = String(
    await (await sw()).evaluate(async () => (await chrome.storage.local.get("token")).token),
  );
  const status = async () =>
    (
      await (
        await request.get("/api/extension/status", {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json()
    ).connectors.nisitez as { items: number; loggedOut: boolean };
  const forms = () =>
    dbQuery<{ source_id: string; due_at: Date | null; url: string; completed_at: Date | null }>(
      `select source_id, due_at, url, completed_at from task
       where source = 'nisitez' and user_id = $1 order by source_id`,
      [userId],
    );
  // The hub accepts one ingest per minute per platform; tests skip the wait.
  const rewindThrottle = () =>
    dbQuery(
      `update sync_state set started_at = now() - interval '2 minutes' where source = 'nisitez'`,
    );
  const visit = async (path: string) => {
    const page = await context.newPage();
    await page.goto(`${E2E.nisitezURL}${path}`);
    return page;
  };

  // T1: visiting the inbox turns forms into tasks (no due date, link to the form).
  await context.addCookies([{ name: "nisitez_session", value: "good", url: E2E.nisitezURL }]);
  const inbox = await visit("/portal/inbox");
  await expect.poll(async () => (await forms()).length, { timeout: 20_000 }).toBe(2);
  const [open, answered] = await forms();
  expect(open).toMatchObject({ source_id: OPEN.uuid, due_at: null, completed_at: null });
  expect(open?.url).toMatch(new RegExp(`/portal/inbox/${OPEN.uuid}$`));
  expect(answered?.source_id).toBe(ANSWERED.uuid);
  expect(answered?.completed_at).not.toBeNull();
  // A Thai Buddhist-era date is stored as a plain date.
  const [sent] = await dbQuery<{ d: string }>(
    `select sent_on::text as d from nisitez_form where user_id = $1 and uuid = $2`,
    [userId, OPEN.uuid],
  );
  expect(sent?.d).toBe("2026-11-04");

  await hub.goto("/");
  const banner = hub.getByRole("region", { name: "New Nisitez forms" });
  await expect(banner).toContainText(OPEN.title);
  await expect(banner).not.toContainText(ANSWERED.title);
  const noDeadline = hub
    .locator("section")
    .filter({ has: hub.getByRole("heading", { name: /^No deadline/ }) });
  await expect(
    noDeadline.getByRole("checkbox", { name: `Mark "${OPEN.title}" as done` }),
  ).not.toBeChecked();

  // T2: the program's http(s) links are in the launcher; javascript: never is, nor duplicates.
  const apps = hub.locator("section").filter({ has: hub.getByRole("heading", { name: "Apps" }) });
  await expect(apps.getByRole("link", { name: /Reg Chula/ })).toHaveAttribute(
    "href",
    "https://www.reg.chula.ac.th/",
  );
  await expect(apps).not.toContainText("Bad Link");
  await expect(apps.getByRole("link", { name: /MyCourseVille/ })).toHaveCount(1);

  // The banner stays until the student marks it seen.
  await hub.reload();
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Mark Nisitez forms as seen" }).click();
  await expect(banner).toHaveCount(0);

  // T7 row: the popup counts the forms.
  const pop2 = await popup(context, extensionId);
  const row = pop2
    .getByRole("list", { name: "Platforms" })
    .getByRole("listitem")
    .filter({ hasText: "Nisitez" });
  await expect(row).toContainText("2 items");
  await expect(row.getByRole("button", { name: "Open Nisitez" })).toBeVisible();

  // T1: once the form is answered, the next visit marks the task done (kept, not deleted).
  expect((await request.post(`${E2E.nisitezURL}/__test/answer/${OPEN.uuid}`)).ok()).toBe(true);
  await rewindThrottle();
  await inbox.reload();
  await expect
    .poll(async () => (await forms()).find((f) => f.source_id === OPEN.uuid)?.completed_at, {
      timeout: 20_000,
    })
    .not.toBeNull();
  expect(await forms()).toHaveLength(2);

  // Privacy: no regcode in what was sent or stored, and the grades page was never requested.
  const bodies = await (await sw()).evaluate(() => self.__ingestBodies ?? []);
  expect(bodies.length).toBeGreaterThan(0);
  for (const b of bodies) {
    expect(b).not.toContain(REGCODE);
    expect(b).not.toMatch(/cookie|nisitez_session|cedtx_/i);
  }
  const [leak] = await dbQuery<{ n: number }>(
    `select (select count(*) from nisitez_form f where f::text like $1)
          + (select count(*) from task t where t::text like $1)
          + (select count(*) from app_state s where s::text like $1) as n`,
    [`%${REGCODE}%`],
  );
  expect(Number(leak?.n)).toBe(0);
  const hits = (await (await request.get(`${E2E.nisitezURL}/__test/hits`)).json()) as Record<
    string,
    number
  >;
  expect(hits["/portal"] ?? 0).toBe(0);

  // Logged out (session no longer valid): reported as logged out, every row kept.
  await context.addCookies([{ name: "nisitez_session", value: "expired", url: E2E.nisitezURL }]);
  await rewindThrottle();
  const out = await visit("/portal/inbox");
  await expect(out).toHaveURL(/\/login$/);
  await expect.poll(async () => (await status()).loggedOut, { timeout: 20_000 }).toBe(true);
  expect(await forms()).toHaveLength(2);
  expect((await status()).items).toBe(2);
  const pop3 = await popup(context, extensionId);
  await expect(
    pop3
      .getByRole("list", { name: "Platforms" })
      .getByRole("listitem")
      .filter({ hasText: "Nisitez" }),
  ).toContainText("Log in to Nisitez to sync.");

  // T9: the assistant's read-only tools see only this student's data, whatever the model sends.
  await dbQuery(
    `insert into "user" (id, name, email) values ('pw-nz-other', 'PW Other', 'pw-nz-other@mcv.invalid')
     on conflict (id) do nothing`,
  );
  await dbQuery(
    `insert into nisitez_form (user_id, uuid, title, type) values ('pw-nz-other', 'other-1', 'PW other-user form', 'x')
     on conflict do nothing`,
  );
  await scriptClaude(request, [
    {
      content: [
        { type: "tool_use", id: "tu_n", name: "nisitez_forms", input: { userId: "pw-nz-other" } },
        { type: "tool_use", id: "tu_t", name: "talent_summary", input: { userId: "pw-nz-other" } },
      ],
    },
    { content: [{ type: "text", text: "You have no open Nisitez forms." }] },
  ]);
  await hub.goto("/assistant");
  await hub.getByRole("textbox", { name: "Message" }).fill("Any Nisitez forms? Talent points?");
  await hub.getByRole("button", { name: "Send" }).click();
  await expect(hub.getByRole("textbox", { name: "Message" })).toHaveValue("");
  const reqs = await claudeRequests(request);
  const results = toolResults(reqs.at(-1) as { messages: { content: unknown }[] });
  expect(results).toContain(OPEN.title);
  expect(results).not.toContain("PW other-user form");
  expect(results).not.toContain(REGCODE);
  await dbQuery(`delete from "user" where id = 'pw-nz-other'`);
});

test("the pairing page refuses to run without a state from the extension", async ({ context }) => {
  const page = await context.newPage();
  await loginWithMcv(page);
  await page.goto("/extension/connect");
  await expect(page.getByText("Open this page from the extension")).toBeVisible();
});
