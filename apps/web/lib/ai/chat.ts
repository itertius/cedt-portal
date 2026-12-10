import "server-only";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { schema } from "@cedt-hub/db";
import { and, asc, eq, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import { aiEnabled, anthropic, BASE_PARAMS } from "./client";
import { aiAllowedUser } from "./gate";
import { buildTools, nowContext, systemPrompt } from "./tools";
import { logUsage, overCap } from "./usage";

const { aiAction, aiMessage, appState } = schema;

export type Effort = "low" | "medium" | "high";

export type ChatResult =
  | { status: "ok"; text: string; proposed: string[] }
  | { status: "limit" }
  | { status: "busy" }
  | { status: "disabled" }
  | { status: "error" };

/** Most messages sent back per turn; older ones stay in the DB (and on screen) but cost nothing. */
export const HISTORY_WINDOW = 20;

/** A user turn the student typed (not a tool_result message). */
export function isUserText(m: BetaMessageParam): boolean {
  if (m.role !== "user") return false;
  if (typeof m.content === "string") return true;
  return m.content[0]?.type === "text";
}

/**
 * The last `max` messages, moved forward to start at a typed user turn, so a tool_use is never
 * sent without the assistant turn before it or its tool_result.
 */
export function trimHistory(messages: BetaMessageParam[], max = HISTORY_WINDOW) {
  for (let i = Math.max(0, messages.length - max); i < messages.length; i++) {
    if (isUserText(messages[i] as BetaMessageParam)) return messages.slice(i);
  }
  return [];
}

export async function loadMessages(userId: string) {
  return getDb()
    .select()
    .from(aiMessage)
    .where(eq(aiMessage.userId, userId))
    .orderBy(asc(aiMessage.createdAt));
}

export async function clearThread(userId: string) {
  await getDb().delete(aiMessage).where(eq(aiMessage.userId, userId));
}

function finalText(message: Anthropic.Beta.BetaMessage): string {
  if (message.stop_reason === "refusal") return "Sorry, I can't help with that one.";
  if (message.stop_reason === "max_tokens") {
    return "That answer got too long. Try a narrower question.";
  }
  if (message.stop_reason === "tool_use") {
    return "I stopped after several steps. Ask me to continue if you need more.";
  }
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
  return text || "(no answer)";
}

/** One chat turn: tools run on this user's data; write tools only propose. */
export async function runChat(
  userId: string,
  text: string,
  effort: Effort = "low",
  now = new Date(),
): Promise<ChatResult> {
  if (!aiEnabled) return { status: "disabled" };
  // AI_ALLOWED_EMAILS fails closed: checked here so every caller is gated.
  if (!(await aiAllowedUser(userId))) return { status: "disabled" };
  // Checked before any request, so an over-cap user never reaches the API.
  if (await overCap(userId, now)) return { status: "limit" };

  // One turn at a time per user (two tabs would otherwise both build on the same history).
  if (!(await lockTurn(userId))) return { status: "busy" };
  try {
    return await runTurn(userId, text, effort, now);
  } finally {
    await unlockTurn(userId);
  }
}

const turnKey = (userId: string) => `ai-turn:${userId}`;

/** Take the per-user turn lock; a lock older than 3 minutes is a crashed turn and is taken over. */
async function lockTurn(userId: string): Promise<boolean> {
  const rows = await getDb()
    .insert(appState)
    .values({ key: turnKey(userId), value: "1" })
    .onConflictDoUpdate({
      target: appState.key,
      set: { updatedAt: sql`now()` },
      setWhere: sql`${appState.updatedAt} < now() - interval '3 minutes'`,
    })
    .returning({ key: appState.key });
  return rows.length > 0;
}

async function unlockTurn(userId: string) {
  await getDb()
    .delete(appState)
    .where(eq(appState.key, turnKey(userId)));
}

async function runTurn(
  userId: string,
  text: string,
  effort: Effort,
  now: Date,
): Promise<ChatResult> {
  const rows = await loadMessages(userId);
  const history = trimHistory(
    rows.map((r) => ({ role: r.role, content: r.content }) as BetaMessageParam),
  );
  const turnId = randomUUID();
  const userTurn: BetaMessageParam = {
    role: "user",
    content: [
      { type: "text", text },
      { type: "text", text: nowContext(now) },
    ],
  };
  const sent = [...history, userTurn];
  const proposed: string[] = [];

  // shortcut: no streaming; one awaited runner per turn (answers are short at effort low).
  // Switch to `stream: true` if replies feel slow.
  const runner = anthropic().beta.messages.toolRunner({
    ...BASE_PARAMS,
    max_tokens: 16000,
    max_iterations: 8,
    output_config: { effort },
    // The mock (and the cost log) want the plain Messages API: full history, no message threads.
    thread: false,
    cache_control: { type: "ephemeral" },
    system: systemPrompt(),
    tools: buildTools(userId, turnId, proposed, now),
    messages: sent,
  });

  let last: Anthropic.Beta.BetaMessage | undefined;
  let capped = false;
  try {
    for await (const message of runner) {
      last = message;
      await logUsage(userId, "chat", message);
      // Re-checked per step: one turn of 8 steps could otherwise run dollars past the cap.
      if (message.stop_reason === "tool_use" && (await overCap(userId, now))) {
        capped = true;
        break;
      }
    }
  } catch (err) {
    // Log the status only: request bodies hold the student's data.
    console.error(
      "assistant request failed:",
      err instanceof Anthropic.APIError ? `${err.status} ${err.name}` : (err as Error).name,
    );
    last = undefined;
  }
  if (!last) {
    // The turn is not stored, so its proposals would have no reply to show under.
    await getDb()
      .delete(aiAction)
      .where(and(eq(aiAction.turnId, turnId), eq(aiAction.status, "pending")));
    return { status: "error" };
  }

  const added = runner.params.messages.slice(history.length);
  const reply = capped
    ? "I hit the monthly AI limit before finishing. It resets on the 1st."
    : finalText(last);
  const plain = { role: "assistant" as const, content: [{ type: "text" as const, text: reply }] };
  if (added.at(-1)?.role === "user") {
    // max_iterations: the runner already answered the last tool calls; close the turn in words.
    added.push(plain);
  } else if (last.stop_reason !== "end_turn" || last.content.length === 0) {
    // A refused, cut-off or interrupted reply (maybe empty, maybe an unanswered tool_use) can't
    // be sent back next time; store the plain message instead, which is also what the UI shows.
    added[added.length - 1] = plain;
  }
  // Explicit, increasing timestamps keep the order (now() is the same for one insert).
  const base = now.getTime();
  await getDb()
    .insert(aiMessage)
    .values(
      added.map((m, i) => ({
        ...(i === 0 ? { id: turnId } : {}),
        userId,
        role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: m.content,
        createdAt: new Date(base + i),
      })),
    );
  return { status: "ok", text: reply, proposed };
}

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** For an assistant item: the user turn it answers (ai_action.turnId). */
  turnId: string | null;
}

