import "server-only";
import { schema } from "@cedt-hub/db";
import { eq, inArray } from "@cedt-hub/db/orm";
import { verifiedEmailAllowed } from "../allowlist";
import { getDb } from "../db";

type GateUser = { email?: string | null; emailVerified?: boolean | null };

/** AI (chat, briefing) is only for AI_ALLOWED_EMAILS. Empty means nobody. Read per call. */
export const aiAllowed = (user: GateUser | null | undefined) =>
  verifiedEmailAllowed(user, process.env.AI_ALLOWED_EMAILS);

/** The subset of `userIds` allowed to use AI. */
export async function aiAllowedIds(userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await getDb()
    .select({
      id: schema.user.id,
      email: schema.user.email,
      emailVerified: schema.user.emailVerified,
    })
    .from(schema.user)
    .where(inArray(schema.user.id, userIds));
  return rows.filter(aiAllowed).map((r) => r.id);
}

export async function aiAllowedUser(userId: string) {
  const [u] = await getDb()
    .select({ email: schema.user.email, emailVerified: schema.user.emailVerified })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  return aiAllowed(u);
}
