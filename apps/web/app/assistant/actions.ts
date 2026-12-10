"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { confirmAction, dismissAction } from "@/lib/ai/actions";
import { type ChatResult, clearThread, runChat } from "@/lib/ai/chat";
import { getSession } from "@/lib/auth";
import { dateKeyOf } from "@/lib/calendar/time";
import { syncGcal } from "@/lib/sync/gcal";

const MAX_TEXT = 4000;

export async function sendMessage(text: string): Promise<ChatResult> {
  const session = await getSession();
  if (!session) redirect("/login");
  const trimmed = typeof text === "string" ? text.trim().slice(0, MAX_TEXT) : "";
  if (!trimmed) return { status: "error" };
  const result = await runChat(session.user.id, trimmed);
  revalidatePath("/assistant");
  return result;
}

export type CardResult = { ok: true; href: string } | { ok: false };

export async function confirmActionAction(id: string): Promise<CardResult> {
  const session = await getSession();
  if (!session) redirect("/login");
  const userId = session.user.id;
  const r = await confirmAction(userId, String(id));
  if (!r.ok) return { ok: false };
  if (r.kind === "event") {
    // Push the new event to Google Calendar (if connected) after the response is sent.
    after(() => syncGcal(userId, { force: true }));
    revalidatePath("/calendar");
  }
  revalidatePath("/");
  revalidatePath("/assistant");
  return { ok: true, href: r.kind === "event" ? `/calendar?date=${dateKeyOf(r.startsAt)}` : "/" };
}

export async function dismissActionAction(id: string): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session) redirect("/login");
  const ok = await dismissAction(session.user.id, String(id));
  revalidatePath("/assistant");
  return { ok };
}

export async function newChat() {
  const session = await getSession();
  if (!session) redirect("/login");
  await clearThread(session.user.id);
  revalidatePath("/assistant");
}
