import type { CalendarItem } from "../calendar/events";
import {
  addDays,
  type DateKey,
  dateKeyOf,
  isDateKey,
  localToInstant,
  timeOf,
} from "../calendar/time";

export interface FreeSlot {
  date: DateKey;
  start: string;
  end: string;
  minutes: number;
}

type Busy = Pick<CalendarItem, "kind" | "startsAt" | "endsAt" | "allDay">;

/**
 * Free gaps of at least `minutes` between dayStart and dayEnd (Bangkok local) on each day from
 * fromKey to toKey inclusive (31 days max). Timed events are busy; task deadlines and all-day
 * events are markers, not busy time. Nothing before `now` is offered.
 */
export function findFreeSlots(
  items: Busy[],
  fromKey: DateKey,
  toKey: DateKey,
  minutes: number,
  dayStart = "08:00",
  dayEnd = "22:00",
  now?: Date,
): FreeSlot[] {
  if (!isDateKey(fromKey) || !isDateKey(toKey) || minutes <= 0) return [];
  const busy = items
    .filter((i) => i.kind === "event" && !i.allDay && i.endsAt > i.startsAt)
    .map((i) => [i.startsAt.getTime(), i.endsAt.getTime()] as const)
    .sort((a, b) => a[0] - b[0]);
  const need = minutes * 60_000;
  const slots: FreeSlot[] = [];
  const push = (from: number, to: number) => {
    if (to - from < need) return;
    const s = new Date(from);
    slots.push({
      date: dateKeyOf(s),
      start: timeOf(s),
      end: timeOf(new Date(to)),
      minutes: Math.floor((to - from) / 60_000),
    });
  };

  for (let day = fromKey, n = 0; day <= toKey && n < 31; day = addDays(day, 1), n++) {
    const open = localToInstant(day, dayStart);
    const close = localToInstant(day, dayEnd);
    if (!open || !close || close <= open) continue;
    let cursor = Math.max(open.getTime(), now?.getTime() ?? 0);
    const end = close.getTime();
    for (const [s, e] of busy) {
      if (e <= cursor) continue;
      if (s >= end) break;
      push(cursor, Math.min(s, end));
      cursor = Math.max(cursor, e);
      if (cursor >= end) break;
    }
    push(cursor, end);
  }
  return slots;
}
