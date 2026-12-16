import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

const html = (src: string, ugc = true) =>
  renderToStaticMarkup(createElement(Markdown, { ugc } as Parameters<typeof Markdown>[0], src));

describe("Markdown sanitizing (notes and community)", () => {
  it("shows raw HTML as text, never as elements", () => {
    const out = html(
      `<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<a href="javascript:alert(1)">x</a>`,
    );
    expect(out).not.toMatch(/<script|<img|<a href="javascript/i);
    expect(out).toContain("&lt;script&gt;");
  });

  it("drops javascript: and data: link targets", () => {
    for (const ugc of [true, false]) {
      const out = html(
        "[x](javascript:alert(1)) [y](JaVaScRiPt:alert(1)) [z](data:text/html,hi)",
        ugc,
      );
      expect(out).not.toMatch(/javascript:/i);
      expect(out).not.toMatch(/href="data:/i);
    }
  });

  it("community links are nofollow ugc; images become links (no tracking pixel)", () => {
    const out = html("[site](https://example.com) ![pixel](https://tracker.example/p.png)");
    expect(out).toContain('rel="nofollow ugc noopener noreferrer"');
    expect(out).not.toContain("<img");
    expect(out).toContain('href="https://tracker.example/p.png"');
    expect(out).toContain(">pixel</a>");
    expect(html("![x](javascript:alert(1))")).not.toMatch(/javascript:/i);
  });

  it("notes keep images", () => {
    expect(html("![a](https://example.com/a.png)", false)).toContain("<img");
  });
});
