import { describe, expect, it } from "vitest";
import { cunetEmail, parseStudentId } from "./cunet";

describe("CUNET student ID", () => {
  it("accepts exactly 10 digits, trimmed", () => {
    expect(parseStudentId("6900000000")).toBe("6900000000");
    expect(parseStudentId(" 6900000000 ")).toBe("6900000000");
  });

  it("rejects wrong lengths, letters and non-strings", () => {
    for (const bad of [
      "690000000",
      "69000000000",
      "69000000ab",
      "",
      "６９００００００００",
      null,
      6900000000,
    ]) {
      expect(parseStudentId(bad)).toBeNull();
    }
  });

  it("maps to the Chula student email", () => {
    expect(cunetEmail("6900000000")).toBe("6900000000@student.chula.ac.th");
  });
});
