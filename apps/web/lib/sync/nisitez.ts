import "server-only";
import {
  cleanLinks,
  MAX_LINKS,
  type NisitezLink,
  nisitezFormUrl,
  parseThaiDate,
} from "@cedt-hub/connectors/nisitez";
import { schema } from "@cedt-hub/db";
import { and, desc, eq, gt, notInArray, sql } from "@cedt-hub/db/orm";
import { z } from "zod";
import { getDb } from "../db";
import { saveTaskSnapshot } from "./tasks";

const { appState, nisitezForm } = schema;

const text = (max: number) => z.string().max(max);

/**
 * What the extension's Nisitez collector may send. A list left out (its page failed to load)
 * keeps what is stored, so a partial visit never deletes rows.
 */
export const nisitezData = z.strictObject({
  forms: z
    .array(
      z.strictObject({
        uuid: z.string().regex(/^[0-9A-Za-z-]{1,64}$/),
        title: text(300).min(1),
        type: text(100),
        sentAt: text(60),
        answered: z.boolean(),
      }),
    )
    .max(300)
    .optional(),
  links: z
    .array(z.strictObject({ title: text(300), url: text(2000), description: text(1000) }))
    .max(MAX_LINKS * 2)
    .optional(),
});
export type NisitezData = z.infer<typeof nisitezData>;

const linksKey = (userId: string) => `nisitez.links:${userId}`;

/** Store the inbox and links snapshot. Unanswered forms are tasks; answered or gone ones are done. */
export async function saveNisitez(userId: string, data: NisitezData) {
  const db = getDb();
  await db.transaction(async (tx) => {
    if (data.forms) {
      // One row per uuid (a repeated uuid would fail the upsert).
      const unique = [...new Map(data.forms.map((f) => [f.uuid, f])).values()];
      const forms = unique.map((f) => ({
        userId,
        uuid: f.uuid,
        title: f.title.trim(),
        type: f.type.trim(),
        sentOn: parseThaiDate(f.sentAt),
        answered: f.answered,
      }));
      if (forms.length > 0)
        await tx
          .insert(nisitezForm)
          .values(forms)
          .onConflictDoUpdate({
            target: [nisitezForm.userId, nisitezForm.uuid],
            set: {
              title: sql`excluded.title`,
              type: sql`excluded.type`,
              sentOn: sql`excluded.sent_on`,
              answered: sql`excluded.answered`,
              updatedAt: new Date(),
            },
          });
      const keep = forms.map((f) => f.uuid);
      // A form gone from the inbox is kept as answered (its task is completed below), so its
      // firstSeenAt survives and it never comes back as "new" if a later snapshot lists it again.
      await tx
        .update(nisitezForm)
        .set({ answered: true, updatedAt: new Date() })
        .where(
          and(
            eq(nisitezForm.userId, userId),
            keep.length ? notInArray(nisitezForm.uuid, keep) : undefined,
          ),
        );
      await saveTaskSnapshot(
        userId,
        "nisitez",
        forms.map((f) => ({
          sourceId: f.uuid,
          title: f.title,
          url: nisitezFormUrl(f.uuid),
          done: f.answered,
        })),
        { onMissing: "complete" },
        tx,
      );
    }
    if (data.links) {
      const value = JSON.stringify(cleanLinks(data.links));
      await tx
        .insert(appState)
        .values({ key: linksKey(userId), value })
        .onConflictDoUpdate({ target: appState.key, set: { value, updatedAt: new Date() } });
    }
  });
  return countNisitez(userId);
}

export async function countNisitez(userId: string) {
  const [r] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(nisitezForm)
    .where(eq(nisitezForm.userId, userId));
  return r?.n ?? 0;
}

const formFields = {
  uuid: nisitezForm.uuid,
  title: nisitezForm.title,
  type: nisitezForm.type,
  sentOn: nisitezForm.sentOn,
  answered: nisitezForm.answered,
};

/** The user's forms, newest first (the assistant's nisitez_forms tool). */
export async function listNisitezForms(userId: string, limit = 50) {
  return getDb()
    .select(formFields)
    .from(nisitezForm)
    .where(eq(nisitezForm.userId, userId))
    .orderBy(desc(nisitezForm.sentOn), desc(nisitezForm.firstSeenAt))
    .limit(limit);
}

/** Unanswered forms first seen after `since` (the dashboard banner); `total` counts past the limit. */
export async function newNisitezForms(userId: string, since: Date) {
  const rows = await getDb()
    .select({ ...formFields, total: sql<number>`(count(*) over ())::int` })
    .from(nisitezForm)
    .where(
      and(
        eq(nisitezForm.userId, userId),
        eq(nisitezForm.answered, false),
        gt(nisitezForm.firstSeenAt, since),
      ),
    )
    .orderBy(desc(nisitezForm.firstSeenAt))
    .limit(20);
  return rows.map((f) => ({ ...f, url: nisitezFormUrl(f.uuid) }));
}

/** The program's systems imported from Nisitez, re-checked on read (http/https only). */
export async function nisitezLinks(userId: string): Promise<NisitezLink[]> {
  const [r] = await getDb()
    .select({ value: appState.value })
    .from(appState)
    .where(eq(appState.key, linksKey(userId)));
  try {
    const v: unknown = JSON.parse(r?.value ?? "[]");
    return Array.isArray(v) ? cleanLinks(v) : [];
  } catch {
    return [];
  }
}
