/**
 * Talent Journey (talent.cedt.community). The home page's bootstrap endpoint is public: it lists
 * upcoming activities without any login. Override the host with TALENT_BASE_URL (local mock).
 */
export function talentBaseUrl() {
  return (process.env.TALENT_BASE_URL ?? "https://talent.cedt.community").replace(/\/$/, "");
}

/** Activities always link to the real site. */
export const TALENT_HOME = "https://talent.cedt.community/";
/** Where a student submits and tracks score requests. */
export const TALENT_REQUESTS_URL = `${TALENT_HOME}score-requests`;

type Scalar = string | number | null | undefined;

export interface TalentActivityRaw {
  activityId?: Scalar;
  name?: Scalar;
  date?: Scalar;
  startTime?: Scalar;
  endTime?: Scalar;
  organization?: Scalar | { name?: Scalar; organizationName?: Scalar };
  activityStatus?: Scalar;
  currentParticipants?: Scalar;
  maxParticipants?: Scalar;
  posterUrl?: Scalar | Scalar[];
}

export interface TalentBootstrap {
  success?: boolean;
  data?: { activities?: TalentActivityRaw[]; recruitingClubs?: unknown };
}

export interface NormalizedTalentActivity {
  activityId: number;
  name: string;
  organization: string | null;
  startsAt: Date;
  endsAt: Date;
  status: string | null;
  participants: number | null;
  maxParticipants: number | null;
  posterUrl: string | null;
}

const str = (v: Scalar) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
};
const int = (v: Scalar) => {
  const s = str(v);
  if (s === null) return null;
  const n = Number(s);
  return Number.isInteger(n) ? n : null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;

/** "2026-11-20" + "13:00:00" in Bangkok (UTC+7, no DST) -> instant. */
export function bangkokInstant(date: string, time: string): Date | null {
  if (!DATE_RE.test(date) || !TIME_RE.test(time)) return null;
  const d = new Date(`${date}T${time.length === 5 ? `${time}:00` : time}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function normalizeTalentActivities(body: TalentBootstrap): NormalizedTalentActivity[] {
  const out: NormalizedTalentActivity[] = [];
  const seen = new Set<number>();
  for (const a of body.data?.activities ?? []) {
    const id = int(a.activityId);
    const date = str(a.date);
    if (id === null || !date || seen.has(id)) continue;
    const startsAt = bangkokInstant(date, str(a.startTime) ?? "00:00:00");
    if (!startsAt) continue;
    let endsAt = bangkokInstant(date, str(a.endTime) ?? "");
    if (!endsAt || endsAt <= startsAt) endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
    const org =
      typeof a.organization === "object" && a.organization !== null
        ? (str(a.organization.name) ?? str(a.organization.organizationName))
        : str(a.organization as Scalar);
    const poster = Array.isArray(a.posterUrl) ? str(a.posterUrl[0]) : str(a.posterUrl);
    seen.add(id);
    out.push({
      activityId: id,
      name: str(a.name) ?? `Activity ${id}`,
      organization: org,
      startsAt,
      endsAt,
      status: str(a.activityStatus),
      participants: int(a.currentParticipants),
      maxParticipants: int(a.maxParticipants),
      // Relative poster paths are on the real site.
      posterUrl: poster ? new URL(poster, TALENT_HOME).toString() : null,
    });
  }
  return out;
}

export interface TalentClub {
  name: string;
  url: string | null;
  description: string | null;
}

const httpUrl = (v: Scalar) => {
  const s = str(v);
  if (!s) return null;
  try {
    const u = new URL(s, TALENT_HOME);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

/**
 * Clubs recruiting now, from the public bootstrap. Unknown or hostile entries are skipped.
 * shortcut: the field names are guessed (name/clubName, url/link); confirm against the live feed.
 */
export function normalizeTalentClubs(body: TalentBootstrap): TalentClub[] {
  const raw = body.data?.recruitingClubs;
  if (!Array.isArray(raw)) return [];
  const out: TalentClub[] = [];
  for (const c of raw.slice(0, 50)) {
    if (typeof c !== "object" || c === null) continue;
    const r = c as Record<string, Scalar>;
    const name = str(r.name) ?? str(r.clubName);
    if (!name) continue;
    out.push({
      name: name.slice(0, 200),
      url: httpUrl(r.url) ?? httpUrl(r.link),
      description: str(r.description)?.slice(0, 300) ?? null,
    });
  }
  return out;
}

/** Score-request steps, confirmed from Talent's page bundle: 0 cancelled, 1 draft, 2-3 review, 4 done. */
export type TalentStatus = "Cancelled" | "Draft" | "Under review" | "Done";

export function talentStatusLabel(step: number): TalentStatus {
  if (step === 1) return "Draft";
  if (step === 2 || step === 3) return "Under review";
  if (step === 4) return "Done";
  return "Cancelled";
}

/** This term's points (done requests only) and what is pending. Cancelled ones count nowhere. */
export function summarizeTalentRequests(rows: { step: number; score: number | null }[]) {
  let points = 0;
  let review = 0;
  let draft = 0;
  for (const r of rows) {
    const s = talentStatusLabel(r.step);
    if (s === "Done") points += r.score ?? 0;
    else if (s === "Under review") review++;
    else if (s === "Draft") draft++;
  }
  // Scores can be fractional hours; 1.1 + 2.2 must not print as 3.3000000000000003.
  return { points: Math.round(points * 100) / 100, review, draft };
}

/** The public bootstrap: upcoming activities and recruiting clubs. */
export async function fetchTalentBootstrap(fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl(`${talentBaseUrl()}/api/v2/home/bootstrap`, {
    headers: {
      Accept: "application/json",
      "User-Agent": "CEDT-Hub (+https://hub.witsanupong-kolakul.com)",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Talent Journey ${res.status}`);
  const body = (await res.json()) as TalentBootstrap;
  return { activities: normalizeTalentActivities(body), clubs: normalizeTalentClubs(body) };
}
