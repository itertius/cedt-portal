import "server-only";
import { schema } from "@cedt-hub/db";
import { eq, sql } from "@cedt-hub/db/orm";
import { getDb } from "../db";

/**
 * The one place group sessions reach calendars. After any change to a group's sessions or members
 * (session create/update/delete, join, leave, group delete, ban/unban) this makes every member's
 * copies match: one `event` per (member, session), source "group", sourceId `groupId:sessionId`.
 * Banned members get no copies. Copies are read-only (calendar edits only touch source "hub")
 * and are never pushed to Google (lib/sync/gcal.ts pushes source "hub" only), so a group's
 * schedule never leaves the hub.
 */
export async function syncGroupCopies(groupId: string) {
  const db = getDb();
  const prefix = `${groupId}:`;
  await db.execute(sql`
    insert into event (user_id, source, source_id, title, description, location, starts_at, ends_at, url)
    select m.user_id, 'group'::source, ${prefix}::text || s.id::text, s.title, 'Study group: ' || g.name,
           s.location, s.starts_at, s.ends_at, '/community/groups/' || g.id::text
    from group_session s
    join study_group g on g.id = s.group_id
    join group_member m on m.group_id = s.group_id
    join profile p on p.user_id = m.user_id and p.banned_at is null
    where s.group_id = ${groupId}
    on conflict (user_id, source, source_id) do update set
      title = excluded.title, description = excluded.description, location = excluded.location,
      starts_at = excluded.starts_at, ends_at = excluded.ends_at, url = excluded.url,
      updated_at = now()`);
  // shortcut: scans the group-sourced events by prefix; add an index on (source, source_id) if
  // group copies ever number in the hundreds of thousands.
  await db.execute(sql`
    delete from event e
    where e.source = 'group'::source and starts_with(e.source_id, ${prefix}::text)
      and not exists (
        select 1 from group_session s
        join group_member m on m.group_id = s.group_id
        join profile p on p.user_id = m.user_id and p.banned_at is null
        where s.group_id = ${groupId} and m.user_id = e.user_id
          and e.source_id = ${prefix}::text || s.id::text)`);
}

/** Re-sync every group a user belongs to (their ban or unban). */
export async function syncUserGroups(userId: string) {
  const rows = await getDb()
    .select({ groupId: schema.groupMember.groupId })
    .from(schema.groupMember)
    .where(eq(schema.groupMember.userId, userId));
  for (const r of rows) await syncGroupCopies(r.groupId);
}
