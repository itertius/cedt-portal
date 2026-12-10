#!/usr/bin/env node
// Fake Nisitez (server-rendered pages) for local dev and e2e. Synthetic data only.
// Usage: node apps/web/scripts/mock-nisitez.mjs   (http://localhost:4380)
// Logged in when the Cookie contains "nisitez_session=good"; otherwise /portal* redirects to /login.
// Test hooks:
//   POST /__test/answer/<uuid>  marks a form answered (ตอบแล้ว)
//   POST /__test/reset          initial forms, hit log cleared
//   GET  /__test/hits           { "<path>": count } of every page request (the grades check)
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_NISITEZ_PORT ?? 4380);

const initialForms = () => [
  {
    uuid: "0f6c2a1e-5b7d-4c1a-9e3f-00000000a001",
    title: "แบบสำรวจความพร้อมฝึกงาน",
    type: "แบบสอบถาม",
    sent: "4 พ.ย. 2569",
    badge: null, // no badge: pending
    regcode: "RC-6900000000-7731",
  },
  {
    uuid: "0f6c2a1e-5b7d-4c1a-9e3f-00000000a002",
    title: "ยืนยันข้อมูลติดต่อ",
    type: "คำขอ",
    sent: "20 ต.ค. 2569",
    badge: "ตอบแล้ว",
    regcode: "RC-6900000000-1204",
  },
  {
    uuid: "0f6c2a1e-5b7d-4c1a-9e3f-00000000a003",
    title: "ขอเอกสารรับรองสถานะนิสิต",
    type: "คำขอ",
    sent: "1 ธ.ค. 2569",
    badge: "รอตอบ", // a badge other than ตอบแล้ว: still pending
    regcode: "RC-6900000000-5590",
  },
];
let forms = initialForms();
let hits = {};

const links = [
  { href: "https://www.reg.chula.ac.th/", title: "Reg Chula", desc: "ระบบทะเบียน" },
  { href: "https://www.mycourseville.com/", title: "MyCourseVille", desc: "รายวิชา" },
  { href: "javascript:alert(1)", title: "Bad Link", desc: "must never be imported" },
];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const html = (res, body) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  // The shared layout has its own new-tab link outside <main>; it is not a program system.
  res.end(
    `<!doctype html><html lang="th"><body><header><a href="https://example.com/help" target="_blank">Layout Help</a></header><main>${body}</main></body></html>`,
  );
};
const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const inbox = () =>
  `<h1>แบบฟอร์มและคำขอที่เจ้าหน้าที่ส่งถึงคุณ</h1>${forms
    .map(
      (f) => `<a href="/portal/inbox/${f.uuid}">
  <div><p class="truncate font-medium">${esc(f.title)}</p>
    <span class="font-mono text-xs">${esc(f.regcode)}</span>
    <p class="text-xs text-muted-foreground">${esc(f.type)} · ส่งเมื่อ ${esc(f.sent)}</p></div>
  ${f.badge ? `<span data-slot="badge" data-variant="${f.badge === "ตอบแล้ว" ? "success" : "warning"}">${esc(f.badge)}</span>` : ""}
</a>`,
    )
    .join("\n")}`;

const linksPage = () =>
  `<h1>ระบบของสาขา</h1>${links
    .map(
      (l) => `<a href="${esc(l.href)}" target="_blank" rel="noreferrer">
  <span>${esc(l.title)}</span><span class="sr-only">(เปิดในแท็บใหม่)</span><p>${esc(l.desc)}</p>
</a>`,
    )
    .join("\n")}`;

// Grades: the collector must never request this page.
const home = () =>
  `<h1>หน้าหลัก</h1><p>GPAX 3.99</p><table><tr><td>2110101</td><td>A</td></tr></table>`;

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const path = url.pathname;
  if (path.startsWith("/__test/")) {
    if (req.method === "GET" && path === "/__test/hits") return json(res, 200, hits);
    if (req.method === "POST" && path === "/__test/reset") {
      forms = initialForms();
      hits = {};
      return json(res, 200, { ok: true });
    }
    const m = /^\/__test\/answer\/([\w-]+)$/.exec(path);
    const f = m && forms.find((x) => x.uuid === m[1]);
    if (req.method === "POST" && f) {
      f.badge = "ตอบแล้ว";
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "not found" });
  }
  hits[path] = (hits[path] ?? 0) + 1;
  if (path === "/login") return html(res, `<h1>เข้าสู่ระบบ</h1>`);
  if (!path.startsWith("/portal")) return json(res, 404, { error: "not found" });
  if (!(req.headers.cookie ?? "").includes("nisitez_session=good")) {
    res.writeHead(307, { Location: "/login" });
    return res.end();
  }
  if (path === "/portal") return html(res, home());
  if (path === "/portal/inbox") return html(res, inbox());
  if (path === "/portal/links") return html(res, linksPage());
  const detail = /^\/portal\/inbox\/([\w-]+)$/.exec(path);
  const form = detail && forms.find((x) => x.uuid === detail[1]);
  if (form) return html(res, `<h1>${esc(form.title)}</h1>`);
  json(res, 404, { error: "not found" });
}).listen(PORT, () => console.log(`mock Nisitez on http://localhost:${PORT}`));
