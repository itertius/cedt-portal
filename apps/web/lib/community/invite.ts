import { createHmac, timingSafeEqual } from "node:crypto";

/** Invite links last 7 days. */
export const INVITE_TTL_MS = 7 * 86_400_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const mac = (payload: string, secret: string) =>
  createHmac("sha256", secret).update(`group-invite:${payload}`).digest("base64url");

/**
 * `groupId.version.expiresAtSeconds.signature`. No user data: anyone holding the link can join
 * until it expires or the owner bumps `inviteVersion` ("New link").
 */
export function signInvite(
  groupId: string,
  version: number,
  secret: string,
  now = Date.now(),
): string {
  const payload = `${groupId}.${version}.${Math.floor((now + INVITE_TTL_MS) / 1000)}`;
  return `${payload}.${mac(payload, secret)}`;
}

/** The group and version a token names, or null if it is malformed, forged or expired. */
export function verifyInvite(
  token: unknown,
  secret: string,
  now = Date.now(),
): { groupId: string; version: number } | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [groupId, v, exp, sig] = parts as [string, string, string, string];
  if (!UUID.test(groupId) || !/^\d{1,9}$/.test(v) || !/^\d{1,12}$/.test(exp)) return null;
  const want = Buffer.from(mac(`${groupId}.${v}.${exp}`, secret));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (Number(exp) * 1000 <= now) return null;
  return { groupId, version: Number(v) };
}
