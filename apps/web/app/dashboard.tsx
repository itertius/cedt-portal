import { PLATFORMS } from "@cedt-hub/connectors";
import { GRADER_HOME, graderProblemUrl } from "@cedt-hub/connectors/grader";
import { TALENT_HOME, TALENT_REQUESTS_URL, talentStatusLabel } from "@cedt-hub/connectors/talent";
import Link from "next/link";
import type { Briefing } from "@/lib/ai/briefing";
import { formatDayKey, todayKey } from "@/lib/calendar/time";
import type { getDashboard } from "@/lib/dashboard";
import { formatDue, relative } from "@/lib/format";
import { MarkSeen, SyncButton, TaskCheckbox } from "./dashboard-client";

type Data = Awaited<ReturnType<typeof getDashboard>>;
type Task = Data["upcoming"][number];

const platformHosts = new Set(PLATFORMS.map((p) => new URL(p.url).hostname));

/** Nisitez links not already in the launcher (stored links are http/https only). */
const importedLinks = (links: Data["nisitez"]["links"]) =>
  links.filter((l) => !platformHosts.has(new URL(l.url).hostname));

function TaskRow({ t, now }: { t: Task; now: Date }) {
  const done = t.completedAt !== null;
  return (
    <li className={done ? "task done" : "task"}>
      <TaskCheckbox id={t.id} done={done} title={t.title} />
      <span className={`tag src-${t.source}`}>{t.source.toUpperCase()}</span>
      <span className="task-title">
        {t.url ? (
          <a href={t.url} target="_blank" rel="noreferrer">
            {t.title}
          </a>
        ) : (
          t.title
        )}
        {t.courseCode ? <span className="muted"> · {t.courseCode}</span> : null}
      </span>
      {t.dueAt ? (
        <span className="due" title={t.dueAt.toISOString()}>
          {formatDue(t.dueAt)} <span className="muted">({relative(t.dueAt, now)})</span>
        </span>
      ) : null}
    </li>
  );
}

