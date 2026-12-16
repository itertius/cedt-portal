const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const STALE_MS = 3 * 24 * 60 * 60 * 1000;

/** The Intern Portal row: its status comes from the cookie sync in this browser. */
function showStatus(last) {
  const el = $("intern-status");
  if (!el) return;
  el.className = "meta";
  if (!last || last.state === "not-connected") {
    el.textContent = "Not synced yet.";
  } else if (last.state === "ok") {
    el.className = "meta ok";
    el.textContent = `Intern Portal synced ${ago(last.at)}${last.openings != null ? ` · ${last.openings} openings` : ""}.`;
  } else if (last.state === "needs-login") {
    el.className = "meta warn";
    el.textContent = "Log in to the Intern Portal to sync.";
  } else if (last.state === "unpaired") {
    el.className = "meta error";
    el.textContent = "This browser was disconnected in CEDT Hub. Connect it again.";
  } else {
    el.className = "meta error";
    el.textContent = last.message ?? "Sync failed.";
  }
}

function platformMeta(hub) {
  if (!hub?.lastSyncedAt) return "Not synced yet";
  const n = hub.items ?? 0;
  return `synced ${ago(Date.parse(hub.lastSyncedAt))} · ${n} ${n === 1 ? "item" : "items"}`;
}

function platformHint(p, hub) {
  if (hub?.loggedOut || p.last?.state === "needs-login") return `Log in to ${p.name} to sync.`;
  if (hub?.lastSyncedAt && Date.now() - Date.parse(hub.lastSyncedAt) > STALE_MS)
    return "Not synced in 3 days. Open it to refresh.";
  return null;
}

function row({ name, openUrl, meta = "", hint = null, metaId = null }) {
  const li = document.createElement("li");
  const title = document.createElement("strong");
  title.textContent = name;
  const info = document.createElement("span");
  info.className = "meta";
  info.textContent = meta;
  if (metaId) {
    info.id = metaId;
    info.setAttribute("role", "status");
  }
  const open = document.createElement("button");
  open.type = "button";
  open.className = "secondary";
  open.textContent = "Open";
  open.setAttribute("aria-label", `Open ${name}`);
  open.addEventListener("click", () => chrome.tabs.create({ url: openUrl }));
  li.append(title, info, open);
  if (hint) {
    const h = document.createElement("span");
    h.className = "warn hint";
    h.textContent = hint;
    li.append(h);
  }
  return li;
}

/** One address field per platform in Advanced (built once, so a re-render keeps typing). */
function renderOrigins(platforms) {
  const box = $("origins");
  if (box.childElementCount) return;
  for (const p of platforms) {
    const label = document.createElement("label");
    label.textContent = `${p.name} address`;
    const input = document.createElement("input");
    input.type = "url";
    input.id = `origin-${p.id}`;
    input.dataset.id = p.id;
    input.value = p.override;
    input.placeholder = new URL(p.openUrl).origin;
    label.append(input);
    box.append(label);
  }
}

async function render() {
  const s = await send({ type: "get-state" });
  $("portal").value = s.portalUrl;
  $("preview").checked = s.preview;
  renderOrigins(s.platforms);
  $("paired").hidden = !s.paired;
  $("unpaired").hidden = s.paired;
  if (s.paired) {
    $("who").textContent = `Connected to ${new URL(s.hubUrl).host}.`;
    // Ask the hub who we are and what it has per platform (best effort; offline-safe).
    let hub = null;
    try {
      const { token } = await chrome.storage.local.get(["token"]);
      const res = await fetch(`${s.hubUrl}/api/extension/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) hub = await res.json();
    } catch {}
    if (hub?.user?.name)
      $("who").textContent = `Connected to ${new URL(s.hubUrl).host} as ${hub.user.name}.`;
    $("platforms").replaceChildren(
      row({ name: "Intern Portal", openUrl: s.portalUrl, metaId: "intern-status" }),
      ...s.platforms.map((p) => {
        const h = hub?.connectors?.[p.id];
        return row({
          name: p.name,
          openUrl: p.openUrl,
          meta: platformMeta(h),
          hint: platformHint(p, h),
        });
      }),
    );
    showStatus(s.last);
  } else if (s.last?.state === "unpaired") {
    $("unpaired").querySelector("p").textContent =
      "This browser was disconnected in CEDT Hub. Connect it again to keep syncing.";
  }
}

$("hub").addEventListener("change", () => {
  $("hub-custom").hidden = $("hub").value !== "custom";
});
$("connect").addEventListener("click", async () => {
  const hubUrl = $("hub").value === "custom" ? $("hub-custom").value : $("hub").value;
  try {
    new URL(hubUrl);
  } catch {
    $("hub-custom").focus();
    return;
  }
  await send({ type: "start-pair", hubUrl });
  window.close();
});
$("sync").addEventListener("click", async () => {
  $("sync").disabled = true;
  showStatus(await send({ type: "sync-now" }));
  $("sync").disabled = false;
});
$("disconnect").addEventListener("click", async () => {
  await send({ type: "disconnect" });
  render();
});
$("save-portal").addEventListener("click", async () => {
  await send({ type: "set-portal", portalUrl: $("portal").value });
  const origins = Object.fromEntries(
    [...$("origins").querySelectorAll("input")].map((i) => [i.dataset.id, i.value.trim()]),
  );
  const r = await send({ type: "set-origins", origins, preview: $("preview").checked });
  $("advanced-error").textContent = r?.ok ? "" : (r?.error ?? "Could not save.");
  render();
});

// Live status: re-render whenever the background worker records a new sync result.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.keys(changes).some((k) => k === "token" || k.startsWith("last")))
    render();
});

render();
