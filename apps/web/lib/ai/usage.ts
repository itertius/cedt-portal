import "server-only";
import { schema } from "@cedt-hub/db";
import { and, eq, gte, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";

const { aiUsage } = schema;

/** USD per million tokens. */
interface Rates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

// Priced by the model that actually served the reply: `fallbacks: "default"` can switch models.
const RATES: Record<string, Rates> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};
/** Unknown model: charge the highest rate we know of, so the cap errs on the safe side. */
const UNKNOWN: Rates = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function ratesFor(model: string): Rates {
  return RATES[model] ?? UNKNOWN;
}

/** Cost in micro-dollars (USD x 1e6). Rates are per MTok, so tokens x rate = micros. */
export function costMicros(model: string, u: UsageLike): number {
  const r = ratesFor(model);
  return Math.ceil(
    u.input_tokens * r.input +
      u.output_tokens * r.output +
      (u.cache_read_input_tokens ?? 0) * r.cacheRead +
      (u.cache_creation_input_tokens ?? 0) * r.cacheWrite,
  );
}

/**
 * Monthly cap per user in USD. Unset or empty = 5. Anything that is not a non-negative number
 * returns NaN, and `overCap` treats NaN as over the cap (fail closed).
 */
export function monthlyCapUsd(raw = process.env.AI_MONTHLY_CAP_USD): number {
  if (raw === undefined || raw.trim() === "") return 5;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
}

export function isOverCap(spentMicros: number, capUsd = monthlyCapUsd()): boolean {
  if (Number.isNaN(capUsd)) return true;
  return spentMicros >= capUsd * 1_000_000;
}

/** First instant of the current month in Bangkok (UTC+7, no DST). */
export function monthStart(now = new Date()): Date {
  const local = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 7 * 3600_000);
}

export async function logUsage(
  userId: string,
  kind: "chat" | "briefing",
  message: { model: string; usage: UsageLike },
) {
  const u = message.usage;
  await getDb()
    .insert(aiUsage)
    .values({
      userId,
      kind,
      model: message.model,
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      costMicros: costMicros(message.model, u),
    });
}

/** This month's spend in micro-dollars. */
export async function monthSpend(userId: string, now = new Date()): Promise<number> {
  const [row] = await getDb()
    .select({ total: sql<string | null>`sum(${aiUsage.costMicros})` })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), gte(aiUsage.createdAt, monthStart(now))));
  return Number(row?.total ?? 0);
}

// shortcut: parallel requests can each pass this check before any of them logs usage, so the cap
// can be overshot by a few turns. The Anthropic console's monthly spend limit is the hard backstop.
export async function overCap(userId: string, now = new Date()): Promise<boolean> {
  return isOverCap(await monthSpend(userId, now));
}

/** "$0.04", or "<$0.01" for a non-zero amount below one cent. */
export function formatUsd(micros: number): string {
  if (micros > 0 && micros < 10_000) return "<$0.01";
  return `$${(micros / 1_000_000).toFixed(2)}`;
}