function TaskList({
  title,
  tasks,
  now,
  empty,
}: {
  title: string;
  tasks: Task[];
  now: Date;
  empty?: string;
}) {
  if (tasks.length === 0 && !empty) return null;
  return (
    <section className="card">
      <h2>
        {title} <span className="muted">{tasks.length}</span>
      </h2>
      {tasks.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="tasks">
          {tasks.map((t) => (
            <TaskRow key={t.id} t={t} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}

function NisitezBanner({ forms }: { forms: Data["nisitez"]["newForms"] }) {
  if (forms.length === 0) return null;
  return (
    <section className="card alert" aria-labelledby="nisitez-new-h">
      <h2 id="nisitez-new-h">
        New Nisitez forms <span className="muted">{forms[0]?.total ?? forms.length}</span>
      </h2>
      <ul className="tasks">
        {forms.map((f) => (
          <li key={f.uuid} className="task activity">
            <span className="tag">NISITEZ</span>
            <span className="task-title">
              <a href={f.url} target="_blank" rel="noreferrer">
                {f.title}
              </a>
            </span>
            {f.sentOn ? <span className="due">sent {formatDayKey(f.sentOn)}</span> : null}
          </li>
        ))}
      </ul>
      <MarkSeen source="nisitez" label="Nisitez forms" />
    </section>
  );
}

function TalentUpdates({ talent }: { talent: Data["talent"] }) {
  if (!talent?.updates.length) return null;
  return (
    <section className="card alert" aria-labelledby="talent-updates-h">
      <h2 id="talent-updates-h">Talent updates</h2>
      <ul className="tasks">
        {talent.updates.map((r) => (
          <li key={r.id} className="task activity">
            <span className="tag src-talent">TALENT</span>
            <span className="task-title">
              <a href={TALENT_REQUESTS_URL} target="_blank" rel="noreferrer">
                {r.topic}
              </a>
            </span>
            <span className="due">{talentStatusLabel(r.step)}</span>
          </li>
        ))}
      </ul>
      <MarkSeen source="talent" label="Talent updates" />
    </section>
  );
}

function TalentScore({ talent }: { talent: Data["talent"] }) {
  const pending = talent
    ? [
        talent.review ? `${talent.review} under review` : null,
        talent.draft ? `${talent.draft} draft` : null,
      ].filter(Boolean)
    : [];
  return (
    <section className="card" aria-labelledby="talent-score-h">
      <h2 id="talent-score-h">
        Talent score
        {talent ? (
          <span className="muted">
            {" "}
            {talent.semester.year}/{talent.semester.sequence}
          </span>
        ) : null}
      </h2>
      {talent ? (
        <>
          <p>
            <strong>{talent.points}</strong> points this term
            {pending.length ? <span className="muted"> · {pending.join(" · ")}</span> : null}
          </p>
          <p className="small">
            <a href={TALENT_REQUESTS_URL} target="_blank" rel="noreferrer">
              Open score requests ↗
            </a>
          </p>
        </>
      ) : (
        <p className="muted">
          Visit Talent Journey with the extension installed to see your score.
        </p>
      )}
    </section>
  );
}

function Clubs({ clubs }: { clubs: Data["clubs"] }) {
  if (clubs.length === 0) return null;
  return (
    <section className="card" aria-labelledby="clubs-h">
      <h2 id="clubs-h">
        Clubs recruiting <span className="muted">{clubs.length}</span>
      </h2>
      <ul className="apps">
        {clubs.map((c) => (
          <li key={c.name}>
            <a href={c.url ?? TALENT_HOME} target="_blank" rel="noreferrer">
              <strong>{c.name}</strong> ↗
            </a>
            {c.description ? <span className="muted"> · {c.description}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function BriefingCard({ briefing, now }: { briefing: Briefing | null; now: Date }) {
  const today = todayKey(now);
  return (
    <section className="card" aria-labelledby="briefing-h">
      <h2 id="briefing-h">
        Today's briefing <span className="muted">{formatDayKey(today)}</span>
      </h2>
      {briefing?.date === today ? (
        <p className="msg">{briefing.text}</p>
      ) : (
        <p className="muted">No briefing yet. It's written each morning.</p>
      )}
      <Link className="button small" href={`/assistant?q=${encodeURIComponent("Plan my week")}`}>
        Plan my week
      </Link>
    </section>
  );
}

export function Dashboard({
  name,
  data,
  ai = false,
  briefing = null,
}: {
  name: string;
  data: Data;
  ai?: boolean;
  briefing?: Briefing | null;
}) {
  const now = new Date();
  const { sync } = data;
  return (
    <div className="dashboard">
      <header className="dash-header">
        <h1>Hi, {name}</h1>
        <p className="muted">
          {sync?.lastSyncedAt
            ? `MyCourseVille synced ${relative(sync.lastSyncedAt, now)}`
            : sync?.status === "running"
              ? "Syncing MyCourseVille for the first time…"
              : "MyCourseVille not synced yet"}
          {sync?.status === "error" && sync.lastError ? (
            <span className="error"> · {sync.lastError}</span>
          ) : null}{" "}
          <SyncButton />
        </p>
      </header>

      <NisitezBanner forms={data.nisitez.newForms} />

      {ai ? <BriefingCard briefing={briefing} now={now} /> : null}

      <TalentUpdates talent={data.talent} />

      <TaskList title="Overdue" tasks={data.overdue} now={now} />
      <TaskList
        title="Due soon"
        tasks={data.upcoming}
        now={now}
        empty="Nothing due. Enjoy the free time."
      />
      <TaskList title="No deadline" tasks={data.undated} now={now} />
      <TaskList title="Done this week" tasks={data.done} now={now} />

      <section className="card">
        <h2>
          Courses
          {data.term ? (
            <span className="muted">
              {" "}
              {data.term.year} / {data.term.semester}
            </span>
          ) : null}
        </h2>
        {data.courses.length === 0 ? (
          <p className="muted">No courses yet.</p>
        ) : (
          <ul className="courses">
            {data.courses.map((c) => (
              <li key={c.id}>
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noreferrer">
                    {c.code ? <strong>{c.code}</strong> : null} {c.title}
                  </a>
                ) : (
                  c.title
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>
          Grader
          {data.grader.total > 0 ? (
            <span className="muted">
              {" "}
              {data.grader.solved}/{data.grader.total} solved
            </span>
          ) : null}
        </h2>
        {data.grader.total === 0 ? (
          <p className="muted">
            <Link href="/settings#grader">Connect CEDT Grader</Link> to track your problems.
          </p>
        ) : data.grader.inProgress.length === 0 ? (
          <p className="muted">Nothing in progress. Nice.</p>
        ) : (
          <ul className="tasks">
            {data.grader.inProgress.slice(0, 6).map((p) => (
              <li key={p.problemId} className="task activity">
                <span className="tag">GRADER</span>
                <span className="task-title">
                  <a href={graderProblemUrl(p.problemId)} target="_blank" rel="noreferrer">
                    {p.name}
                  </a>
                  {p.fullName ? <span className="muted"> · {p.fullName}</span> : null}
                </span>
                <span className="due">best {p.bestScore ?? 0}/100</span>
              </li>
            ))}
          </ul>
        )}
        {data.grader.total > 0 ? (
          <p className="small">
            <a href={GRADER_HOME} target="_blank" rel="noreferrer">
              Open the grader ↗
            </a>
          </p>
        ) : null}
      </section>

      <section className="card">
        <h2>
          Internships
          {data.internships > 0 ? (
            <span className="muted"> {data.internships} openings</span>
          ) : null}
        </h2>
        {data.internships === 0 ? (
          <p className="muted">
            <Link href="/settings#intern">Connect the Intern Portal</Link> to browse openings and
            get its deadlines.
          </p>
        ) : (
          <>
            {data.bookmarks.length === 0 ? (
              <p className="muted">No bookmarked openings yet.</p>
            ) : (
              <ul className="tasks">
                {data.bookmarks.map((o) => (
                  <li key={o.openingId} className="task activity">
                    <span className="tag">INTERN</span>
                    <span className="task-title">
                      <a href={o.url} target="_blank" rel="noreferrer">
                        {o.title}
                      </a>
                      <span className="muted"> · {o.company}</span>
                    </span>
                    <span className="due">
                      {o.compensation ? `฿${o.compensation.toLocaleString("en-US")}` : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="small">
              <Link href="/internships">Browse all openings →</Link>
            </p>
          </>
        )}
      </section>

      <TalentScore talent={data.talent} />

      <section className="card">
        <h2>
          CEDT activities <span className="muted">from Talent Journey</span>
        </h2>
        {data.activities.length === 0 ? (
          <p className="muted">No upcoming activities.</p>
        ) : (
          <ul className="tasks">
            {data.activities.map((a) => (
              <li key={a.activityId} className="task activity">
                <span className="tag src-talent">TALENT</span>
                <span className="task-title">
                  <a href={TALENT_HOME} target="_blank" rel="noreferrer">
                    {a.name}
                  </a>
                  {a.maxParticipants ? (
                    <span className="muted">
                      {" "}
                      · {a.participants ?? 0}/{a.maxParticipants} joined
                    </span>
                  ) : null}
                </span>
                <span className="due">{formatDue(a.startsAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Clubs clubs={data.clubs} />

      <section className="card">
        <h2>Apps</h2>
        <ul className="apps">
          {PLATFORMS.map((p) => (
            <li key={p.id}>
              <a href={p.url} target="_blank" rel="noreferrer">
                <strong>{p.name}</strong> ↗
              </a>
              <span className="muted"> · {p.description}</span>
              {p.integration === "sync" ? <span className="tag">synced</span> : null}
            </li>
          ))}
          {importedLinks(data.nisitez.links).map((l) => (
            <li key={l.url}>
              <a href={l.url} target="_blank" rel="noreferrer">
                <strong>{l.title}</strong> ↗
              </a>
              {l.description ? <span className="muted"> · {l.description}</span> : null}
              <span className="tag">from Nisitez</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
