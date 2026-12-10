import { describe, expect, it } from "vitest";
import { isEmailAllowed, parseAllowlist, verifiedEmailAllowed } from "./allowlist";

describe("Google sign-up allowlist", () => {
  const list = parseAllowlist(" Me@Gmail.com, friend@example.com\n@student.chula.ac.th  junk ");

  it("parses emails and @domains, ignoring junk", () => {
    expect(list).toEqual(["me@gmail.com", "friend@example.com", "@student.chula.ac.th"]);
  });

  it("matches exact emails case-insensitively", () => {
    expect(isEmailAllowed("ME@gmail.COM", list)).toBe(true);
    expect(isEmailAllowed("other@gmail.com", list)).toBe(false);
  });

  it("matches whole domains, but not look-alike domains", () => {
    expect(isEmailAllowed("6900000001@student.chula.ac.th", list)).toBe(true);
    expect(isEmailAllowed("x@evil-student.chula.ac.th", list)).toBe(false);
    expect(isEmailAllowed("x@student.chula.ac.th.evil.com", list)).toBe(false);
  });

  it("rejects empty input and an empty list", () => {
    expect(isEmailAllowed(null, list)).toBe(false);
    expect(isEmailAllowed("not-an-email", list)).toBe(false);
    expect(isEmailAllowed("me@gmail.com", [])).toBe(false);
  });
});

describe("verified-email gates (AI_ALLOWED_EMAILS, MODERATOR_EMAILS)", () => {
  const me = { email: "me@gmail.com", emailVerified: true };

  it("fail closed when the list is empty or missing", () => {
    expect(verifiedEmailAllowed(me, "")).toBe(false);
    expect(verifiedEmailAllowed(me, undefined)).toBe(false);
    expect(verifiedEmailAllowed(null, "me@gmail.com")).toBe(false);
  });

  it("match only verified emails", () => {
    expect(verifiedEmailAllowed(me, "me@gmail.com")).toBe(true);
    expect(verifiedEmailAllowed({ ...me, emailVerified: false }, "me@gmail.com")).toBe(false);
    expect(verifiedEmailAllowed({ email: "x@mcv.invalid" }, "x@mcv.invalid")).toBe(false);
  });
});
