// CEDT Hub extension: keeps the Intern Portal session cookie synced with the user's hub, and
// relays normalized data from the platform collectors below. It reads cookies of the Intern Portal
// only, and this worker is the only part that talks to the paired hub.

const DEFAULT_PORTAL = "https://cedtintern.cp.eng.chula.ac.th";
const RESEND_AFTER_MS = 6 * 60 * 60 * 1000; // re-send an unchanged cookie at most every 6 h
const PAIR_TIMEOUT_MS = 10 * 60 * 1000;
const INGEST_RESEND_MS = 10 * 60 * 1000; // an unchanged payload is sent at most every 10 min
const INGEST_MAX_BYTES = 256 * 1024; // the hub's cap, in UTF-8 bytes (Thai is 3 per char)

/**
 * Platforms read in the browser. A collector (`js`) runs only on `paths` of the platform's origin
 * and sends `{loggedIn: false}` or `{loggedIn: true, data}`; this worker posts it to
 * /api/ingest/<id>. Adding a platform = a collector file + an entry here + one on the hub.
 * Until public launch the real origins need the "preview" switch in Advanced settings.
 */
const PLATFORMS = {
  talent: {
    name: "Talent Journey",
    origin: "https://talent.cedt.community",
    paths: ["/score-requests*"],
    open: "/score-requests",
    js: ["collectors/talent.js"],
  },
  nisitez: {
    name: "Nisitez",
    origin: "https://nisitez.siamcodex.com",
    // Never /portal itself (grades). /login only tells the hub the student is logged out.
    paths: ["/portal/inbox*", "/portal/links*", "/login*"],
    js: ["collectors/nisitez.js"],
    open: "/portal/inbox",
  },
};

/** Per-platform storage keys, e.g. "last.talent". */
const platformKeys = (prefix) => Object.keys(PLATFORMS).map((id) => `${prefix}.${id}`);

const store = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (v) => chrome.storage.local.set(v),
  remove: (keys) => chrome.storage.local.remove(keys),
};

async function config() {
  const c = await store.get([
    "hubUrl",
    "token",
    "portalUrl",
    "last",
    "lastSentHash",
    "lastSentAt",
    "pending",
    "origins",
    "preview",
  ]);
  return { ...c, portalUrl: c.portalUrl || DEFAULT_PORTAL, origins: c.origins ?? {} };
}

/** Where a platform's collector runs: an Advanced override, else the real site if previewing. */
function platformOrigin(c, id) {
  return c.origins[id] || (c.preview ? PLATFORMS[id].origin : null);
}

/**
 * An override may not widen what the extension can run on: only an origin the manifest already
 * grants (the real platforms, the hub hosts) or localhost.
 */
