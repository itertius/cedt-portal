// Talent Journey collector. Runs only on /score-requests (see PLATFORMS in background.js) and
// reads the student's score requests for the current term with the page's own login.
// Privacy: the bearer from /api/auth/session is used here only and never leaves the page; only
// the allowlisted fields in pickRequest are handed to the extension's worker.
(() => {
  const send = (body) => chrome.runtime.sendMessage({ type: "ingest", connector: "talent", body });

  const getJson = async (path, token) => {
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : {},
    });
    if (!res.ok) throw Object.assign(new Error(`Talent ${res.status}`), { status: res.status });
    return res.json();
  };
  const int = (v) => (v === null || v === "" || !Number.isInteger(Number(v)) ? null : Number(v));
  const num = (v) => (v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

  /** The allowlist: only these fields leave the page. Never spread a response object. */
  const pickRequest = (r, semesterId) => ({
    id: int(r?.id),
    semesterId: int(r?.semester?.id) ?? semesterId,
    topic: text(r?.topic, 300),
    category: text(r?.scoreRequestCategory?.topic, 200),
    score: num(r?.score),
    step: int(r?.step),
    updatedAt:
      typeof r?.updatedAt === "string" && !Number.isNaN(Date.parse(r.updatedAt))
        ? r.updatedAt.slice(0, 40)
        : null,
  });

  /**
   * The current term: the one Talent flags as current, else the latest.
   * shortcut: the semesters response shape was not captured in discovery; confirm on the live site.
   */
  function currentSemester(body) {
    const list = (Array.isArray(body) ? body : body?.data) ?? [];
    const terms = (Array.isArray(list) ? list : [])
      .map((s) => ({
        id: int(s?.id),
        year: int(s?.year),
        sequence: int(s?.sequence),
        current: s?.isCurrent === true || s?.current === true,
      }))
      .filter((s) => s.id !== null && s.year !== null && s.sequence !== null);
    const pick =
      terms.find((s) => s.current) ??
      terms.sort((a, b) => b.year - a.year || b.sequence - a.sequence)[0];
    return pick ? { id: pick.id, year: pick.year, sequence: pick.sequence } : null;
  }

  async function collect() {
    let token = null;
    try {
      // Only the bearer is read from the session; name, student ID and picture are not.
      const t = (await getJson("/api/auth/session"))?.accessToken;
      token = typeof t === "string" && t ? t : null;
    } catch {}
    if (!token) return { loggedIn: false };
    try {
      const semester = currentSemester(await getJson("/api/v2/semesters", token));
      if (!semester) return null;
      // shortcut: one page of 100 requests per term; page through if a student ever has more.
      const res = await getJson(
        `/api/v2/score-requests?semester=${semester.id}&pageNum=1&pageLimit=100`,
        token,
      );
      const requests = (Array.isArray(res?.data) ? res.data : [])
        .map((r) => pickRequest(r, semester.id))
        .filter(
          (r) =>
            r.id > 0 &&
            r.topic &&
            r.step !== null &&
            r.step >= 0 &&
            r.step <= 4 &&
            (r.score === null || Math.abs(r.score) <= 1000),
        );
      return { loggedIn: true, data: { semester, requests } };
    } catch (err) {
      return err?.status === 401 || err?.status === 403 ? { loggedIn: false } : null;
    }
  }

  // A failed read sends nothing: the hub keeps what it has.
  collect().then(
    (body) => body && send(body),
    () => {},
  );
})();
