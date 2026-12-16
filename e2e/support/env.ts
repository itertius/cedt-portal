import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const appPort = Number(process.env.E2E_APP_PORT ?? 3300);
const mcvPort = Number(process.env.E2E_MCV_PORT ?? 4310);
const googlePort = Number(process.env.E2E_GOOGLE_PORT ?? 4320);
const talentPort = Number(process.env.E2E_TALENT_PORT ?? 4330);
const graderPort = Number(process.env.E2E_GRADER_PORT ?? 4340);
const internPort = Number(process.env.E2E_INTERN_PORT ?? 4350);
const cedtIdpPort = Number(process.env.E2E_CEDT_IDP_PORT ?? 4360);
const anthropicPort = Number(process.env.E2E_ANTHROPIC_PORT ?? 4370);
const nisitezPort = Number(process.env.E2E_NISITEZ_PORT ?? 4380);
/** Community spec users: A, B, C, D and a moderator (CUNET logins). */
const COMMUNITY = {
  a: "6900000010",
  b: "6900000011",
  c: "6900000012",
  mod: "6900000013",
  d: "6900000014",
} as const;
const COMMUNITY_IDS = Object.values(COMMUNITY);
const cunetEmail = (id: string) => `${id}@student.chula.ac.th`;
const databaseURL = process.env.DATABASE_URL ?? "postgres://cedt@localhost:5433/cedt_hub";

export const E2E = {
  appPort,
  mcvPort,
  googlePort,
  talentPort,
  graderPort,
  internPort,
  cedtIdpPort,
  anthropicPort,
  nisitezPort,
  baseURL: `http://localhost:${appPort}`,
  mcvURL: `http://localhost:${mcvPort}`,
  googleURL: `http://localhost:${googlePort}`,
  talentURL: `http://localhost:${talentPort}`,
  graderURL: `http://localhost:${graderPort}`,
  internURL: `http://localhost:${internPort}`,
  cedtIdpURL: `http://localhost:${cedtIdpPort}`,
  anthropicURL: `http://localhost:${anthropicPort}`,
  nisitezURL: `http://localhost:${nisitezPort}`,
  /** Monthly AI cap per user; the cap test seeds usage above it. */
  aiCapUsd: 5,
  databaseURL,
  cronSecret: "e2e-cron-secret",
  /** The mock MCV's CUNET fixture login (a local mock value, not a real credential). */
  mockCunetLogin: "cunet-pass",
  /** The mock Grader's fixture login (scripts/mock-grader.mjs; a local mock value). */
  mockGrader: { login: "6900000001", phrase: "correct-horse" },
  /** The app server's stdout + stderr (checked for leaked passwords). */
  serverLog: fileURLToPath(new URL("../server.log", import.meta.url)),
  storageState: ".auth/student.json",
  /** The mock MCV student's (placeholder) email; auth.setup marks it verified for the AI gate. */
  aiStudentEmail: "mcv-6900000005@mcv.invalid",
  /** CUNET users of the community spec (synthetic IDs the mock CU-SSO accepts). */
  community: COMMUNITY,
  appEnv: {
    DATABASE_URL: databaseURL,
    BETTER_AUTH_SECRET: process.env.E2E_AUTH_SECRET ?? randomBytes(32).toString("base64"),
    BETTER_AUTH_URL: `http://localhost:${appPort}`,
    MCV_CLIENT_ID: "e2e-mcv",
    MCV_CLIENT_SECRET: "e2e-mcv",
    MCV_BASE_URL: `http://localhost:${mcvPort}`,
    GOOGLE_CLIENT_ID: "e2e-google",
    GOOGLE_CLIENT_SECRET: "e2e-google",
    GOOGLE_BASE_URL: `http://localhost:${googlePort}`,
    CRON_SECRET: "e2e-cron-secret",
    ALLOWED_EMAILS: [
      "owner@example.com, @invited.test, 6900000000@student.chula.ac.th, 6900000002@student.chula.ac.th",
      ...COMMUNITY_IDS.map(cunetEmail),
    ].join(", "),
    // Only the mock MCV student (the AI specs) has AI; the community users must not.
    AI_ALLOWED_EMAILS: "mcv-6900000005@mcv.invalid",
    // The community moderator (phase5-community.spec.ts).
    MODERATOR_EMAILS: cunetEmail(COMMUNITY.mod),
    MCV_WEB_BASE_URL: `http://localhost:${mcvPort}`,
    MCV_ALPHA_BASE_URL: `http://localhost:${mcvPort}`,
    MCV_PASSWORD_SYNC_EMAILS: "owner@example.com, 6900000000@student.chula.ac.th",
    CREDENTIAL_ENCRYPTION_KEY: "e2e-credential-key-e2e-credential-key-0123456789",
    TALENT_BASE_URL: `http://localhost:${talentPort}`,
    GRADER_BASE_URL: `http://localhost:${graderPort}`,
    INTERN_BASE_URL: `http://localhost:${internPort}`,
    CEDT_IDP_BASE_URL: `http://localhost:${cedtIdpPort}`,
    CEDT_IDP_CLIENT_ID: "e2e-cedt",
    CEDT_IDP_CLIENT_SECRET: "e2e-cedt",
    // Never the real API: scripts/mock-anthropic.mjs serves scripted replies.
    ANTHROPIC_BASE_URL: `http://localhost:${anthropicPort}`,
    ANTHROPIC_API_KEY: "e2e",
    AI_MONTHLY_CAP_USD: "5",
  } as Record<string, string>,
};
