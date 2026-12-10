import "server-only";
import { mcvLogin } from "@cedt-hub/connectors/mcv-session";
import { schema } from "@cedt-hub/db";
import { eq, sql } from "@cedt-hub/db/orm";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, formCsrfMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { after } from "next/server";
import { z } from "zod";
import { isEmailAllowed } from "../allowlist";
import { getDb } from "../db";
import { mcvPasswordSyncAllowed } from "../mcv/password-sync";
import { storeMcvLogin, syncMcvSession } from "../sync/mcv-session";

export const CUNET_PROVIDER_ID = "cunet";
export const CU_STUDENT_DOMAIN = "student.chula.ac.th";

/** Per student ID, on top of Better Auth's per-IP limit: IPs are cheap, an ID is the target. */
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW = "15 minutes";

/** A Chula student ID is exactly 10 digits. Returns null for anything else. */
export function parseStudentId(raw: unknown) {
  const id = typeof raw === "string" ? raw.trim() : "";
  return /^\d{10}$/.test(id) ? id : null;
}

export const cunetEmail = (studentId: string) => `${studentId}@${CU_STUDENT_DOMAIN}`;

/** Count one login attempt for this ID; false once it is over the limit for the window. */
export async function takeLoginAttempt(studentId: string) {
  const { appState } = schema;
  const [row] = await getDb()
    .insert(appState)
    .values({ key: `cunet-attempts:${studentId}`, value: "1" })
    .onConflictDoUpdate({
      target: appState.key,
      set: {
        value: sql`case when ${appState.updatedAt} < now() - ${ATTEMPT_WINDOW}::interval then '1' else (${appState.value}::int + 1)::text end`,
        updatedAt: sql`case when ${appState.updatedAt} < now() - ${ATTEMPT_WINDOW}::interval then now() else ${appState.updatedAt} end`,
      },
    })
    .returning({ value: appState.value });
  return Number(row?.value) <= MAX_ATTEMPTS;
}

export async function clearLoginAttempts(studentId: string) {
  await getDb()
    .delete(schema.appState)
    .where(eq(schema.appState.key, `cunet-attempts:${studentId}`));
}

// One message for a wrong password, an uninvited ID and a CU-SSO failure, so the answer never
// tells an attacker which IDs are invited.
const rejected = () =>
  new APIError("UNAUTHORIZED", {
    code: "INVALID_CUNET_LOGIN",
    message: "Student ID or password is incorrect.",
  });

/**
 * "Log in with CUNET": POST /api/auth/sign-in/cunet {studentId, password}.
 * The password is checked by logging in to MyCourseVille through CU-SSO. It is never logged, and
 * stored (encrypted) only when MCV password sync is on for this account.
 */
export const cunetLogin = () =>
  ({
    id: "cunet-login",
    endpoints: {
      signInCunet: createAuthEndpoint(
        "/sign-in/cunet",
        {
          method: "POST",
          use: [formCsrfMiddleware],
          body: z.object({ studentId: z.string(), password: z.string() }),
        },
        async (ctx) => {
          const studentId = parseStudentId(ctx.body.studentId);
          const password = ctx.body.password;
          if (!studentId || !password || password.length > 256) throw rejected();
          const email = cunetEmail(studentId);
          // Counted before the invite check, so a 429 never tells invited IDs from uninvited ones.
          if (!(await takeLoginAttempt(studentId))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              code: "TOO_MANY_ATTEMPTS",
              message: "Too many attempts. Try again later.",
            });
          }
          // An uninvited student's password is never sent anywhere.
          if (!isEmailAllowed(email)) throw rejected();

          let jar: Awaited<ReturnType<typeof mcvLogin>>;
          try {
            jar = await mcvLogin(studentId, password);
          } catch (err) {
            // Only the error class: a message or cause could echo the form data.
            console.error("CUNET login failed:", err instanceof Error ? err.name : "unknown");
            throw rejected();
          }
          await clearLoginAttempts(studentId);

          const db = ctx.context.internalAdapter;
          const key = { providerId: CUNET_PROVIDER_ID, accountId: studentId };
          const linked = await db.findAccountByKey(key);
          let user = linked ? await db.findUserById(linked.userId) : null;
          if (!user) {
            // CU-SSO just proved the student owns this ID, so its email is verified.
            user =
              (await db.findUserByEmail(email))?.user ??
              (await db.createUser(
                { email, name: studentId, emailVerified: true },
                { method: CUNET_PROVIDER_ID },
              ));
            if (!linked) await db.createAccount({ ...key, userId: user.id });
          }

          const session = await db.createSession(user.id);
          if (!session) throw rejected();
          await setSessionCookie(ctx, { session, user });

          // Needs both MCV_PASSWORD_SYNC_EMAILS and CREDENTIAL_ENCRYPTION_KEY (checked inside).
          // MCV sync is a side effect: if storing fails, the login still succeeded.
          if (mcvPasswordSyncAllowed(user.email)) {
            const userId = user.id;
            try {
              await storeMcvLogin(userId, studentId, password, jar);
              after(() => syncMcvSession(userId, { force: true }));
            } catch (err) {
              console.error(
                "CUNET: storing the MCV login failed:",
                err instanceof Error ? err.name : "unknown",
              );
            }
          }
          return ctx.json({ ok: true });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
