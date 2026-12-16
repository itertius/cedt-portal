#!/usr/bin/env node
// Fake Talent Journey for local dev and e2e: the public feed, plus the logged-in score-requests
// page and its bearer APIs (what the extension's collector reads).
// Usage: node apps/web/scripts/mock-talent.mjs   (http://localhost:4030), then TALENT_BASE_URL=http://localhost:4030
// Logged in = cookie mock_talent_session=ok. Synthetic data only (student ID 6900000000).
// Test hooks: PUT /__test/activities and PUT /__test/clubs (JSON arrays) replace the feed;
// PATCH /__test/score-requests/:id {step} changes a request; POST /__test/reset restores all.
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_TALENT_PORT ?? 4030);
const day = (n) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
let activities = [
  {
    activityId: 501,
    name: "Mock Corp - CAREER TALK",
    date: day(1),
    startTime: "13:00:00",
    endTime: "16:00:00",
    organization: "Mock Corp",
    activityStatus: "OPEN",
    currentParticipants: 12,
    maxParticipants: 50,
    posterUrl: ["/uploads/admin/activity-501.png"],
  },
  {
    activityId: 502,
    name: "AI Security Workshop",
    date: day(2),
    startTime: "09:00:00",
    endTime: "12:00:00",
    organization: "Cyber Club",
    activityStatus: "OPEN",
    currentParticipants: 30,
    maxParticipants: 30,
    posterUrl: [],
  },
];

const BEARER = "mock-talent-bearer";
const SEMESTER = { id: 12, year: 2569, sequence: 2 };
const request = (id, step, score, topic) => ({
  id,
  semester: SEMESTER,
  scoreRequestCategory: { id: 1, topic: "Volunteering" },
  scoreRequestSubCategory: { id: 2, topic: "Campus event", score, unit: "hour" },
  topic,
  organization: "Mock Society",
  description: "MOCK-PRIVATE description",
  startDate: "2026-11-01",
  endDate: "2026-11-02",
  location: "MOCK-PRIVATE location",
  evidenceFiles: [{ url: "https://example.com/MOCK-PRIVATE.pdf" }],
  step,
  score,
  includeRequester: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-03T00:00:00.000Z",
});
const initialRequests = () => [
  request(101, 0, 50, "Cancelled mock event"),
  request(102, 1, 2, "Mock beach cleanup"),
  request(103, 2, 3, "Mock coding camp"),
  request(104, 3, 4, "Mock hackathon"),
  request(105, 4, 8, "Mock open house"),
  request(106, 4, 4, "Mock blood drive"),
];
let requests = initialRequests();
let clubs = [];

const readJson = (req, done) => {
  let body = "";
  req.on("data", (c) => {
    body += c;
  });
  req.on("end", () => done(JSON.parse(body || "null")));
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const json = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "GET" && url.pathname === "/api/v2/home/bootstrap") {
    return json(200, {
      success: true,
      data: { activities, recruitingClubs: clubs, sponsorPosters: [], sponsorLogos: [] },
    });
  }
  const loggedIn = /(?:^|;\s*)mock_talent_session=ok(?:;|$)/.test(req.headers.cookie ?? "");
  if (req.method === "GET" && url.pathname === "/score-requests") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end("<!doctype html><title>Score requests</title><h1>คำขอเทียบคะแนน</h1>");
  }
  if (req.method === "GET" && url.pathname === "/api/auth/session") {
    if (!loggedIn) return json(200, {});
    return json(200, {
      accessToken: BEARER,
      accessTokenExpires: "2099-01-01T00:00:00.000Z",
      expires: "2099-01-01T00:00:00.000Z",
      user: {
        id: 9001,
        role: "student",
        name: "Test Student",
        studentId: "6900000000",
        profilePictureUrl: "https://example.com/avatar.png",
        isFromIdp: true,
      },
    });
  }
  if (req.method === "GET" && url.pathname.startsWith("/api/v2/")) {
    if (req.headers.authorization !== `Bearer ${BEARER}`) return json(401, { success: false });
    if (url.pathname === "/api/v2/semesters")
      return json(200, { success: true, data: [{ id: 11, year: 2569, sequence: 1 }, SEMESTER] });
    if (url.pathname === "/api/v2/score-requests") {
      const data = requests.filter(
        (r) => String(r.semester.id) === url.searchParams.get("semester"),
      );
      return json(200, { success: true, message: "ok", total: data.length, pagination: {}, data });
    }
  }
  if (req.method === "PATCH" && url.pathname.startsWith("/__test/score-requests/")) {
    const id = Number(url.pathname.split("/").pop());
    return readJson(req, (patch) => {
      const r = requests.find((x) => x.id === id);
      if (r) Object.assign(r, patch, { updatedAt: new Date().toISOString() });
      json(r ? 200 : 404, { ok: Boolean(r) });
    });
  }
  if (req.method === "PUT" && url.pathname === "/__test/clubs") {
    return readJson(req, (body) => {
      clubs = body ?? [];
      json(200, { ok: true, count: clubs.length });
    });
  }
  if (req.method === "POST" && url.pathname === "/__test/reset") {
    requests = initialRequests();
    clubs = [];
    return json(200, { ok: true });
  }
  if (req.method === "PUT" && url.pathname === "/__test/activities") {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      activities = JSON.parse(body || "[]");
      json(200, { ok: true, count: activities.length });
    });
    return;
  }
  json(404, { success: false });
}).listen(PORT, () => console.log(`mock Talent Journey on http://localhost:${PORT}`));
