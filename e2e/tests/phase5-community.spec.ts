import { type Browser, expect, type Page, test } from "@playwright/test";
import { E2E } from "../support/env";
import { dbQuery } from "../support/helpers";

// Phase 5: profiles, public boards, reports with auto-hide, moderation, bans, AI gate (PR A),
// and notifications (PR C).
// Every user is a separate browser context with its own client IP (Better Auth allows 3
// sign-ins per IP per 10 s). Users sign in with CUNET (mock CU-SSO, synthetic IDs).
const U = E2E.community;
const email = (id: string) => `${id}@student.chula.ac.th`;
const NAMES = {
  a: "Alpha Ant",
  b: "Bravo Bee",
  c: "Charlie Cat",
  d: "Delta Dog",
  mod: "Mike Moth",
} as const;
type Who = keyof typeof NAMES;

async function signIn(browser: Browser, who: Who, ip: string) {
  const ctx = await browser.newContext({
    baseURL: E2E.baseURL,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { "x-forwarded-for": ip },
  });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByLabel("Student ID").fill(U[who]);
  await page.getByLabel("Password").fill(E2E.mockCunetLogin);
  await page.getByRole("button", { name: "Log in with CUNET" }).click();
  await expect(page.getByRole("heading", { name: `Hi, ${U[who]}` })).toBeVisible();
  return page;
}

/** Join through the API (the UI path is covered for A and B). */
async function join(page: Page, who: Who) {
  const r = await page.request.post("/api/community/profile", {
    data: { displayName: NAMES[who], accept: true },
  });
  expect(r.status()).toBe(200);
}

/** No other user's email, student ID or user.name (= the student ID for CUNET users). */
function expectNoPii(body: string, others: Who[]) {
  for (const o of others) {
    expect(body).not.toContain(U[o]);
    expect(body).not.toContain(email(U[o]));
  }
}

