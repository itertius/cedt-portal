import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";

// Fonts are self-hosted (latin/thai subsets from Google Fonts, SIL Open Font License), copied from
// the owner's portfolio so the hub and the portfolio share one voice. See DESIGN.md.
const unbounded = localFont({
  src: "./fonts/unbounded-latin.woff2",
  weight: "200 900",
  variable: "--font-display",
  display: "swap",
});
const manrope = localFont({
  src: "./fonts/manrope-latin.woff2",
  weight: "200 800",
  variable: "--font-text",
  display: "swap",
});
// Unbounded and Manrope have no Thai glyphs; Thai text falls through to this face per glyph.
const notoThai = localFont({
  src: "./fonts/noto-sans-thai-thai.woff2",
  weight: "100 900",
  variable: "--font-thai",
  display: "swap",
});

export const metadata: Metadata = {
  title: "CEDT Hub",
  description: "One place for every CEDT platform.",
};

// Applies the saved theme (or the system preference) before first paint, so there is no flash.
const themeScript = `(function(){try{var t=localStorage.getItem("theme");if(t!=="dark"&&t!=="light"){t=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"}document.documentElement.setAttribute("data-theme",t)}catch(e){document.documentElement.setAttribute("data-theme","dark")}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${unbounded.variable} ${manrope.variable} ${notoThai.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: static, no user input */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