function allowedOrigin(origin) {
  const u = new URL(origin);
  if (u.protocol === "http:" && u.hostname === "localhost") return true;
  return (chrome.runtime.getManifest().host_permissions ?? []).some((p) => {
    const m = p.match(/^(https?):\/\/([^/]+)\//);
    return m && u.protocol === `${m[1]}:` && u.host === m[2];
  });
}

/** (Re)register each collector on its configured origin, exact paths only. */
async function registerCollectors() {
  const c = await config();
  const scripts = [];
  for (const [id, p] of Object.entries(PLATFORMS)) {
    const origin = platformOrigin(c, id);
    if (!p.js || !origin) continue;
    // Match patterns carry no port; the origin check in "ingest" is exact.
    const { protocol, hostname } = new URL(origin);
    scripts.push({
      id: `collector-${id}`,
      matches: p.paths.map((path) => `${protocol}//${hostname}${path}`),
      js: p.js,
      runAt: "document_idle",
    });
  }
  const old = await chrome.scripting.getRegisteredContentScripts();
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: old.map((s) => s.id) });
  if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function cookieHeader(portalUrl) {
  const cookies = await chrome.cookies.getAll({ url: portalUrl });
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

async function setStatus(last) {
  const entry = { ...last, at: Date.now() };
  await store.set({ last: entry });
  return entry;
}

/** The icon badge shows the hub's open-task count. The title is what screen readers announce. */
async function setBadge(n) {
  await chrome.action.setBadgeText({
    text: n ? String(Math.min(n, 99)) + (n > 99 ? "+" : "") : "",
  });
  await chrome.action.setTitle({ title: n == null ? "CEDT Hub" : `CEDT Hub: ${n} pending tasks` });
}

/** The hub revoked this browser (401): forget the token and say so. */
async function unpair() {
  await store.remove(["token", "lastSentHash", "lastSentAt", ...platformKeys("sent")]);
  await setBadge(null);
  return setStatus({ state: "unpaired" });
}

async function refreshBadge() {
  const c = await config();
  if (!c.token || !c.hubUrl) return setBadge(null);
  try {
    const res = await fetch(`${c.hubUrl}/api/extension/status`, {
      headers: { Authorization: `Bearer ${c.token}` },
    });
    if (res.status === 401) return unpair();
    if (res.ok) await setBadge((await res.json()).pendingTasks ?? 0);
  } catch {}
}

/** Post a collector's payload to the hub; an identical one within 10 minutes is not re-sent. */
async function ingest(id, body) {
  const c = await config();
  if (!c.token || !c.hubUrl) return { ok: false, state: "not-connected" };
  const text = JSON.stringify(body);
  if (typeof text !== "string" || new TextEncoder().encode(text).byteLength > INGEST_MAX_BYTES)
    return { ok: false };
  const hash = await sha256(`${id}:${text}`);
  const sentKey = `sent.${id}`;
  const prev = (await store.get([sentKey]))[sentKey];
  if (prev?.hash === hash && Date.now() - prev.at < INGEST_RESEND_MS)
    return { ok: true, skipped: true };

  const record = (entry) => store.set({ [`last.${id}`]: { ...entry, at: Date.now() } });
  try {
    const res = await fetch(`${c.hubUrl}/api/ingest/${id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
      body: text,
    });
    if (res.status === 401) {
      await unpair();
      return { ok: false, state: "unpaired" };
    }
    if (res.status === 429) return { ok: false, state: "throttled" }; // the next visit retries
    if (!res.ok) {
      await record({ state: "error", message: `CEDT Hub answered ${res.status}` });
      return { ok: false };
    }
    const r = await res.json().catch(() => ({}));
    await store.set({ [sentKey]: { hash, at: Date.now() } });
    await record({
      state: r.status === "logged-out" ? "needs-login" : "ok",
      items: r.items ?? null,
    });
    await refreshBadge();
    return { ok: true };
  } catch {
    await record({ state: "error", message: "Can't reach CEDT Hub" });
    return { ok: false };
  }
}

/** Send the portal cookie to the hub if it changed (or when forced). */
async function syncCookie({ force = false } = {}) {
  const c = await config();
  if (!c.token || !c.hubUrl) return setStatus({ state: "not-connected" });
  const header = await cookieHeader(c.portalUrl);
  if (!header) return setStatus({ state: "needs-login" });

  const hash = await sha256(header);
  const fresh =
    c.last?.state === "ok" &&
    hash === c.lastSentHash &&
    Date.now() - (c.lastSentAt ?? 0) < RESEND_AFTER_MS;
  if (fresh && !force) return c.last;

  try {
    const res = await fetch(`${c.hubUrl}/api/extension/intern-cookie`, {
      method: "POST",
      headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ cookie: header }),
    });
    if (res.status === 401) return unpair();
    if (res.status === 422) return setStatus({ state: "needs-login" });
    if (!res.ok) return setStatus({ state: "error", message: `CEDT Hub answered ${res.status}` });
    const body = await res.json().catch(() => ({}));
    await store.set({ lastSentHash: hash, lastSentAt: Date.now() });
    refreshBadge();
    return setStatus({ state: "ok", openings: body.openings ?? null });
  } catch {
    return setStatus({ state: "error", message: "Can't reach CEDT Hub" });
  }
}

// ---- Triggers ---------------------------------------------------------------

let debounce;
chrome.cookies.onChanged.addListener(async ({ cookie }) => {
  const { portalUrl } = await config();
  const host = new URL(portalUrl).hostname;
  const domain = cookie.domain.replace(/^\./, "");
  if (host !== domain && !host.endsWith(`.${domain}`)) return;
  clearTimeout(debounce);
  debounce = setTimeout(() => syncCookie(), 1500);
});

const ensureAlarm = () => chrome.alarms.create("sync", { periodInMinutes: 30 });
chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  registerCollectors();
});
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  registerCollectors();
  syncCookie();
  refreshBadge();
});
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== "sync") return;
  syncCookie();
  refreshBadge();
});

// ---- Messages from the popup and the hub's pairing page ---------------------

function randomState() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** The popup (an extension page), not a content script or a web page. */
const fromPopup = (sender) =>
  sender.id === chrome.runtime.id && (sender.url ?? "").startsWith(chrome.runtime.getURL(""));

/** Our collector, in the top frame of a tab on the platform's configured origin and paths. */
async function fromCollector(id, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return false;
  const p = Object.hasOwn(PLATFORMS, id) ? PLATFORMS[id] : null;
  const origin = p?.js ? platformOrigin(await config(), id) : null;
  if (!origin) return false;
  let url;
  try {
    url = new URL(sender.url);
  } catch {
    return false;
  }
  return (
    url.origin === origin &&
    p.paths.some((path) => url.pathname.startsWith(path.replaceAll("*", "")))
  );
}

async function handle(msg, sender) {
  if (msg?.type === "ingest") {
    const body = msg.body;
    if (!(await fromCollector(msg.connector, sender)) || typeof body?.loggedIn !== "boolean")
      return { ok: false };
    return ingest(msg.connector, body);
  }
  if (msg?.type === "pair") return pair(msg, sender);
  if (!fromPopup(sender)) return { ok: false };
  switch (msg?.type) {
    case "get-state": {
      const c = await config();
      return {
        hubUrl: c.hubUrl ?? null,
        paired: Boolean(c.token),
        last: c.last ?? null,
        portalUrl: c.portalUrl,
        preview: Boolean(c.preview),
        platforms: await Promise.all(
          Object.entries(PLATFORMS).map(async ([id, p]) => ({
            id,
            name: p.name,
            override: c.origins[id] ?? "",
            openUrl: `${platformOrigin(c, id) ?? p.origin}${p.open}`,
            last: (await store.get([`last.${id}`]))[`last.${id}`] ?? null,
          })),
        ),
      };
    }
    case "set-portal": {
      await store.set({ portalUrl: msg.portalUrl || DEFAULT_PORTAL });
      return { ok: true };
    }
    case "set-origins": {
      const origins = {};
      for (const [id, value] of Object.entries(msg.origins ?? {})) {
        if (!Object.hasOwn(PLATFORMS, id) || !value) continue;
        let origin;
        try {
          origin = new URL(value).origin;
        } catch {
          return { ok: false, error: `${PLATFORMS[id].name}: not a valid address.` };
        }
        if (!allowedOrigin(origin))
          return { ok: false, error: `${PLATFORMS[id].name}: ${origin} is not allowed.` };
        origins[id] = origin;
      }
      await store.set({ origins, preview: Boolean(msg.preview) });
      await registerCollectors();
      return { ok: true };
    }
    case "start-pair": {
      const hubUrl = new URL(msg.hubUrl).origin;
      const state = randomState();
      await store.set({ pending: { state, hubUrl, at: Date.now() } });
      await chrome.tabs.create({ url: `${hubUrl}/extension/connect?state=${state}` });
      return { ok: true };
    }
    case "sync-now": {
      const r = await syncCookie({ force: true });
      await refreshBadge();
      return r;
    }
    case "disconnect":
      await store.remove([
        "token",
        "hubUrl",
        "last",
        "lastSentHash",
        "lastSentAt",
        ...platformKeys("sent"),
        ...platformKeys("last"),
      ]);
      await setBadge(null);
      return { ok: true };
    default:
      return { ok: false };
  }
}

/** Only from our content script, on the hub the user chose, for the pairing the user started. */
async function pair(msg, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab) return { ok: false };
  const { pending } = await store.get(["pending"]);
  const origin = new URL(sender.url ?? "about:blank").origin;
  const valid =
    pending &&
    msg.state === pending.state &&
    origin === pending.hubUrl &&
    Date.now() - pending.at < PAIR_TIMEOUT_MS &&
    typeof msg.token === "string" &&
    msg.token.startsWith("cedtx_");
  if (!valid) return { ok: false };
  await store.set({ hubUrl: pending.hubUrl, token: msg.token });
  await store.remove(["pending", "lastSentHash", "lastSentAt", ...platformKeys("sent")]);
  syncCookie({ force: true });
  refreshBadge();
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(reply, () => reply({ ok: false }));
  return true; // async reply
});