test.describe
  .serial("Phase 5 · Community", () => {
    const pages = {} as Record<Who, Page>;
    let postUrl = "";
    let postId = "";
    let commentId = "";

    test.beforeAll(async ({ browser }) => {
      const order: Who[] = ["a", "b", "c", "d", "mod"];
      for (const [i, who] of order.entries()) {
        pages[who] = await signIn(browser, who, `203.0.113.${171 + i}`);
      }
    });
    test.afterAll(async () => {
      for (const p of Object.values(pages)) await p.context().close();
    });

    test("S1: a first visit forces a display name and the rules", async () => {
      const { a, b } = pages;
      await b.goto("/community");
      await expect(b).toHaveURL(/\/community\/welcome$/);
      await expect(b.getByRole("link", { name: "Community" })).toBeVisible(); // nav
      await b.getByLabel("Display name").fill(NAMES.b);
      await b.getByLabel("I accept the community rules").check();
      await b.getByRole("button", { name: "Join community" }).click();
      await expect(b).toHaveURL(/\/community$/);

      await a.goto("/community/general");
      await expect(a).toHaveURL(/\/community\/welcome$/);
      const joinButton = a.getByRole("button", { name: "Join community" });
      await expect(joinButton).toBeDisabled();
      // Unticked rules: a direct POST is refused and creates nothing.
      const direct = await a.request.post("/api/community/profile", {
        data: { displayName: "Sneaky Name", accept: false },
      });
      expect(direct.status()).toBe(400);
      await a.getByLabel("I accept the community rules").check();
      for (const bad of ["6900000010", "a@x.com"]) {
        await a.getByLabel("Display name").fill(bad);
        await joinButton.click();
        await expect(a.getByRole("form", { name: "Join community" }).getByRole("alert")).toHaveText(
          "Display names can't look like a student ID or email.",
        );
      }
      await a.getByLabel("Display name").fill(NAMES.b.toUpperCase());
      await joinButton.click();
      await expect(a.getByRole("form", { name: "Join community" }).getByRole("alert")).toHaveText(
        "That name is taken.",
      );
      const none = await dbQuery(
        `select 1 from profile p join "user" u on u.id = p.user_id where u.email = $1`,
        [email(U.a)],
      );
      expect(none).toHaveLength(0);

      await a.getByLabel("Display name").fill(NAMES.a);
      await joinButton.click();
      await expect(a).toHaveURL(/\/community$/);
      for (const board of ["General", "Courses", "Internships", "Help"]) {
        await expect(
          a.getByRole("list").getByRole("link", { name: board, exact: true }),
        ).toBeVisible();
      }
      for (const who of ["c", "d", "mod"] as const) await join(pages[who], who);
    });

    test("S2: post, comment, edit, delete, sanitizing, limits, and no PII", async () => {
      const { a, b } = pages;
      await a.goto("/community/general");
      await a.getByRole("textbox", { name: "Title" }).fill("Hello from A");
      await a.getByRole("textbox", { name: "Body" }).fill("First post");
      await a.getByRole("button", { name: "Post", exact: true }).click();
      await expect(a.getByRole("heading", { name: "Hello from A" })).toBeVisible();
      postUrl = new URL(a.url()).pathname;
      postId = postUrl.split("/").at(-1) as string;

      await b.goto(postUrl);
      await b.getByRole("textbox", { name: "Body" }).fill("Nice one");
      await b.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(b.getByRole("listitem", { name: `Comment by ${NAMES.b}` })).toBeVisible();
      [{ id: commentId }] = (await dbQuery<{ id: string }>(
        `select id from comment where body = 'Nice one'`,
      )) as [{ id: string }];

      await a.reload();
      await expect(a.getByRole("listitem", { name: `Comment by ${NAMES.b}` })).toContainText(
        "Nice one",
      );

      // No PII: page HTML (with its inline RSC payload), the RSC response and the API JSON.
      expectNoPii(await a.content(), ["b"]);
      expectNoPii(await b.content(), ["a"]);
      expectNoPii(await (await a.request.get(postUrl, { headers: { RSC: "1" } })).text(), ["b"]);
      for (const [p, other] of [
        [a, "b"],
        [b, "a"],
      ] as const) {
        const api = await p.request.get(`/api/community/posts/${postId}`);
        expect(api.ok()).toBe(true);
        const json = await api.text();
        expect(json).toContain(NAMES[other]);
        expectNoPii(json, [other]);
      }

      // Only the author edits or deletes.
      await expect(b.getByRole("button", { name: "Edit post" })).toHaveCount(0);
      await expect(b.getByRole("button", { name: "Delete post" })).toHaveCount(0);
      expect(
        (
          await b.request.patch(`/api/community/posts/${postId}`, {
            data: { title: "x", body: "y" },
          })
        ).status(),
      ).toBe(404);
      expect((await b.request.delete(`/api/community/posts/${postId}`)).status()).toBe(404);

      await a.getByRole("button", { name: "Edit post" }).click();
      await a
        .getByRole("form", { name: "Edit post" })
        .getByLabel("Body")
        .fill("First post, updated");
      await a.getByRole("button", { name: "Save" }).click();
      await expect(a.getByRole("article")).toContainText("First post, updated");
      await expect(a.getByRole("article").locator(".meta")).toContainText("edited");

      // Unsafe markdown: no script element, no javascript: link, no image.
      await b
        .getByRole("textbox", { name: "Body" })
        .fill(
          "<script>window.pwned = 1</script> [x](javascript:alert(1)) ![p](https://tracker.example/p.png)",
        );
      await b.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(b.getByRole("listitem", { name: `Comment by ${NAMES.b}` })).toHaveCount(2);
      await a.reload();
      await expect(a.locator(".markdown script")).toHaveCount(0);
      await expect(a.locator('a[href^="javascript:" i]')).toHaveCount(0);
      await expect(a.locator(".markdown img")).toHaveCount(0);
      expect(await a.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();

      // Size caps, past the textarea's maxLength.
      const overfill = async (p: Page, n: number) => {
        const box = p.getByRole("textbox", { name: "Body" });
        await box.evaluate((el) => el.removeAttribute("maxlength"));
        await box.fill("x".repeat(n));
      };
      await overfill(b, 4_001);
      await b.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(b.getByRole("status").filter({ hasText: "at most 4,000" })).toBeVisible();
      await a.goto("/community/general");
      await a.getByRole("textbox", { name: "Title" }).fill("Too long");
      await overfill(a, 10_001);
      await a.getByRole("button", { name: "Post", exact: true }).click();
      await expect(a.getByRole("status").filter({ hasText: "at most 10,000" })).toBeVisible();

      // Author delete: the body is gone, a placeholder keeps the thread.
      const r = await a.request.post("/api/community/posts", {
        data: { board: "general", title: "Short-lived", body: "secret body" },
      });
      const { id: tempId } = (await r.json()) as { id: string };
      await b.request.post(`/api/community/posts/${tempId}/comments`, { data: { body: "reply" } });
      await a.goto(`/community/general/${tempId}`);
      a.once("dialog", (d) => d.accept());
      await a.getByRole("button", { name: "Delete post" }).click();
      await expect(a).toHaveURL(/\/community\/general$/);
      await a.goto(`/community/general/${tempId}`);
      await expect(a.getByRole("heading", { name: "[deleted]" })).toBeVisible();
      await expect(a.getByText("secret body")).toHaveCount(0);
      await expect(a.getByRole("listitem", { name: `Comment by ${NAMES.b}` })).toContainText(
        "reply",
      );
    });

    async function reportComment(p: Page) {
      await p.goto(postUrl);
      const item = p.getByRole("listitem", { name: `Comment by ${NAMES.b}` }).first();
      await item.locator(`summary[aria-label="Report comment by ${NAMES.b}"]`).click();
      await item.getByLabel("Reason").selectOption("harassment");
      await item.getByRole("button", { name: "Send report" }).click();
      await expect(item.getByRole("status")).toHaveText("Reported. Thanks.");
    }

    test("S3: three reporters hide a comment; a moderator restores it", async () => {
      const { a, b, c, d, mod } = pages;
      const nice = (p: Page) => p.getByRole("listitem", { name: `Comment by ${NAMES.b}` }).first();
      await reportComment(a);
      // A second report from A is a no-op and doesn't count.
      const again = await a.request.post("/api/community/reports", {
        data: { targetType: "comment", targetId: commentId, reason: "spam" },
      });
      expect(again.status()).toBe(200);
      await reportComment(c);
      await c.reload();
      await expect(nice(c)).toContainText("Nice one"); // 2 distinct reporters: still visible

      await reportComment(d);
      await c.reload();
      await expect(c.getByText("Nice one")).toHaveCount(0);
      await b.goto(postUrl);
      await expect(nice(b)).toContainText("Hidden after reports, pending review.");
      await mod.goto(postUrl);
      await expect(nice(mod)).toContainText("Nice one");

      expect((await a.goto("/community/moderation"))?.status()).toBe(404);

      await mod.goto("/community/moderation");
      const row = mod.getByRole("listitem", { name: `Reported comment by ${NAMES.b}` });
      await expect(row).toContainText("3 reports");
      await expect(row).toContainText("HIDDEN");
      await expect(row).toContainText("Harassment ×3");
      // Reporters are never shown, and the author only by display name.
      const html = await mod.content();
      for (const who of ["a", "c", "d"] as const) expect(html).not.toContain(NAMES[who]);
      expectNoPii(html, ["a", "b", "c", "d"]);

      await row.getByRole("button", { name: `Restore comment by ${NAMES.b}` }).click();
      await expect(row).toHaveCount(0);
      await c.reload();
      await expect(nice(c)).toContainText("Nice one");
      const reports = await dbQuery<{ resolved_at: Date | null; action: string | null }>(
        `select resolved_at, action from report where target_id = $1`,
        [commentId],
      );
      expect(reports).toHaveLength(3);
      for (const r of reports) expect(r).toMatchObject({ action: "restore" });
      for (const r of reports) expect(r.resolved_at).not.toBeNull();
    });

    test("S4: a banned user reads but can't write; unban restores writing", async () => {
      const { a, b, mod } = pages;
      const r = await b.request.post("/api/community/posts", {
        data: { board: "general", title: "Bravo post", body: "hello" },
      });
      const { id: bPost } = (await r.json()) as { id: string };
      await a.request.post("/api/community/reports", {
        data: { targetType: "post", targetId: bPost, reason: "spam" },
      });
      await mod.goto("/community/moderation");
      const row = mod.getByRole("listitem", { name: `Reported post by ${NAMES.b}` });
      await row.getByRole("button", { name: `Ban ${NAMES.b}` }).click();
      await expect(row).toContainText("Banned");

      await b.goto("/community/general");
      await expect(b.getByText("Hello from A")).toBeVisible();
      await expect(
        b.getByText("Your account can't post right now. You can still read."),
      ).toBeVisible();
      await expect(b.getByRole("button", { name: "Post", exact: true })).toBeDisabled();
      await b.goto(postUrl);
      await expect(b.getByRole("button", { name: "Comment", exact: true })).toBeDisabled();

      const count = async () =>
        (
          await dbQuery<{ n: number }>(
            `select (select count(*) from post p join "user" u on u.id = p.author_id where u.email = $1)
                  + (select count(*) from comment c join "user" u on u.id = c.author_id where u.email = $1) as n`,
            [email(U.b)],
          )
        )[0]?.n;
      const before = await count();
      const post = await b.request.post("/api/community/posts", {
        data: { board: "general", title: "Banned", body: "x" },
      });
      expect(post.status()).toBe(403);
      const comment = await b.request.post(`/api/community/posts/${postId}/comments`, {
        data: { body: "x" },
      });
      expect(comment.status()).toBe(403);
      expect(await count()).toBe(before);

      await mod.goto("/community/moderation");
      await mod
        .getByRole("region", { name: "Banned" })
        .getByRole("button", { name: `Unban ${NAMES.b}` })
        .click();
      await expect(mod.getByRole("region", { name: "Banned" })).toContainText("Nobody is banned.");
      const back = await b.request.post("/api/community/posts", {
        data: { board: "general", title: "Back again", body: "x" },
      });
      expect(back.status()).toBe(200);
    });

    test("S7: replies and moderation results ring the bell; reading clears it", async () => {
      const { a, b, mod } = pages;
      const bell = (p: Page, n = 0) =>
        p.getByRole("link", {
          name: n ? `Notifications, ${n} unread` : "Notifications",
          exact: true,
        });
      // The auto-hide in S3 told the moderator.
      await mod.goto("/notifications");
      await expect(
        mod.getByRole("listitem", { name: "Unread: A comment was hidden after reports" }),
      ).toBeVisible();

      // Start from zero (S2-S4 left replies and a restore behind).
      for (const p of [a, b]) {
        expect((await p.request.post("/api/community/notifications", { data: {} })).status()).toBe(
          200,
        );
      }
      await a.goto(postUrl);
      await expect(bell(a)).toBeVisible();
      // Replying to your own post doesn't notify you.
      await a.request.post(`/api/community/posts/${postId}/comments`, {
        data: { body: "my own note" },
      });
      for (const body of ["First reply", "Second reply"]) {
        const r = await b.request.post(`/api/community/posts/${postId}/comments`, {
          data: { body },
        });
        expect(r.status()).toBe(200);
      }
      await a.reload();
      await expect(bell(a, 2)).toBeVisible();

      await bell(a, 2).click();
      await expect(a).toHaveURL(/\/notifications$/);
      const text = `${NAMES.b} replied to your post “Hello from A”`;
      const unread = a.getByRole("listitem", { name: `Unread: ${text}` });
      await expect(unread).toHaveCount(2);
      expectNoPii(await a.content(), ["b"]);
      const api = await (await a.request.get("/api/community/notifications")).text();
      expect(api).toContain(NAMES.b);
      expectNoPii(api, ["b"]);

      // B can't open (and so mark read) A's notification.
      const [{ id: aNote }] = (await dbQuery<{ id: string }>(
        `select n.id from notification n join "user" u on u.id = n.user_id
          where u.email = $1 and n.read_at is null limit 1`,
        [email(U.a)],
      )) as [{ id: string }];
      expect((await b.request.get(`/notifications/${aNote}`, { maxRedirects: 0 })).status()).toBe(
        404,
      );
      await a.reload();
      await expect(unread).toHaveCount(2);

      // Opening one goes to the post and marks it read; "Mark all read" clears the rest.
      await unread.first().getByRole("link").click();
      await expect(a).toHaveURL(new RegExp(`${postId}$`));
      await expect(bell(a, 1)).toBeVisible();
      await a.goto("/notifications");
      await a.getByRole("button", { name: "Mark all read" }).click();
      await expect(bell(a)).toBeVisible();
      await expect(a.getByRole("button", { name: "Mark all read" })).toHaveCount(0);

      // A moderator's action notifies the author, without naming the moderator.
      const [{ id: reply }] = (await dbQuery<{ id: string }>(
        `select id from comment where body = 'First reply'`,
      )) as [{ id: string }];
      const hide = await mod.request.post("/api/community/moderation", {
        data: { action: "hide", targetType: "comment", targetId: reply },
      });
      expect(hide.status()).toBe(200);
      await b.goto("/notifications");
      await expect(bell(b, 1)).toBeVisible();
      await expect(
        b.getByRole("listitem", { name: "Unread: A moderator hid your comment" }),
      ).toBeVisible();
      expect(await b.content()).not.toContain(NAMES.mod);
    });

    test("S8: AI is only for AI_ALLOWED_EMAILS (fails closed)", async ({ page }) => {
      const { c } = pages;
      await c.goto("/assistant");
      await expect(c.getByText("The assistant is unavailable for your account.")).toBeVisible();
      await expect(c.getByRole("textbox", { name: "Message" })).toHaveCount(0);
      await c.goto("/");
      await expect(c.getByRole("heading", { name: /Today's briefing/ })).toHaveCount(0);
      // The mock MCV student is on the list: the gate is not stuck closed.
      await page.goto("/assistant");
      await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
    });
  });
