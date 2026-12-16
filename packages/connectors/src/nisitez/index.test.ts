import { describe, expect, it } from "vitest";
import { cleanLinks, MAX_LINKS, nisitezFormUrl, parseThaiDate, safeHttpUrl } from "./index";

describe("nisitez", () => {
  it("parses Thai Buddhist-era short dates", () => {
    expect(parseThaiDate("4 พ.ย. 2569")).toBe("2026-11-04");
    expect(parseThaiDate("ส่งเมื่อ 15 ม.ค. 2570")).toBe("2027-01-15");
    expect(parseThaiDate("29 ก.พ. 2567")).toBe("2024-02-29");
    expect(parseThaiDate("1 ธ.ค. 2026")).toBe("2026-12-01");
  });

  it("hostile or unknown dates are null, never a throw", () => {
    for (const s of ["", "4 Nov 2569", "31 ก.พ. 2569", "0 พ.ย. 2569", "x".repeat(10_000), "๔ พ.ย."])
      expect(parseThaiDate(s)).toBeNull();
  });

  it("keeps only http(s) links, deduplicated and capped", () => {
    const links = cleanLinks([
      { title: " Reg Chula ", url: "https://www.reg.chula.ac.th/", description: "Registration" },
      { title: "Bad", url: "javascript:alert(1)", description: "" },
      { title: "Data", url: "data:text/html,hi", description: "" },
      { title: "Dup", url: "https://www.reg.chula.ac.th/", description: "" },
      { title: "", url: "https://example.org/", description: "" },
      { title: "Wiki", url: "http://wiki.example.org/x", description: undefined },
      { title: "Broken", url: "not a url", description: "" },
    ]);
    expect(links).toEqual([
      { title: "Reg Chula", url: "https://www.reg.chula.ac.th/", description: "Registration" },
      { title: "Wiki", url: "http://wiki.example.org/x", description: "" },
    ]);
    const many = Array.from({ length: 80 }, (_, i) => ({
      title: `L${i}`,
      url: `https://example.org/${i}`,
    }));
    expect(cleanLinks(many)).toHaveLength(MAX_LINKS);
    expect(safeHttpUrl("JavaScript:alert(1)")).toBeNull();
  });

  it("form urls stay on the inbox path", () => {
    expect(nisitezFormUrl("../portal")).toBe(
      "https://nisitez.siamcodex.com/portal/inbox/..%2Fportal",
    );
  });
});
