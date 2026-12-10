import { defineConfig, devices } from "@playwright/test";
import { E2E } from "./support/env";

/**
 * Real-browser end-to-end tests, one spec file per SOW phase (see docs/TESTING.md).
 * Needs a migrated Postgres at DATABASE_URL and a built app (`pnpm build`).
 * The database is wiped before each run (global-setup), and both mock providers start fresh.
 */
export default defineConfig({
  testDir: "./tests",
  globalSetup: "./support/global-setup.ts",
  // One shared mock student and shared external state (Google mock): run in order.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: E2E.baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    timezoneId: "Asia/Bangkok",
    locale: "en-GB",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: E2E.storageState },
      dependencies: ["setup"],
    },
  ],
  webServer: [
    {
      command: "node ../apps/web/scripts/mock-mcv.mjs",
      port: E2E.mcvPort,
      reuseExistingServer: false,
      env: { MOCK_MCV_PORT: String(E2E.mcvPort) },
    },
    {
      command: "node ../apps/web/scripts/mock-google.mjs",
      port: E2E.googlePort,
      reuseExistingServer: false,
      env: { MOCK_GOOGLE_PORT: String(E2E.googlePort) },
    },
    {
      command: "node ../apps/web/scripts/mock-talent.mjs",
      port: E2E.talentPort,
      reuseExistingServer: false,
      env: { MOCK_TALENT_PORT: String(E2E.talentPort) },
    },
    {
      command: "node ../apps/web/scripts/mock-grader.mjs",
      port: E2E.graderPort,
      reuseExistingServer: false,
      env: { MOCK_GRADER_PORT: String(E2E.graderPort) },
    },
    {
      command: "node ../apps/web/scripts/mock-intern.mjs",
      port: E2E.internPort,
      reuseExistingServer: false,
      env: { MOCK_INTERN_PORT: String(E2E.internPort) },
    },
    {
      command: "node ../apps/web/scripts/mock-cedt-idp.mjs",
      port: E2E.cedtIdpPort,
      reuseExistingServer: false,
      env: { MOCK_CEDT_IDP_PORT: String(E2E.cedtIdpPort) },
    },
    {
      command: "node ../apps/web/scripts/mock-anthropic.mjs",
      port: E2E.anthropicPort,
      reuseExistingServer: false,
      env: { MOCK_ANTHROPIC_PORT: String(E2E.anthropicPort) },
    },
    {
      command: "node ../apps/web/scripts/mock-nisitez.mjs",
      port: E2E.nisitezPort,
      reuseExistingServer: false,
      env: { MOCK_NISITEZ_PORT: String(E2E.nisitezPort) },
    },
    {
      // Also copies both streams to E2E.serverLog (emptied first), so a spec can check nothing
      // secret is logged. Two `tee -a` writers share the file safely; plain `tee` would clobber.
      command: `bash -c ': > "${E2E.serverLog}"; exec ./node_modules/.bin/next start -p ${E2E.appPort} > >(tee -a "${E2E.serverLog}") 2> >(tee -a "${E2E.serverLog}" >&2)'`,
      cwd: "../apps/web",
      url: `${E2E.baseURL}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: E2E.appEnv,
      stdout: process.env.E2E_SERVER_LOGS ? "pipe" : "ignore",
      stderr: "pipe",
    },
  ],
});
