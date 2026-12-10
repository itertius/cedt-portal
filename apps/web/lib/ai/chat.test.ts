import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, it } from "vitest";
import { toTurns, trimHistory } from "./chat";

const user = (text: string): BetaMessageParam => ({
  role: "user",
  content: [{ type: "text", text }],
});
const toolUse = (id: string): BetaMessageParam => ({
  role: "assistant",
  content: [{ type: "tool_use", id, name: "list_tasks", input: {} }],
});
const toolResult = (id: string): BetaMessageParam => ({
  role: "user",
  content: [{ type: "tool_result", tool_use_id: id, content: "[]" }],
});
const answer = (text: string): BetaMessageParam => ({
  role: "assistant",
  content: [{ type: "text", text }],
});

describe("trimHistory", () => {
  it("keeps short threads whole", () => {
    const h = [user("a"), answer("b")];
    expect(trimHistory(h, 20)).toEqual(h);
  });

  it("starts the window at a typed user turn so tool_use/tool_result pairs stay together", () => {
    const h = [user("q1"), toolUse("t1"), toolResult("t1"), answer("a1"), user("q2"), answer("a2")];
    // The last 5 would start at toolUse: move forward to q2.
    expect(trimHistory(h, 5)).toEqual([user("q2"), answer("a2")]);
    expect(trimHistory(h, 6)).toEqual(h);
  });

  it("returns nothing when no typed user turn is in the window", () => {
    expect(trimHistory([user("q"), toolUse("t"), toolResult("t"), answer("a")], 2)).toEqual([]);
  });
});

describe("toTurns", () => {
  const row = (id: string, m: BetaMessageParam) => ({
    id,
    userId: "u",
    role: m.role as "user" | "assistant",
    content: m.content as unknown,
    createdAt: new Date(),
  });

  it("shows typed text only and merges one turn's assistant messages", () => {
    const turns = toTurns([
      row("1", {
        role: "user",
        content: [
          { type: "text", text: "due?" },
          { type: "text", text: "[Now: x]" },
        ],
      }),
      row("2", {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "s" },
          { type: "tool_use", id: "t", name: "list_tasks", input: {} },
        ],
      }),
      row("3", toolResult("t")),
      row("4", answer("HW3 is due Friday.")),
    ]);
    expect(turns).toEqual([
      { id: "1", role: "user", text: "due?", turnId: "1" },
      { id: "2", role: "assistant", text: "HW3 is due Friday.", turnId: "1" },
    ]);
  });
});
