import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { E2E } from "../support/env";
import { dbQuery, eventually } from "../support/helpers";

// "Log in with CUNET": the student ID and password are checked against the mock CU-SSO / MCV
// login. ALLOWED_EMAILS and MCV_PASSWORD_SYNC_EMAILS both list 6900000000@student.chula.ac.th.
const CUNET = "6900000000";
const EMAIL = `${CUNET}@student.chula.ac.th`;
const UNINVITED = "6900000001"; // placeholder, not on ALLOWED_EMAILS
const NO_SYNC = "6900000002"; // placeholder, on ALLOWED_EMAILS but not MCV_PASSWORD_SYNC_EMAILS
const MOCK_SECRET = E2E.mockCunetLogin;
const GENERIC = "Student ID or password is incorrect.";

const stats = async (page: Page) =>
  (await (await page.request.get(`${E2E.mcvURL}/__test/web/stats`)).json()) as { logins: number };
const cunetForm = (page: Page) => page.getByRole("form", { name: "Log in with CUNET" });

async function submitCunet(page: Page, id: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Student ID").fill(id);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in with CUNET" }).click();
}

test.describe("Phase 1.5 · Log in with CUNET", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test.afterAll(async () => {
    // Later specs count MCV credential rows: leave none behind.
    await dbQuery(`delete from "user" where email in ($1, $2)`, [
      EMAIL,
      `${NO_SYNC}@student.chula.ac.th`,
    ]);
  });

  test.describe("uninvited", () => {
    test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.61" } });
    test("an uninvited ID gets the generic error; its password never reaches MCV", async ({
      page,
    }) => {
      const before = (await stats(page)).logins;
      await submitCunet(page, UNINVITED, MOCK_SECRET);
      await expect(cunetForm(page).getByRole("alert")).toHaveText(GENERIC);
      expect((await stats(page)).logins).toBe(before);
      expect(
        await dbQuery(`select 1 from "user" where email = $1`, [
          `${UNINVITED}@student.chula.ac.th`,
        ]),
      ).toHaveLength(0);
    });
  });

  test.describe("wrong password", () => {
    test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.62" } });
    test("a wrong password shows the generic error and stays on /login", async ({ page }) => {
      await submitCunet(page, CUNET, "wrong-pass");
      await expect(cunetForm(page).getByRole("alert")).toHaveText(GENERIC);
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByLabel("Password")).toHaveValue("");
      await expect(page.getByLabel("Student ID")).toHaveValue(CUNET);
    });
  });

  test.describe("rate limit", () => {
    test("repeated sign-ins from one IP get 429", async ({ playwright }) => {
      const api = await playwright.request.newContext({
        baseURL: E2E.baseURL,
        extraHTTPHeaders: { "x-forwarded-for": "198.51.100.61", origin: E2E.baseURL },
      });
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) {
        const r = await api.post("/api/auth/sign-in/cunet", {
          data: { studentId: UNINVITED, password: MOCK_SECRET },
        });
        statuses.push(r.status());
      }
      await api.dispose();
      expect(statuses[0]).toBe(401);
      expect(statuses).toContain(429);
    });

    test("an uninvited ID is limited like an invited one, across IPs", async ({ playwright }) => {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        // A new IP each time, so only the per-student-ID limit can answer 429.
        const api = await playwright.request.newContext({
          baseURL: E2E.baseURL,
          extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${70 + i}`, origin: E2E.baseURL },
        });
        const r = await api.post("/api/auth/sign-in/cunet", {
          data: { studentId: "6900000003", password: MOCK_SECRET },
        });
        statuses.push(r.status());
        await api.dispose();
      }
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    });
  });

  test.describe("invited", () => {
    test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.63" } });
    test("an invited student logs in with one MCV login and sees MCV data", async ({ page }) => {
      const before = (await stats(page)).logins;
      await submitCunet(page, CUNET, MOCK_SECRET);
      await expect(page).toHaveURL(`${E2E.baseURL}/`);
      await expect(page.getByRole("heading", { name: `Hi, ${CUNET}` })).toBeVisible();
      // MCV sync runs in after(): reload until it lands.
      await eventually(page, async () => {
        const soon = page
          .locator("section")
          .filter({ has: page.getByRole("heading", { name: /^Due soon/ }) });
        await expect(soon.getByText("Lab 5: OAuth")).toBeVisible({ timeout: 1000 });
      });
      const courses = page
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: /^Courses/ }) });
      await expect(courses.getByText("Computer Engineering Essentials")).toBeVisible();
      // The login's own session was reused for the sync: no second login.
      expect((await stats(page)).logins).toBe(before + 1);
    });

    test("the password is stored encrypted only, in no text column and not in the server log", async () => {
      const [row] = await dbQuery<{ secret: string; label: string }>(
        `select c.secret, c.label from connector_credential c join "user" u on u.id = c.user_id
         where u.email = $1 and c.source = 'mcv'`,
        [EMAIL],
      );
      expect(row?.label).toBe(CUNET);
      expect(row?.secret.startsWith("v1.")).toBe(true);
      const cols = await dbQuery<{ hit: string }>(`
        select table_name || '.' || column_name as hit from information_schema.columns
        where table_schema = 'public' and data_type in ('text', 'character varying')`);
      for (const { hit } of cols) {
        const [table, column] = hit.split(".");
        const [found] = await dbQuery<{ n: number }>(
          `select count(*)::int as n from "${table}" where "${column}"::text like $1`,
          [`%${MOCK_SECRET}%`],
        );
        expect(found?.n, `password found in ${hit}`).toBe(0);
      }
      const log = await readFile(E2E.serverLog, "utf8").catch(() => "");
      expect(log).not.toContain(MOCK_SECRET);
      expect(log).not.toContain("wrong-pass");
    });

    test("an invited ID without password sync logs in but stores no credential", async ({
      page,
    }) => {
      await submitCunet(page, NO_SYNC, MOCK_SECRET);
      await expect(page.getByRole("heading", { name: `Hi, ${NO_SYNC}` })).toBeVisible();
      expect(
        await dbQuery(
          `select 1 from connector_credential c join "user" u on u.id = c.user_id
           where u.email = $1`,
          [`${NO_SYNC}@student.chula.ac.th`],
        ),
      ).toHaveLength(0);
    });

    test("logging in again reuses the same user and CUNET account", async ({ page }) => {
      await submitCunet(page, CUNET, MOCK_SECRET);
      await expect(page.getByRole("heading", { name: `Hi, ${CUNET}` })).toBeVisible();
      await page.getByRole("button", { name: "Log out" }).click();
      await expect(page.getByRole("link", { name: "Log in" })).toBeVisible();

      await submitCunet(page, CUNET, MOCK_SECRET);
      await expect(page.getByRole("heading", { name: `Hi, ${CUNET}` })).toBeVisible();
      expect(await dbQuery(`select 1 from "user" where email = $1`, [EMAIL])).toHaveLength(1);
      expect(
        await dbQuery(
          `select 1 from account a join "user" u on u.id = a.user_id
           where u.email = $1 and a.provider_id = 'cunet' and a.account_id = $2`,
          [EMAIL, CUNET],
        ),
      ).toHaveLength(1);
    });
  });
});
