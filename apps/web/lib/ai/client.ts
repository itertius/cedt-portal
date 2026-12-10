import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";

/** The assistant is off (UI says so, cron skips briefings) unless a key is set. */
export const aiEnabled = Boolean(process.env.ANTHROPIC_API_KEY);

let client: Anthropic | undefined;

/** Reads ANTHROPIC_API_KEY and ANTHROPIC_BASE_URL (e2e points it at scripts/mock-anthropic.mjs). */
export function anthropic(): Anthropic {
  client ??= new Anthropic();
  return client;
}

export const MODEL = "claude-opus-5-5";

/**
 * Settings shared by chat and briefing requests.
 * - Server-side fallback: a refused request is retried on the server's default fallback model.
 * - drop_block: the chat sends a trimmed window of the thread, which can invalidate old thinking
 *   blocks; dropping them is better than a 400.
 */
export const BASE_PARAMS = {
  model: MODEL,
  thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
  betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
  fallbacks: "default",
} satisfies Partial<MessageCreateParamsNonStreaming>;
