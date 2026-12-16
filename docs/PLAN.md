# CEDT Hub — Plan

See also [SOW](SOW.md) and [Wireframes](WIREFRAMES.md).

## Context

CEDT students juggle many separate platforms: MyCourseVille (MCV), Talent Journey, CEDT Intern Portal, Nisitez, CEDT Grader, CEDT-ICES, and others. Each one has its own login, notifications and deadlines. The goal is one web app with one login (Chula SSO or MCV) that collects every platform's data and actions, plus quality-of-life features: an AI assistant for schedule, calendar, notes and community. Phase 1 is personal use only. Public launch for CEDT comes later. Hosting starts on free tiers and moves to the CEDT Solution Club server later, so the stack must be portable (Docker, plain Postgres, no vendor lock-in).

- Domain: `witsanupong-kolakul.com`. Use the root for a portfolio/landing page and serve the app at `hub.witsanupong-kolakul.com`. That way the personal brand and the product stay separate, and the app can move to a CEDT domain later.
- Repo: `/Users/iterrius_te/Code/cedt-portal`. It is empty (README only), so this is a greenfield build.

## 1. Integration reality (most important constraint)

Full research, endpoints and sources: **[INTEGRATIONS.md](INTEGRATIONS.md)**. Key finding:
`cedtintern.cp.eng.chula.ac.th` is also **CEDT IDP**, an OAuth provider that Talent Journey,
Nisitez and other CEDT apps already use.

