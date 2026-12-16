/** Display names: the only identity other students ever see. Pure, so it is unit-tested. */

export const NAME_MIN = 3;
export const NAME_MAX = 24;

// Zero-width and invisible characters someone could use to fake a taken name.
const INVISIBLE =
  /[\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF]|\u034F/g;
const ALLOWED = /^[\p{L}\p{M}\p{Nd} ._-]+$/u;
// Substrings that are never allowed, and words reserved only as a whole word ("Modern" is fine).
const RESERVED_ANYWHERE = ["admin", "moderator", "cedt", "ผู้ดูแล"];
const RESERVED_WORDS = ["mod", "mods", "staff"];

/** NFKC, invisible characters removed, spaces collapsed. This is the name that is stored. */
export function normalizeName(raw: string): string {
  return raw.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
}

/** The case-insensitive uniqueness key. */
export const nameKey = (raw: string) => normalizeName(raw).toLowerCase();

export type NameCheck = { ok: true; name: string; key: string } | { ok: false; error: string };

export function validateDisplayName(raw: unknown): NameCheck {
  const name = normalizeName(typeof raw === "string" ? raw : "");
  const key = name.toLowerCase();
  const length = [...name].length;
  if (length < NAME_MIN || length > NAME_MAX) {
    return { ok: false, error: `Display names must be ${NAME_MIN} to ${NAME_MAX} characters.` };
  }
  // A run of 8+ digits, even split by separators, could be (part of) a student ID.
  if (name.includes("@") || /\p{Nd}{8,}/u.test(name.replace(/[\s._-]/g, ""))) {
    return { ok: false, error: "Display names can't look like a student ID or email." };
  }
  if (!ALLOWED.test(name)) {
    return { ok: false, error: "Use letters, numbers, spaces, dots, dashes or underscores." };
  }
  const compact = key.replace(/[\s._-]/g, "");
  if (
    RESERVED_ANYWHERE.some((w) => compact.includes(w)) ||
    key.split(/[\s._-]+/).some((w) => RESERVED_WORDS.includes(w)) ||
    RESERVED_WORDS.includes(compact)
  ) {
    return { ok: false, error: "That name is reserved." };
  }
  return { ok: true, name, key };
}

const STUDENT_EMAIL = /^(\d{10})@student\.chula\.ac\.th$/i;

/** The 10-digit student ID behind a Chula student email, or null. Never shown to anyone. */
export function studentKeyFromEmail(email: string | null | undefined): string | null {
  return STUDENT_EMAIL.exec(email?.trim() ?? "")?.[1] ?? null;
}
