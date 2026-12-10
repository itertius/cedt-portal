import "server-only";
import { randomUUID } from "node:crypto";
import { schema } from "@cedt-hub/db";
import { and, eq } from "@cedt-hub/db/orm";
import { getDb } from "./db";

const { course, task } = schema;

/** A task the user created in the hub (today only via a confirmed assistant suggestion). */
export async function createTask(
  userId: string,
  input: { title: string; dueAt: Date | null; courseId?: string | null },
) {
  const [owned] = input.courseId
    ? await getDb()
        .select({ id: course.id })
        .from(course)
        .where(and(eq(course.id, input.courseId), eq(course.userId, userId)))
    : [];
  const [row] = await getDb()
    .insert(task)
    .values({
      userId,
      source: "hub",
      sourceId: randomUUID(),
      title: input.title,
      dueAt: input.dueAt,
      courseId: owned?.id ?? null,
    })
    .returning({ id: task.id });
  return row?.id ?? null;
}
