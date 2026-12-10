import { describe, expect, it } from "vitest";
import { costMicros, formatUsd, isOverCap, monthlyCapUsd, monthStart } from "./usage";

describe("AI cost math", () => {
  it("prices Claude Opus 5.5 at $4 in / $20 out / $0.20 cache read / $5 cache write per MTok", () => {
    expect(costMicros("claude-opus-5-5", { input_tokens: 1_000_000, output_tokens: 0 })).toBe(
      4_000_000,
    );
    expect(costMicros("claude-opus-5-5", { input_tokens: 0, output_tokens: 1_000_000 })).toBe(
      20_000_000,
    );
    expect(
      costMicros("claude-opus-5-5", {
        input_tokens: 1200,
        output_tokens: 300,
        cache_read_input_tokens: 10_000,
        cache_creation_input_tokens: 2000,
      }),
    ).toBe(1200 * 4 + 300 * 20 + 10_000 * 0.2 + 2000 * 5);
  });

  it("prices by the model that served the reply, and unknown models at the highest rate", () => {
    const u = { input_tokens: 1000, output_tokens: 1000 };
    expect(costMicros("claude-sonnet-5-5", u)).toBe(12_000);
    expect(costMicros("claude-opus-4-8", u)).toBe(30_000);
    expect(costMicros("some-future-model", u)).toBe(60_000);
    expect(costMicros("some-future-model", u)).toBeGreaterThan(costMicros("claude-opus-5-5", u));
  });

  it("cap defaults to $5 and fails closed on a bad value", () => {
    expect(monthlyCapUsd(undefined)).toBe(5);
    expect(monthlyCapUsd("")).toBe(5);
    expect(monthlyCapUsd("2.5")).toBe(2.5);
    expect(monthlyCapUsd("five")).toBeNaN();
    expect(monthlyCapUsd("-1")).toBeNaN();
    expect(isOverCap(0, Number.NaN)).toBe(true);
    expect(isOverCap(4_999_999, 5)).toBe(false);
    expect(isOverCap(5_000_000, 5)).toBe(true);
    expect(isOverCap(0, 0)).toBe(true);
  });

  it("formats spend, showing <$0.01 for tiny non-zero amounts", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(6_000)).toBe("<$0.01");
    expect(formatUsd(40_000)).toBe("$0.04");
  });

  it("month starts at Bangkok midnight on the 1st", () => {
    expect(monthStart(new Date("2026-11-30T18:00:00Z")).toISOString()).toBe(
      "2026-11-30T17:00:00.000Z",
    );
    expect(monthStart(new Date("2026-11-30T16:00:00Z")).toISOString()).toBe(
      "2026-10-31T17:00:00.000Z",
    );
  });
});
