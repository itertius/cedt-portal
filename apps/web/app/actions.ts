"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { markSeen, setTaskCompleted } from "@/lib/dashboard";
import { syncMcv } from "@/lib/sync/mcv";

export async function syncNow() {
  const session = await getSession();
  if (!session) return { status: "error" as const, error: "Not logged in" };
  const result = await syncMcv(session.user.id, { force: true });
  revalidatePath("/");
  return result;
}

export async function toggleTask(taskId: string, completed: boolean) {
  const session = await getSession();
  if (!session) return;
  await setTaskCompleted(session.user.id, taskId, completed);
  revalidatePath("/");
}

/** Sources with a "what's new" alert on the dashboard. */
const SEEN_SOURCES = new Set(["talent", "nisitez"]);

export async function markSeenAction(source: string) {
  const session = await getSession();
  if (!session || !SEEN_SOURCES.has(source)) return;
  await markSeen(session.user.id, source);
  revalidatePath("/");
}
