import { describe, expect, it } from "vitest";
import { localToInstant } from "../calendar/time";
import { findFreeSlots } from "./slots";

const at = (day: string, time: string) => localToInstant(day, time) as Date;
const ev = (day: string, start: string, end: string, extra: object = {}) => ({
  kind: "event" as const,
  startsAt: at(day, start),
  endsAt: at(day, end),
  allDay: false,
  ...extra,
});
const D = "2026-12-14";

describe("findFreeSlots", () => {
  it("returns the whole 08:00-22:00 day when nothing is booked", () => {
    expect(findFreeSlots([], D, D, 60)).toEqual([
      { date: D, start: "08:00", end: "22:00", minutes: 840 },
    ]);
  });

  it("merges overlapping events and keeps only gaps long enough", () => {
    const items = [
      ev(D, "09:00", "11:00"),
      ev(D, "10:30", "12:00"), // overlaps the first
      ev(D, "12:30", "13:00"), // leaves a 30 min gap before it
      ev(D, "18:00", "23:00"), // runs past the day end
    ];
    expect(findFreeSlots(items, D, D, 60)).toEqual([
      { date: D, start: "08:00", end: "09:00", minutes: 60 },
      { date: D, start: "13:00", end: "18:00", minutes: 300 },
    ]);
  });

  it("ignores all-day events and task deadlines", () => {
    const items = [
      {
        kind: "event" as const,
        startsAt: at(D, "00:00"),
        endsAt: at("2026-12-15", "00:00"),
        allDay: true,
      },
      { kind: "task" as const, startsAt: at(D, "12:00"), endsAt: at(D, "12:00"), allDay: false },
    ];
    expect(findFreeSlots(items, D, D, 120)).toHaveLength(1);
  });

  it("respects custom day bounds, spans several days and skips the past", () => {
    const now = at(D, "20:30");
    const slots = findFreeSlots(
      [ev("2026-12-15", "10:00", "11:00")],
      D,
      "2026-12-15",
      60,
      "09:00",
      "21:00",
      now,
    );
    expect(slots).toEqual([
      { date: "2026-12-15", start: "09:00", end: "10:00", minutes: 60 },
      { date: "2026-12-15", start: "11:00", end: "21:00", minutes: 600 },
    ]);
  });

  it("an event spanning midnight blocks both days", () => {
    const items = [
      {
        kind: "event" as const,
        startsAt: at(D, "21:00"),
        endsAt: at("2026-12-15", "09:00"),
        allDay: false,
      },
    ];
    expect(findFreeSlots(items, D, "2026-12-15", 60)).toEqual([
      { date: D, start: "08:00", end: "21:00", minutes: 780 },
      { date: "2026-12-15", start: "09:00", end: "22:00", minutes: 780 },
    ]);
  });

  it("returns nothing for bad input", () => {
    expect(findFreeSlots([], "nope", D, 60)).toEqual([]);
    expect(findFreeSlots([], D, D, 0)).toEqual([]);
  });
});