| Platform                                                                           | Access found                                                                      | Strategy                                                             |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Hub login                                                                          | CEDT IDP OAuth (rich student profile)                                             | **Primary login** once we get a client; MCV login until then         |
| [MyCourseVille](https://www.mycourseville.com/?q=courseville&type=course&role=all) | Official OAuth + REST                                                             | Built: courses + assignments. No public announcements endpoint found |
| [Talent Journey](https://talent.cedt.community/)                                   | Public `/api/v2/home/bootstrap` (activities); login via CEDT IDP                  | Read public activities onto the calendar now; personal data later    |
| [CEDT Intern Portal](https://cedtintern.cp.eng.chula.ac.th/)                       | JSON API (`/api/common/sessions`, `/api/sessions/{id}/openings`) behind a session | User-pasted cookie (encrypted) → extension → IDP token               |
| [CEDT Grader](https://cedt-grader.nattee.net/main/list)                            | cafe-grader `/api/v1` JSON API with JWT                                           | One-time login exchanged for a JWT; **password never stored**        |
| [Nisitez](https://nisitez.siamcodex.com/login)                                     | Login via CEDT IDP or Google; no public API                                       | Launcher; extension or ask the developers                            |
| [CEDT-ICES](https://cedt-ices.com/login)                                           | Login via MyCourseVille; no public API                                            | Launcher; extension reads pending evaluations                        |
| Google Calendar / Outlook                                                          | Official OAuth                                                                    | Built: two-way Google sync                                           |

Rules:

- Never store another platform's password, and never log in headlessly on a user's behalf.
  The only exception is a personal, single-user tool storing its owner's own password; see the
  rank 5 exception in [INTEGRATIONS.md](INTEGRATIONS.md). It never applies to CEDT Hub.
- Tokens and cookies are encrypted and revocable.
- Polling is polite and cached.
- Before the public launch, get written permission from CEDT and the platform owners. That
  permission is also the path to official APIs.

## 2. Tech stack

- **App**: Next.js (App Router) + TypeScript + React Server Components, Tailwind + shadcn/ui, TanStack Query for client state, next-intl (TH/EN).
- **Auth**: Better Auth (self-hostable, generic OAuth/OIDC providers): MCV OAuth2 provider, Chula OIDC provider, Google (for calendar scope). Session cookie on `.witsanupong-kolakul.com`.
- **DB**: PostgreSQL (Neon free → Solution Club Postgres), Drizzle ORM + drizzle-kit migrations, `pgvector` for note search/RAG.
- **Jobs**: one `/api/cron/sync` route called by Vercel Cron (phase 1). On self-host, a system cron or a `worker` container calls the same route. An `sync_jobs` table handles locking and retry.
- **Realtime (community)**: Postgres LISTEN/NOTIFY through SSE on self-host. Phase 1 uses polling, or the Supabase Realtime/Pusher free tier behind an interface.
- **AI**: Anthropic TypeScript SDK (`@anthropic-ai/sdk`), model `claude-opus-5-5`, adaptive thinking, effort `low` for chat and `medium` for planning, streaming, server-side `fallbacks: "default"`. Tool loop uses SDK Tool Runner (`client.beta.messages.toolRunner` + `betaZodTool`) because every tool is a call into our own DB/APIs and must run inside the request. (Alternative: Managed Agents, where Anthropic hosts the loop. It is beta and bills runtime. Not needed now.)
- **Extension**: plain Chrome MV3 (no framework or bundler: `apps/extension` is hand-written JS), content scripts per platform, token-auth to hub API.
- **Infra**:
  - Phase 1: Vercel (app) + Neon (DB) + Cloudflare (DNS for the domain, R2 for file uploads).
  - Later: `docker-compose` (app, worker, postgres, caddy) on the Solution Club server.
- **Quality**: pnpm, Biome, Vitest, Playwright, GitHub Actions CI, Sentry free tier.
- **Repo layout** (pnpm monorepo, Turborepo):

  ```
  apps/web          Next.js hub
  apps/extension    browser sync extension
  packages/db       drizzle schema + migrations
  packages/connectors  one module per platform (MCV, grader, talent...)
  packages/ai       assistant tools + prompts
  packages/ui       shared components
  ```

## Architecture

```text
 Browser (hub.witsanupong-kolakul.com)        Chrome extension (MV3)
        │  HTTPS                                   │ POST /api/ingest/:connector
        ▼                                          ▼  (scoped user token)
 ┌──────────────────────── Next.js app (apps/web) ─────────────────────────┐
 │  UI (RSC + shadcn)   Auth (Better Auth)   API routes   /api/cron/sync   │
 │        │                   │                  │              │          │
 │        └──────── packages/connectors ─────────┴──── packages/ai ───────┘ │
 └──────────┬───────────────────┬───────────────────────────┬──────────────┘
            ▼                   ▼                           ▼
   PostgreSQL + pgvector   External APIs                Claude API
   (Neon → club server)    MCV · Chula OIDC · Google    (Tool Runner)
                           Deep links: Grader, Talent,
                           Intern, Nisitez, ICES
```

## 3. Core logic

**Connector interface** (every platform plugs into this):

```ts
interface Connector {
  id: "mcv" | "grader" | "talent" | "intern" | "nisitez" | "ices" | "gcal";
  kind: "api" | "extension" | "link";
  sync(userId): Promise<NormalizedItem[]>; // api connectors
  ingest(userId, payload): NormalizedItem[]; // extension connectors
  deepLink(item): string; // "open in platform"
}
```
**Normalized model**: every platform's data becomes one of these: `Course`, `Task` (assignment, grader problem, ICES eval, intern application step; has due_at, status, source, source_url), `Event`, `Announcement`, `Notification`. The dashboard and AI read only the normalized tables, never platform-specific ones.

**Main tables**:

- `users`, `accounts` (OAuth tokens, encrypted)
- `connections` (user × connector, status, last_sync)
- `courses`, `tasks`, `events`, `announcements`
- `notes` (markdown + embedding)
- `communities`, `posts`, `comments`, `reactions`
- `ai_threads`, `ai_messages`, `sync_jobs`, `audit_log`

**Flows**:

1. **Login**:
   1. The user clicks "Login with MCV" or "Login with Chula".
   2. The OAuth flow runs, then the user is upserted by Chula email/student ID.
   3. The provider token is stored encrypted, and the MCV connection is auto-created.
2. **Sync**:
   1. Cron runs every 15 min and on demand.
   2. For each active connection, it calls `connector.sync()`.
   3. Results go through normalize, then an upsert keyed on `(source, source_id)`.
   4. New or changed items create a notification.
   5. The extension posts `/api/ingest/:connector` with a per-user token. The payload is checked against a zod schema, then follows the same upsert path.
3. **Unified calendar**: tasks + events + class timetable (MCV) + Google Calendar, with two-way sync to Google for hub-created events.
4. **AI assistant**:
   - Chat with tools: `list_tasks`, `list_events`, `find_free_slots`, `create_event`, `create_task`, `plan_study_blocks`, `search_notes`, `summarize_announcements`, `draft_post`.
   - Write tools return a preview and need a user confirm click before commit.
   - Daily briefing (cron): "today/this week" summary of deadlines.
   - **As built (Phase 3)**, deviations from the above:
     - Code lives in `apps/web/lib/ai/`, not `packages/ai`: every tool calls server-only helpers in `apps/web/lib`, which a package can't import.
     - No streaming: one awaited Tool Runner per turn (`max_iterations: 8`). Effort is `low` for every turn, "Plan my week" included (not `medium`). Switch to `stream: true` if replies feel slow.
     - The assistant is a page, `/assistant` (Nav link), not a slide-over on every page. The dashboard's "Plan my week" link prefills it (`?q=`); the student still presses Send.
     - Confirm cards have Confirm and Dismiss (no Edit). Proposals are rows in `ai_action`; nothing is written until Confirm.
     - Built tools: `list_tasks`, `list_events`, `find_free_slots`, `search_notes`, `create_event`, `create_task`. Skipped: `summarize_announcements` (no announcements table yet), `draft_post` (Community is Phase 5), `plan_study_blocks` (the model does it with `find_free_slots` + `create_event`).
     - One rolling thread per user (`ai_message`, "New chat" clears it). Each turn sends at most the last 20 messages, starting at a typed user turn; thinking blocks of trimmed history are dropped server-side (`prefix_mismatch_behavior: "drop_block"`).
     - Cost log: `ai_usage`, one row per API response, priced by the model that served it. `AI_MONTHLY_CAP_USD` (default 5) is checked before every turn and after every tool step, and fails closed on a bad value. One step can still overshoot it (up to ~$0.35 at max_tokens), and turns are serialized per user (`ai-turn:<userId>` lock in `app_state`). Also set a monthly spend limit in the Anthropic console: parallel requests can race past the check.
     - Briefing runs in the daily cron for users who used the assistant in the last 14 days, 3 at a time, and is stored in `app_state` (`ai-briefing:<userId>`).
     - Deferred to a later phase: the Calendar "find a 2 h slot" side panel and the Notes AI pane (summarize / quiz me / ask). The assistant page covers both for now.
5. **Notes**:
   - Markdown editor (TipTap). Notes can attach to a course or task.
   - Embedded with pgvector so search and "ask my notes" (RAG) work. **As built:** no embeddings vendor; search and "ask my notes" use Postgres `pg_trgm` substring search (Thai-aware), and `search_notes` returns the top 5 note bodies to the model.
6. **Community**:
   - Per-course / per-cohort boards, Q&A posts, study-group events, reactions, reports.
   - Disabled or self-only in phase 1. Enabled at launch with moderation.

**Security**:

- OAuth tokens are encrypted with AES-GCM; the key comes from env.
- Row-level ownership checks go in every query helper.
- The extension token is scoped and revocable.
- Rate limits apply.
- PDPA consent page before public launch.

## 6. First implementation steps (after approval)

1. Write this plan to `docs/PLAN.md`, `docs/SOW.md`, `docs/WIREFRAMES.md` in the repo, and keep docs as Markdown only (no hosted pages).
2. Scaffold Phase 0:
   1. `pnpm` + Turborepo with `apps/web` and `packages/db`.
   2. Drizzle schema for `users`/`accounts`/`connections`/`tasks`.
   3. Better Auth with a generic OAuth provider for MCV.
   4. `.env.example`, `docker-compose.yml` (postgres for local), and CI.

## Verification

Testing strategy and the phase gate live in [TESTING.md](TESTING.md). In short:

- **Every phase ends with a Playwright spec** (`e2e/tests/phaseN-*.spec.ts`) that covers the
  phase's acceptance items in a real browser against mock MCV and mock Google. The phase is not
  complete until that spec, and every earlier one, passes in CI.
- Unit and database tests (Vitest, real Postgres) cover the rules underneath: normalizers, date
  math, sync conflicts, and ownership between users.
- Real-account checks (live MCV, live Google) are a manual checklist before each `dev` → `master`
  release.

```sh
docker compose down -v && POSTGRES_PORT=5433 docker compose up -d --wait
export DATABASE_URL=postgres://cedt@localhost:5433/cedt_hub
pnpm db:migrate && pnpm test && pnpm build && pnpm e2e
```
