/**
 * Nisitez (nisitez.siamcodex.com). The browser extension reads the inbox and the program's links
 * pages in the student's own session (apps/extension/collectors/nisitez.js) and sends only these
 * fields; the portal home (grades) is never read. Links point at the real site.
 */
export const NISITEZ_HOME = "https://nisitez.siamcodex.com";

export const nisitezFormUrl = (uuid: string) =>
  `${NISITEZ_HOME}/portal/inbox/${encodeURIComponent(uuid)}`;

/** A staff form in the inbox, as the collector sends it. `sentAt` is the Thai text, e.g. "4 พ.ย. 2569". */
export interface NisitezFormRaw {
  uuid: string;
  title: string;
  type: string;
  sentAt: string;
  answered: boolean;
}

export interface NisitezLink {
  title: string;
  url: string;
  description: string;
}

const THAI_MONTHS = [
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค.",
];

/**
 * "4 พ.ย. 2569" (Buddhist era, short month) to "2026-11-04"; null if it isn't one.
 * A year below 2400 is taken as already Common Era.
 */
export function parseThaiDate(text: string): string | null {
  const m = /(\d{1,2})\s*([฀-๿.]+)\s*(\d{4})/.exec(text.slice(0, 200));
  if (!m) return null;
  const month = THAI_MONTHS.indexOf(m[2] as string) + 1;
  const day = Number(m[1]);
  let year = Number(m[3]);
  if (year >= 2400) year -= 543;
  if (month === 0 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1) return null; // 31 ก.พ.
  return d.toISOString().slice(0, 10);
}

/** An http(s) URL, else null. Links render as hrefs in the launcher: never `javascript:`. */
export function safeHttpUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export const MAX_LINKS = 50;

/** Keep http(s) links only, deduplicated by URL, trimmed and capped. */
export function cleanLinks(links: readonly Partial<NisitezLink>[]): NisitezLink[] {
  const out: NisitezLink[] = [];
  const seen = new Set<string>();
  for (const l of links) {
    const url = typeof l.url === "string" ? safeHttpUrl(l.url) : null;
    const title = typeof l.title === "string" ? l.title.trim().slice(0, 200) : "";
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const description = typeof l.description === "string" ? l.description.trim() : "";
    out.push({ title, url, description: description.slice(0, 300) });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}
