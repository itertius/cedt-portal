#!/usr/bin/env node
// Minimal fake MyCourseVille OAuth server for local development without real MCV credentials.
// Usage: node apps/web/scripts/mock-mcv.mjs   (listens on http://localhost:4010)
// Then set MCV_BASE_URL=http://localhost:4010 and any MCV_CLIENT_ID / MCV_CLIENT_SECRET.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_MCV_PORT ?? 4010);
const USER = {
  id: process.env.MOCK_MCV_USER_ID ?? "6900000005",
  title_en: "Mr.",
  firstname_en: process.env.MOCK_MCV_FIRSTNAME ?? "Test",
  lastname_en: process.env.MOCK_MCV_LASTNAME ?? "Student",
};
const now = Math.floor(Date.now() / 1000);
const DAY = 86400;
const COURSES = [
  {
    cv_cid: 1001,
    course_no: "2110101",
    title: "Computer Engineering Essentials",
    year: 2026,
    semester: 2,
    role: "student",
  },
  {
    cv_cid: 1002,
    course_no: "2301108",
    title: "Calculus II",
    year: 2026,
    semester: 2,
    role: "student",
  },
  {
    cv_cid: 900,
    course_no: "2301107",
    title: "Calculus I",
    year: 2026,
    semester: 1,
    role: "student",
  },
];
const ASSIGNMENTS = {
  1001: [
    { itemid: 50001, cv_cid: 1001, title: "Lab 5: OAuth", duetime: now + 2 * DAY },
    { itemid: 50002, cv_cid: 1001, title: "Project proposal", duetime: now - DAY },
  ],
  1002: [
    { itemid: 60001, cv_cid: 1002, title: "Problem set 3", duetime: now + 5 * DAY },
    { itemid: 60002, cv_cid: 1002, title: "Reading: series", duetime: 0 },
  ],
  900: [{ itemid: 40001, cv_cid: 900, title: "Old term HW", duetime: now - 120 * DAY }],
};
const codes = new Map();
const tokens = new Set();

const readBody = (req) =>
  new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
    });
    req.on("end", () => resolve(new URLSearchParams(data)));
  });

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

// ---- MyCourseVille website (CUNET login + pending panel) ----------------------------------------
// Login: CUNET 6900000000 (or 6900000002, invited without password sync, or 690000001x, the
// community spec users) / cunet-pass. Hooks: POST /__test/web/expire, GET /__test/web/stats,
// PUT /__test/web/password (change the account password), PUT /__test/web/panel (replace items).
const web = { password: "cunet-pass", sessions: new Set(), logins: 0, failedLogins: 0 };
const COURSE_TITLES = {
  1001: "2110101 (2026/2) Computer Engineering Essentials [Section 1]",
  1002: "2301108 (2026/2) Calculus II [Section 2]",
};
let panelItems = [
  { cvCid: 1001, code: "2110101", itemId: 50001, title: "Lab 5: OAuth", due: "2 days" },
  { cvCid: 1002, code: "2301108", itemId: 60001, title: "Problem set 3", due: "5 hours" },
];
const cookieOf = (req, name) =>
  (req.headers.cookie ?? "")
    .split(/;\s*/)
    .map((p) => p.split("="))
    .find(([k]) => k === name)?.[1];
const html = (res, status, body, headers = {}) => {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", ...headers });
  res.end(body);
};

