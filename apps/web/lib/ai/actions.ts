import "server-only";
import { schema } from "@cedt-hub/db";
import { and, desc, eq } from "@cedt-hub/db/orm";
import { z } from "zod";
import { createEvent, eventInputSchema } from "../calendar/events";
import { isDateKey, localToInstant } from "../calendar/time";
import { getDb } from "../db";
import { createTask } from "../tasks";

const { aiAction } = schema;

/** What the model sends to create_event (Bangkok local date/times, like the event form). */
export const eventProposalSchema = z.object({
  title: z.string().trim().min(1).max(200),
  date: z.string().describe("YYYY-MM-DD, Asia/Bangkok"),
  start: z.string().optional().describe("HH:MM 24h; omit for all-day"),
  end: z.string().optional().describe("HH:MM 24h; omit for all-day"),
  allDay: z.boolean().optional(),
  location: z.string().max(200).optional(),
  description: z.string().max(5000).optional(),
  courseId: z.string().optional().describe("Course id from list_tasks/list_events, if any"),
});

export const taskProposalSchema = z.object({
  title: z.string().trim().min(1).max(200),
  dueDate: z.string().describe("YYYY-MM-DD, Asia/Bangkok"),
  dueTime: z.string().optional().describe("HH:MM 24h; default 23:59"),
  courseId: z.string().optional(),
});

export type EventProposal = z.infer<typeof eventProposalSchema>;
export type TaskProposal = z.infer<typeof taskProposalSchema>;

/** Validate an event proposal the same way the calendar form does. */
export function parseEventProposal(p: EventProposal) {
  return eventInputSchema.safeParse({
    ...p,
    allDay: p.allDay ?? (!p.start && !p.end),
    courseId: p.courseId && z.uuid().safeParse(p.courseId).success ? p.courseId : null,
  });
}

export function parseTaskProposal(p: TaskProposal) {
  if (!isDateKey(p.dueDate)) return { error: "dueDate must be YYYY-MM-DD" } as const;
  const dueAt = localToInstant(p.dueDate, p.dueTime ?? "23:59");
  if (!dueAt) return { error: "dueTime must be HH:MM" } as const;
  const courseId = p.courseId && z.uuid().safeParse(p.courseId).success ? p.courseId : null;
  return { data: { title: p.title, dueAt, courseId } } as const;
}

export async function proposeAction(
  userId: string,
  turnId: string,
  kind: "event" | "task",
  payload: EventProposal | TaskProposal,
) {
  const [row] = await getDb()
    .insert(aiAction)
    .values({ userId, turnId, kind, payload })
    .returning({ id: aiAction.id });
  return row?.id as string;
}

export async function listActions(userId: string) {
  return getDb()
    .select()
    .from(aiAction)
    .where(eq(aiAction.userId, userId))
    .orderBy(desc(aiAction.createdAt))
    .limit(200);
}

const isUuid = (id: string) => z.uuid().safeParse(id).success;

export type ConfirmResult =
  | { ok: true; kind: "event" | "task"; resultId: string; startsAt: Date }
  | { ok: false };

/**
 * Create the event/task behind a pending action the user owns. The status flip comes first and
 * is conditional on "pending", so a second confirm (or a race) finds nothing to claim.
 */
export async function confirmAction(userId: string, id: string): Promise<ConfirmResult> {
  if (!isUuid(id)) return { ok: false };
  const db = getDb();
  const [claimed] = await db
    .update(aiAction)
    .set({ status: "done" })
    .where(and(eq(aiAction.id, id), eq(aiAction.userId, userId), eq(aiAction.status, "pending")))
    .returning();
  if (!claimed) return { ok: false };

  const setStatus = (status: "pending" | "dismissed") =>
    db.update(aiAction).set({ status }).where(eq(aiAction.id, claimed.id));
  let resultId: string | null = null;
  try {
    let startsAt: Date;
    if (claimed.kind === "event") {
      const parsed = parseEventProposal(claimed.payload as EventProposal);
      if (!parsed.success) {
        await setStatus("dismissed"); // invalid now (validated when proposed); never retryable
        return { ok: false };
      }
      resultId = await createEvent(userId, parsed.data);
      startsAt = parsed.data.startsAt;
    } else {
      const parsed = parseTaskProposal(claimed.payload as TaskProposal);
      if (!parsed.data) {
        await setStatus("dismissed");
        return { ok: false };
      }
      resultId = await createTask(userId, parsed.data);
      startsAt = parsed.data.dueAt;
    }
    if (!resultId) throw new Error("insert returned no id");
    await db.update(aiAction).set({ resultId }).where(eq(aiAction.id, claimed.id));
    return { ok: true, kind: claimed.kind, resultId, startsAt };
  } catch (err) {
    // Retryable only if nothing was created; once it exists, a retry would make a duplicate.
    if (!resultId) await setStatus("pending");
    throw err;
  }
}

export async function dismissAction(userId: string, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const rows = await getDb()
    .update(aiAction)
    .set({ status: "dismissed" })
    .where(and(eq(aiAction.id, id), eq(aiAction.userId, userId), eq(aiAction.status, "pending")))
    .returning({ id: aiAction.id });
  return rows.length > 0;
}
