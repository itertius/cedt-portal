// CEDT Hub collector for Nisitez. Runs only on /portal/inbox, /portal/links and /login (see
// PLATFORMS in background.js). It reads those two pages in the student's own session and sends
// just: forms {uuid, title, type, sentAt, answered} and links {title, url, description}.
// It never reads the portal home (/portal: grades) and never the regcode shown next to a title.
(() => {
  const send = (body) => chrome.runtime.sendMessage({ type: "ingest", connector: "nisitez", body });

  if (location.pathname.startsWith("/login")) {
    send({ loggedIn: false }); // Nisitez sends logged-out visits here
    return;
  }

  const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

  /** The page itself, or the other page fetched same-origin; null if it failed, "login" if logged out. */
  async function page(path) {
    if (location.pathname.replace(/\/$/, "") === path) return document;
    try {
      const res = await fetch(path, { credentials: "same-origin" });
      if (new URL(res.url).pathname.startsWith("/login")) return "login";
      if (!res.ok) return null;
      return new DOMParser().parseFromString(await res.text(), "text/html");
    } catch {
      return null;
    }
  }

  /** The inbox's forms, or null when the page is not the inbox we know (never send a false []). */
  function forms(doc) {
    const out = [];
    const anchors = doc.querySelectorAll('a[href^="/portal/inbox/"]');
    const heading = [...doc.querySelectorAll("h1, h2")].some((h) =>
      text(h).includes("แบบฟอร์มและคำขอ"),
    );
    if (anchors.length === 0 && !heading) return null;
    for (const a of anchors) {
      const uuid = a.getAttribute("href").slice("/portal/inbox/".length).split(/[/?#]/)[0];
      // Strict: the title paragraph only, so the regcode beside it never comes along.
      const title = text(a.querySelector("p.truncate"));
      if (!uuid || !title) continue;
      const [type = "", sent = ""] = text(a.querySelector("p.text-xs")).split(" · ");
      out.push({
        uuid,
        title,
        type,
        sentAt: sent.replace("ส่งเมื่อ", "").trim(),
        // Anything but "answered" (or no badge) is still pending.
        answered: text(a.querySelector('[data-slot="badge"]')) === "ตอบแล้ว",
      });
    }
    return out;
  }

  function links(doc) {
    const out = [];
    // Only the page's own list items (title span + "(เปิดในแท็บใหม่)"), not layout links.
    for (const a of doc.querySelectorAll('a[target="_blank"][href]')) {
      if (!text(a).includes("(เปิดในแท็บใหม่)")) continue;
      let url;
      try {
        url = new URL(a.getAttribute("href"), location.href);
      } catch {
        continue;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") continue; // never javascript:
      out.push({
        title: text(a.querySelector("span")).replace("(เปิดในแท็บใหม่)", "").trim(),
        url: url.href,
        description: text(a.querySelector("p")),
      });
      if (out.length >= 50) break;
    }
    return out;
  }

  (async () => {
    const [inbox, linksPage] = await Promise.all([page("/portal/inbox"), page("/portal/links")]);
    if (inbox === "login" || linksPage === "login") return send({ loggedIn: false });
    const data = {};
    const inboxForms = inbox && forms(inbox);
    if (inboxForms) data.forms = inboxForms.slice(0, 300);
    if (linksPage) data.links = links(linksPage);
    if (data.forms || data.links) send({ loggedIn: true, data });
  })();
})();
