# CEDT Hub browser extension

Keeps your CEDT Intern Portal session synced with your CEDT Hub, so you never paste a cookie, and
brings your Talent Journey score requests and Nisitez forms into the hub while you use those sites.

- It reads cookies of `cedtintern.cp.eng.chula.ac.th` only, and only the background worker talks
  to CEDT Hub (see `host_permissions` in `manifest.json`).
- Platform collectors (`collectors/*.js`, listed in `PLATFORMS` in `background.js`) run only on
  exact pages (Talent `/score-requests`, Nisitez `/portal/inbox` and `/portal/links`, plus its `/login` to report a logged-out visit), read what
  the page already shows, and hand normalized rows to the worker. Platform logins, cookies and
  tokens never leave the page, and the Nisitez portal home (grades) is never read.
- Until the platform owners agree, Talent Journey and Nisitez are read only after you tick
  **Read Talent Journey and Nisitez (preview)** under Advanced. Address overrides there accept
  only localhost or a host the manifest already grants.
- An unchanged payload is re-sent at most every 10 minutes; the hub accepts one per minute.
- Linking uses a one-time token issued by the hub after you click **Allow**. The hub stores only a
  hash of it, and you can disconnect any browser in Settings.
- The cookie is sent only when it changes (or every 6 h at most), and the hub stores it encrypted.

## Install (Chrome, Edge, Brave, Arc)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this folder (`apps/extension`).
3. Pin the **CEDT Hub** icon, click it, then **Connect to CEDT Hub** → **Allow**.
4. Log in to the Intern Portal once. From then on your hub stays up to date by itself.

The icon badge shows how many open tasks your hub has. The popup lists each platform with its last
sync, item count and an **Open** button, and asks you to log in or visit a platform when its data is
missing or more than 3 days old.

## Development

- No build step. Edit the files, then press the reload button on `chrome://extensions`.
- `node make-icons.mjs` regenerates the icons.
- End-to-end test: `e2e/tests/phase4-extension.spec.ts` loads this folder into Chromium and points
  the platform addresses (Advanced) at the local mocks.
- Adding a platform: a collector in `collectors/`, an entry in `PLATFORMS` with its `js`, and a
  hub ingester in `apps/web/lib/ingest/index.ts`.