/**
 * The thread as the UI shows it: typed user turns and the text of the assistant replies between
 * them. Thinking, tool_use and tool_result blocks are never shown.
 */
export function toTurns(rows: Awaited<ReturnType<typeof loadMessages>>): ChatTurn[] {
  const turns: ChatTurn[] = [];
  let turnId: string | null = null;
  for (const r of rows) {
    const m = { role: r.role, content: r.content } as BetaMessageParam;
    const blocks =
      typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content ?? []);
    if (isUserText(m)) {
      turnId = r.id;
      const first = blocks[0];
      turns.push({
        id: r.id,
        role: "user",
        text: first?.type === "text" ? first.text : "",
        turnId,
      });
      continue;
    }
    if (r.role !== "assistant") continue;
    const text = blocks
      .filter((b) => b.type === "text")
      .map((b) => (b as { text: string }).text)
      .join("\n")
      .trim();
    const prev = turns.at(-1);
    if (prev?.role === "assistant" && prev.turnId === turnId) {
      prev.text = [prev.text, text].filter(Boolean).join("\n\n");
    } else {
      turns.push({ id: r.id, role: "assistant", text, turnId });
    }
  }
  for (const t of turns) {
    if (t.role === "assistant" && !t.text)
      t.text = "Sorry, I couldn't answer that. Try rephrasing.";
  }
  return turns;
}