async function handleWeb(req, res, url) {
  const loggedIn = web.sessions.has(cookieOf(req, "mcv_session"));
  const q = url.searchParams.get("q") ?? "";
  if (url.pathname === "/" && req.method === "GET") {
    const m = /^courseville\/course\/(\d+)$/.exec(q);
    if (m) {
      const title = COURSE_TITLES[m[1]];
      return title
        ? html(res, 200, `<html><head><meta property="og:title" content="${title}"></head></html>`)
        : html(res, 404, "nope");
    }
    return html(
      res,
      200,
      loggedIn
        ? '<div class="courseville-usermenutrigger">Test Student</div>'
        : "<html><a>Log in</a></html>",
      { "Set-Cookie": "laravel_session=anon; Path=/" },
    );
  }
  if (
    url.pathname === "/" &&
    req.method === "POST" &&
    q === "courseville/ajax/getactivepanelcontent"
  ) {
    if (!loggedIn) return html(res, 200, "<html>Please log in</html>");
    const blocks = panelItems
      .map(
        (i) =>
          `<div class="cv-item"><span class="cvui-course-badge">${i.code}</span><a href="/?q=courseville/worksheet/${i.cvCid}/${i.itemId}">open</a><strong>&ldquo;${i.title}&rdquo;</strong> due in <strong>${i.due}</strong></div>`,
      )
      .join("");
    return json(res, 200, {
      status: 1,
      count: panelItems.length,
      html: `<div>${panelItems.length} items due in 7 days</div><div class="cv-item">summary</div>${blocks}`,
    });
  }
  if (url.pathname === "/api/chulalogin" && req.method === "POST") {
    const body = await readBody(req);
    if (body.get("_token") !== "csrf-123") return html(res, 419, "Page expired");
    web.logins++;
    if (
      !/^(6900000000|6900000002|690000001\d)$/.test(body.get("username") ?? "") ||
      body.get("password") !== web.password
    ) {
      web.failedLogins++;
      return html(res, 200, '<div class="alert">ชื่อบัญชี หรือ รหัสผ่านผิดพลาด</div>');
    }
    const sid = randomUUID();
    web.sessions.add(sid);
    res.writeHead(302, { Location: "/", "Set-Cookie": `mcv_session=${sid}; Path=/; HttpOnly` });
    return res.end();
  }
  if (url.pathname.startsWith("/__test/web/")) {
    if (url.pathname === "/__test/web/expire" && req.method === "POST") {
      web.sessions.clear();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/__test/web/stats")
      return json(res, 200, { logins: web.logins, failedLogins: web.failedLogins });
    if (url.pathname === "/__test/web/password" && req.method === "PUT") {
      web.password = (await readBody(req)).get("password") ?? web.password;
      return json(res, 200, { ok: true });
    }
    if (url.pathname === "/__test/web/panel" && req.method === "PUT") {
      let raw = "";
      for await (const c of req) raw += c;
      panelItems = JSON.parse(raw || "[]");
      return json(res, 200, { ok: true });
    }
  }
  return false;
}

// ---- MyCourseVille Alpha (api-v2) ---------------------------------------------------------------
// Off by default so the panel flow is what the CUNET tests see. PUT /__test/alpha {"enabled":true}
// turns it on; {"enabled":false} makes every Alpha call fail (the sync falls back to the panel).
const ALPHA_CLIENT_ID = "raZMrnZyw8hQAoFwjkzMV6hvoqd8bvcDD5HdfeJx";
const alpha = { enabled: false, codes: new Set(), tokens: new Set(), refresh: new Set() };
const iso = (s) => new Date(s * 1000).toISOString();
const ALPHA_COURSES = [
  {
    courseId: 1001,
    courseNo: "2110101",
    title: "Computer Engineering Essentials",
    semester: 2,
    year: "2026",
  },
  { courseId: 1002, courseNo: "2301108", title: "Calculus II", semester: 2, year: "2026" },
];
const ALPHA_ASSIGNMENTS = [
  {
    courseId: 1001,
    courseTitle: "Computer Engineering Essentials",
    assignmentId: 50001,
    title: "Lab 5: OAuth",
    type: "INDIVIDUAL",
    isSubmitted: false,
    submittedAt: iso(0),
    outDate: iso(now - DAY),
    dueDate: iso(now + 2 * DAY),
    tab: "TO_DO_THIS_WEEK",
  },
  {
    courseId: 1001,
    courseTitle: "Computer Engineering Essentials",
    assignmentId: 50003,
    title: "Lab 6: GraphQL",
    type: "INDIVIDUAL",
    isSubmitted: false,
    submittedAt: iso(0),
    outDate: iso(now),
    dueDate: "2027-01-08T16:59:00.000Z",
    tab: "TO_DO_LATER",
  },
  {
    courseId: 1002,
    courseTitle: "Calculus II",
    assignmentId: 60001,
    title: "Problem set 3",
    type: "INDIVIDUAL",
    isSubmitted: true,
    submittedAt: iso(now - 3600),
    outDate: iso(now - 2 * DAY),
    dueDate: iso(now + 5 * 3600),
    tab: "SUBMITTED",
  },
];

async function handleAlpha(req, res, url) {
  const bearer = req.headers.authorization?.replace(/^Bearer /, "");
  if (url.pathname === "/__test/alpha" && req.method === "PUT") {
    let raw = "";
    for await (const c of req) raw += c;
    alpha.enabled = Boolean(JSON.parse(raw || "{}").enabled);
    alpha.tokens.clear();
    alpha.refresh.clear();
    return json(res, 200, { ok: true });
  }
  if (!alpha.enabled) return json(res, 503, { error: { message: "alpha disabled" } });
  if (req.method === "POST" && url.pathname.startsWith("/v2/auth/")) {
    let raw = "";
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || "{}");
    const ok =
      url.pathname === "/v2/auth/login"
        ? alpha.codes.delete(body.code)
        : alpha.refresh.delete(body.refresh_token);
    if (!ok) return json(res, 401, { error: { message: "invalid" } });
    const access = randomUUID();
    const refresh = randomUUID();
    alpha.tokens.add(access);
    alpha.refresh.add(refresh);
    return json(res, 200, { data: { access_token: access, refresh_token: refresh } });
  }
  if (!bearer || !alpha.tokens.has(bearer))
    return json(res, 401, { error: { message: "unauthorized" } });
  if (url.pathname === "/v2/me/semesters")
    return json(res, 200, { data: [{ semester: 2, year: "2026", isDefault: true }] });
  if (url.pathname === "/v2/student/courses") return json(res, 200, { data: ALPHA_COURSES });
  if (url.pathname === "/v2/student/assignments") {
    const tab = url.searchParams.get("filter");
    return json(res, 200, {
      data: ALPHA_ASSIGNMENTS.filter((a) => a.tab === tab).map(({ tab: _, ...a }) => a),
    });
  }
  return json(res, 404, { error: { message: "not found" } });
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

  if (url.pathname === "/__test/alpha" || url.pathname.startsWith("/v2/")) {
    return handleAlpha(req, res, url);
  }
  // Alpha's OAuth client: a code only for a logged-in MCV session, like the real site.
  if (
    req.method === "GET" &&
    url.pathname === "/api/oauth/authorize" &&
    url.searchParams.get("client_id") === ALPHA_CLIENT_ID
  ) {
    if (!web.sessions.has(cookieOf(req, "mcv_session")))
      return html(res, 200, "<form>Log in</form>");
    const code = randomUUID();
    alpha.codes.add(code);
    res.writeHead(302, {
      // Fixed target like the real client registration, never the caller's redirect_uri.
      Location: `https://alpha.mycourseville.com/?code=${encodeURIComponent(code)}`,
    });
    return res.end();
  }

  // MCV's own first-party OAuth client (the website login) shows the CU-SSO form.
  if (
    req.method === "GET" &&
    url.pathname === "/api/oauth/authorize" &&
    url.searchParams.get("client_id") === "mycourseville.com"
  ) {
    return html(
      res,
      200,
      '<form id="cv-login-cvecologin-form" action="/api/chulalogin" method="post"><input type="hidden" name="_token" value="csrf-123"><input type="text" id="username" name="username"><input type="password" id="password" name="password"><button type="submit">Login</button></form>',
    );
  }
  if (
    url.pathname === "/" ||
    url.pathname === "/api/chulalogin" ||
    url.pathname.startsWith("/__test/web/")
  ) {
    if ((await handleWeb(req, res, url)) !== false) return;
  }

  if (req.method === "GET" && url.pathname === "/api/oauth/authorize") {
    const redirect = url.searchParams.get("redirect_uri");
    if (!redirect || !url.searchParams.get("client_id"))
      return json(res, 400, { error: "invalid_request" });
    const code = randomUUID();
    codes.set(code, redirect);
    const target = new URL(redirect);
    target.searchParams.set("code", code);
    const state = url.searchParams.get("state");
    if (state) target.searchParams.set("state", state);
    res.writeHead(302, { Location: target.toString() });
    return res.end();
  }

  if (req.method === "POST" && url.pathname === "/api/oauth/access_token") {
    const body = await readBody(req);
    const code = body.get("code");
    if (body.get("grant_type") !== "authorization_code" || !code || !codes.has(code)) {
      return json(res, 400, { error: "invalid_grant" });
    }
    if (!body.get("client_id") || !body.get("client_secret")) {
      return json(res, 401, { error: "invalid_client" });
    }
    codes.delete(code);
    const accessToken = randomUUID();
    tokens.add(accessToken);
    return json(res, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: randomUUID(),
    });
  }

  if (req.method === "GET" && url.pathname === "/api/v1/public/users/me") {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    if (!token || !tokens.has(token)) return json(res, 401, { error: "invalid_token" });
    return json(res, 200, { user: USER });
  }

  const authed = () => {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    return Boolean(token && tokens.has(token));
  };

  if (req.method === "GET" && url.pathname === "/api/v1/public/get/user/courses") {
    if (!authed()) return json(res, 401, { error: "invalid_token" });
    return json(res, 200, { status: 200, data: { student: COURSES } });
  }

  if (req.method === "GET" && url.pathname === "/api/v1/public/get/course/assignments") {
    if (!authed()) return json(res, 401, { error: "invalid_token" });
    const list = ASSIGNMENTS[url.searchParams.get("cv_cid") ?? ""];
    if (!list) return json(res, 404, { error: "course_not_found" });
    return json(res, 200, { status: 200, data: list });
  }

  json(res, 404, { error: "not_found" });
}).listen(PORT, () => console.log(`mock MCV on http://localhost:${PORT}`));
