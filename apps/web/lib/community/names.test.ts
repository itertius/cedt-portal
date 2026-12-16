import { describe, expect, it } from "vitest";
import { nameKey, studentKeyFromEmail, validateDisplayName } from "./names";

const error = (raw: string) => {
  const r = validateDisplayName(raw);
  return r.ok ? null : r.error;
};

describe("display names", () => {
  it("accepts ordinary English and Thai names", () => {
    expect(validateDisplayName("  Alpha   Wolf ")).toEqual({
      ok: true,
      name: "Alpha Wolf",
      key: "alpha wolf",
    });
    expect(validateDisplayName("แมวส้ม_2568").ok).toBe(true);
    expect(validateDisplayName("Modern-Art").ok).toBe(true);
  });

  it("rejects names that look like a student ID or an email", () => {
    const msg = "Display names can't look like a student ID or email.";
    expect(error("6900000010")).toBe(msg);
    expect(error("a@x.com")).toBe(msg);
    expect(error("me＠chula")).toBe(msg); // fullwidth @ becomes @ under NFKC
    expect(error("6900-0000-10")).toBe(msg);
    expect(error("id ６９００００００１０")).toBe(msg); // fullwidth digits
    expect(error("๖๙๐๐๐๐๐๐๑๐")).toBe(msg); // Thai digits
    expect(error("year 2568")).toBeNull();
  });

  it("enforces the length after stripping invisible characters", () => {
    expect(error("ab")).toMatch(/3 to 24/);
    expect(error("a\u200Bb")).toMatch(/3 to 24/);
    expect(error("x".repeat(25))).toMatch(/3 to 24/);
    expect(error("x".repeat(24))).toBeNull();
  });

  it("rejects symbols and reserved words", () => {
    expect(error("<script>")).toMatch(/letters/);
    expect(error("Admin")).toBe("That name is reserved.");
    expect(error("the mod")).toBe("That name is reserved.");
    expect(error("Staff")).toBe("That name is reserved.");
    expect(error("C.E.D.T team")).toBe("That name is reserved.");
    expect(error("ผู้ดูแลระบบ")).toBe("That name is reserved.");
  });

  it("keys are case-insensitive and ignore invisible characters", () => {
    expect(nameKey("ALPHA")).toBe(nameKey("alpha"));
    expect(nameKey("al\u200Dpha")).toBe("alpha");
    expect(nameKey("Ａｌｐｈａ")).toBe("alpha");
  });

  it("finds the student key only in a Chula student email", () => {
    expect(studentKeyFromEmail("6900000010@student.chula.ac.th")).toBe("6900000010");
    expect(studentKeyFromEmail("6900000010@gmail.com")).toBeNull();
    expect(studentKeyFromEmail("mcv-1@mcv.invalid")).toBeNull();
    expect(studentKeyFromEmail(null)).toBeNull();
  });
});
