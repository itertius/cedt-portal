import { describe, expect, it } from "vitest";
import { INVITE_TTL_MS, signInvite, verifyInvite } from "./invite";

const G = "11111111-2222-4333-8444-555555555555";
const KEY = "test-secret";

describe("invite tokens", () => {
  it("round-trips the group and version, with no user data", () => {
    const t = signInvite(G, 3, KEY, 0);
    expect(t.split(".")).toHaveLength(4);
    expect(verifyInvite(t, KEY, 1000)).toEqual({ groupId: G, version: 3 });
  });

  it("expires after 7 days", () => {
    const t = signInvite(G, 1, KEY, 0);
    expect(verifyInvite(t, KEY, INVITE_TTL_MS - 1000)).not.toBeNull();
    expect(verifyInvite(t, KEY, INVITE_TTL_MS)).toBeNull();
  });

  it("rejects tampering, other secrets and junk", () => {
    const t = signInvite(G, 1, KEY, 0);
    const [g, v, exp, sig] = t.split(".");
    expect(verifyInvite(t, "other-secret", 0)).toBeNull();
    expect(verifyInvite(`${g}.2.${exp}.${sig}`, KEY, 0)).toBeNull();
    expect(verifyInvite(`${g}.${v}.${Number(exp) + 1}.${sig}`, KEY, 0)).toBeNull();
    const other = "99999999-2222-4333-8444-555555555555";
    expect(verifyInvite(`${other}.${v}.${exp}.${sig}`, KEY, 0)).toBeNull();
    expect(verifyInvite(`${t}x`, KEY, 0)).toBeNull();
    for (const junk of [undefined, 42, "", "a.b.c.d", "x".repeat(500)]) {
      expect(verifyInvite(junk, KEY, 0)).toBeNull();
    }
  });
});
