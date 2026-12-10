import "server-only";
import { schema } from "@cedt-hub/db";
import { eq } from "@cedt-hub/db/orm";
import { getDb } from "../db";
import { fail, type Result } from "./access";
import { studentKeyFromEmail, validateDisplayName } from "./names";

const { profile } = schema;

/**
 * Join the community: pick a display name and accept the rules. The name is fixed afterwards
 * (only the owner renames, by hand). One profile per student ID across logins.
 */
export async function createProfile(
  user: { id: string; email: string },
  input: { displayName?: unknown; accept?: unknown },
): Promise<Result> {
  if (input.accept !== true) return fail(400, "Accept the community rules to join.");
  const name = validateDisplayName(input.displayName);
  if (!name.ok) return fail(400, name.error);
  try {
    const rows = await getDb()
      .insert(profile)
      .values({
        userId: user.id,
        displayName: name.name,
        displayKey: name.key,
        studentKey: studentKeyFromEmail(user.email),
        acceptedRulesAt: new Date(),
      })
      .onConflictDoNothing({ target: profile.userId })
      .returning({ userId: profile.userId });
    if (rows.length === 0) return fail(409, "You already joined.");
    return { ok: true };
  } catch (err) {
    const constraint =
      (err as { cause?: { constraint_name?: string }; constraint_name?: string })?.cause
        ?.constraint_name ?? (err as { constraint_name?: string }).constraint_name;
    if (constraint === "profile_display_key_unique") return fail(409, "That name is taken.");
    if (constraint === "profile_student_key_unique") {
      return fail(409, "Your student ID already has a community profile on another login.");
    }
    throw err;
  }
}

export async function hasProfile(userId: string) {
  const [p] = await getDb()
    .select({ userId: profile.userId })
    .from(profile)
    .where(eq(profile.userId, userId));
  return Boolean(p);
}
