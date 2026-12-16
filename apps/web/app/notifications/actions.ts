"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { markAllRead } from "@/lib/community/notifications";

export async function markAllReadAction() {
  const session = await getSession();
  if (!session) return;
  await markAllRead(session.user.id);
  revalidatePath("/notifications");
}
