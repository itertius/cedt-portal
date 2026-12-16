# Design System: CEDT Hub

Ported from the owner's portfolio (`witsanupong-kolakul.com`, source `~/Code/portfolio/DESIGN.md`), so the hub and the portfolio read as one voice. The hub has no 3D scene: it is a workspace, so the portfolio's "observatory" becomes a calm dark app with a light "day" variant.

## Principles

- **Night by default, day on request.** `html[data-theme]` is `dark` or `light`. The choice is stored in `localStorage` and applied by an inline script before paint. The toggle sits in the top bar.
- **One warm voice.** Orange (`--o-cta`) means "act here" or "focus is here": primary buttons, the focus ring, the current nav item, the unread badge, today in the calendar. It is never decoration.
- **Solid under text.** Everything read sits on a solid surface (`--o-surface`) with a 1px hairline (`--o-line`). No glow, texture or gradient behind text. No resting shadows.
- **Source colours code origin, not action.** A small dot marks where an item came from: MCV blue, hub silver, Google Calendar lavender, study group sky, Talent Journey gold. Never a coloured side stripe.
- **Display names things.** Unbounded is for headings and the brand. Manrope carries every fact and button. Thai falls through to Noto Thai per glyph, with line height 1.8 (headings 1.35).

## Tokens

All colours are CSS variables in `apps/web/app/globals.css` (`--o-*` and `--src-*`). Do not hard-code a hex in a component. Radii: 10px fields and chips, 16px cards, 999px buttons, tags and badges, 50% icon buttons. Touch target `--hit` is 44px.

## Components

- **Top bar** (`components/nav.tsx`): brand mark + name, section links (current one underlined in orange), notification bell with unread badge, theme toggle. Wraps under 820px.
- **Button**: pill, orange fill, ink text, 44px. `.secondary` is an outlined ghost. `.small` is 36px. Hover lifts 2px, 0.2s on `cubic-bezier(0.22, 1, 0.36, 1)`.
- **Card**: surface, hairline, 16px radius, 1.25rem x 1.5rem padding. `.alert` is a full orange outline.
- **Tag**: hairline pill with dust-blue text; `src-*` adds the source dot.
- **Fields**: 44px tall, 10px radius, background `--o-bg`, 2px orange focus ring.
- **Calendar**: a 7-column grid in a rounded frame; today is an orange pill; items carry a source dot.
- **Dashboard**: one column on phones, two balanced columns from 1000px.

## Do

- Keep every text at 13px or larger and reading text at 17px.
- Keep contrast at 4.5:1 or better in both themes (check the day variant too).
- List transition properties explicitly, keep hover lifts at 3px or less, honour `prefers-reduced-motion`.
- Keep every control a real, keyboard-focusable element.

## Don't

- No coloured side stripes, numbered sections, gradient badges, `transition: all`, or uppercase kicker labels.
- No second accent colour next to orange.
- Do not hard-code colours into a page; add a token instead.

## Fonts

Unbounded, Manrope and Noto Sans Thai are self-hosted from `apps/web/app/fonts/` (SIL Open Font License, latin and thai subsets from Google Fonts).
