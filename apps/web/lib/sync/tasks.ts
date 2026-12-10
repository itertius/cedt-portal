import "server-only";
import { schema } from "@cedt-hub/db";
import { and, eq, isNull, notInArray, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";

const { task } = schema;
type Source = (typeof schema.sourceEnum.enumValues)[number];
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface SnapshotTask {
  sourceId: string;
  title: string;
  dueAt?: Date | null;
  url?: string | null;
  /** Done on the platform (e.g. an answered form). Sets completedAt once; never clears it. */
  done?: boolean;
}

/**
 * Write one source's full task list for a user: upsert every task, then handle the ones missing
 * from the snapshot ("delete" them, or "complete" them so they stay in "Done this week").
 * A completedAt the user set is never overwritten.
 */
export async function saveTaskSnapshot(
  userId: string,
  source: Source,
  tasks: SnapshotTask[],
  opts: { onMissing: "delete" | "complete" },
  db: Db | Tx = getDb(),
) {
  const now = new Date();
  // One row per sourceId (the last wins): Postgres refuses to upsert the same row twice.
  tasks = [...new Map(tasks.map((t) => [t.sourceId, t])).values()];
  if (tasks.length > 0) {
    await db
      .insert(task)
      .values(
        tasks.map((t) => ({
          userId,
          source,
          sourceId: t.sourceId,
          title: t.title,
          dueAt: t.dueAt ?? null,
          url: t.url ?? null,
          completedAt: t.done ? now : null,
        })),
      )
      .onConflictDoUpdate({
        target: [task.userId, task.source, task.sourceId],
        set: {
          title: sql`excluded.title`,
          dueAt: sql`excluded.due_at`,
          url: sql`excluded.url`,
          completedAt: sql`coalesce(${task.completedAt}, excluded.completed_at)`,
          updatedAt: now,
        },
      });
  }
  const keep = tasks.map((t) => t.sourceId);
  const missing = and(
    eq(task.userId, userId),
    eq(task.source, source),
    keep.length ? notInArray(task.sourceId, keep) : undefined,
  );
  if (opts.onMissing === "delete") await db.delete(task).where(missing);
  else
    await db
      .update(task)
      .set({ completedAt: now })
      .where(and(missing, isNull(task.completedAt)));
}
