# "Ted's Life" — Admin-Only Cinematic Map Deck

**Date:** 2026-07-01
**Status:** Approved design — ready for implementation planning
**Scope:** One new admin-only top-level page in the Family Archive SPA.

## Summary

Add a new admin-only tab, **"Ted's Life"**, to the Family Archive SPA. It presents Ted's life as an interactive, full-screen slide deck built around a stylized SVG map of the United States. As the presenter advances through chapters, the "camera" pans/zooms to each city, a pin drops, and an animated dashed line traces the journey. It replaces a traditional Slides presentation with something interactive and fun, leaning into computed "fun facts."

The page is a self-contained presentation surface. The family tree and family content are shown elsewhere in the app during a live presentation, so this page deliberately excludes family content.

## Goals

- A presentation-quality, interactive retelling of Ted's geographic life journey.
- Visible only to admins; invisible to family and other signed-in accounts.
- "Wow" factor via a map-driven camera, animated pins/paths, and count-up fun-fact stats.
- Zero new dependencies; CSP-safe; matches the existing hand-crafted visual design.
- Easy to edit later: all copy and data live in one config array.

## Non-Goals

- No family tree, family members, or family photos on this page (shown elsewhere when presenting).
- No backend/Supabase changes, no new tables — this is a static, client-only presentation.
- No exact birth years or hard dates — story is framed by life stage and duration only.
- No external mapping library (Leaflet/Mapbox) — would require external JS/CSS and conflict with the site CSP.

## The Story (source content)

Ted's journey, in order:

1. Born in **Reno, NV**.
2. Moved to **Las Vegas, NV** in **4th grade**; stayed through **sophomore year of college** (2nd year).
3. Moved to **Houston, TX**; bought his **first house for $150,000**; lived there **7 years**.
4. Moved to **San Francisco, CA**; stayed **14 years** (longest chapter).
5. Moved **back to Las Vegas, NV** — where he is now.

**Signature fun fact:** attended **5 different elementary schools** across Reno and Las Vegas.

## Chapters (7 slides)

1. **Title** — "TED'S LIFE" over a faint, fully-zoomed-out map. Prompt: *"press → to begin"*.
2. **Reno** — born here · *"where it all began"*. Camera at Reno, pin drops.
3. **Las Vegas (growing up)** — moved in 4th grade, stayed through sophomore year of college. Signature fun-fact reveal: **5 elementary schools across Reno & Vegas** (animated count-up).
4. **Houston, TX** — first house **$150,000** (count-up) · 🏠 7 years · playful callout: *"good luck finding that today 😅"*.
5. **San Francisco** — 14 years · labeled as the longest chapter.
6. **Back to Las Vegas** — full circle · *"home again"*.
7. **By the numbers** — closing stats slide; all derived stats animate as count-up counters.

## Derived Fun Facts ("go all in")

Computed from the journey, era-based (no hard years):

| Stat | Value | Notes |
|------|-------|-------|
| Elementary schools | **5** | Given; the signature fun fact. |
| Cities called home | **4** | Reno, Las Vegas, Houston, San Francisco (Vegas twice). |
| Major moves | **4** | Reno→Vegas, Vegas→Houston, Houston→SF, SF→Vegas. |
| Miles traveled | **~4,400** | Approx. sum of the four legs; presented as approximate. |
| Houston | **7 years** | Given. |
| San Francisco | **14 years** | Given; longest single chapter. |
| First home | **$150,000** | Given. |

Durations for the childhood Vegas stint are described softly (e.g. "grade school through college") rather than as a hard number, since it depends on birth year.

## Approaches Considered

1. **Hand-built inline SVG US map (CHOSEN).** Simplified US silhouette embedded as SVG; cities plotted at fixed coordinates; animated dashed travel path; CSS-transform camera zoom/pan. Zero dependencies, CSP-safe, fully styleable with the site palette, matches the hand-crafted aesthetic.
2. **Real map tiles (Leaflet/Mapbox).** Rejected — requires external JS/CSS + network, conflicts with the strict CSP (no CDN, no `unsafe-inline`), and adds heavy dependencies to a local-first app.
3. **Abstract dot map (no US outline).** Rejected — simplest, but loses the coast-to-coast geographic payoff that makes the story land.

## Architecture & Integration

The app is a vanilla-JS SPA: markup in `index.html`, logic in per-view objects in `app.js`, hand-written CSS in `styles.css`. No build step, no framework, strict CSP (no inline `<script>`, no inline event handlers — all listeners attached via the existing `on()` helper in `app.js`).

### Admin gating

Reuses the existing mechanism — **no new auth logic**. A nav button marked `data-admin-only` is hidden by CSS unless `document.body` has the `is-admin` class (toggled from `Auth.isAdmin()`). Route protection mirrors existing admin tabs: if a non-admin somehow targets the view, routing falls back to `tree`.

### Insertion points

1. **`index.html` — nav:** add `<button class="nav-tab" data-view="tedslife" data-admin-only role="tab">Ted's Life</button>` alongside the other tabs.
2. **`index.html` — view container:** add `<main id="view-tedslife" class="view" hidden>…</main>` containing the deck shell: stage, SVG map layer, story-card layer, controls (prev/next, progress dots, Present/fullscreen), and the count-up markup for the closing slide.
3. **`app.js` — route guard:** add `if (name === 'tedslife' && !Auth.isAdmin()) name = 'tree';` in the navigation switch.
4. **`app.js` — visibility toggle:** add `$('#view-tedslife').hidden = name !== 'tedslife';`.
5. **`app.js` — render hook:** add `if (name === 'tedslife') TedsLifeView.render();`.
6. **`app.js` — view object:** add `const TedsLifeView = { CHAPTERS: [...], STATS: [...], current: 0, init(){…}, render(){…}, go(i){…}, next(), prev(), enterFullscreen(), animateCounters() }` following the existing view pattern (e.g. `RecipesView`). All copy and city/fun-fact data live in the `CHAPTERS`/`STATS` config at the top.
7. **`app.js` — init call:** add `TedsLifeView.init();` alongside the other view `init()` calls.
8. **`styles.css`:** append a scoped `.tedslife-*` block using only existing custom properties.
9. **`app.js` — CHANGELOG:** prepend a **v4.66** entry (per project rule to always update the changelog).

### Rendering & interaction model

- `TedsLifeView.current` holds the active chapter index; `render()` is idempotent and rebuilds the story card + repositions the camera for `current`.
- **Camera:** a CSS `transform` (scale + translate) on the map layer animates toward the active city's coordinates. Pins are positioned at fixed percentage coordinates; the active pin pulses. The travel path is an SVG `<path>` whose `stroke-dashoffset` animates to "draw" each new leg.
- **Controls:** `→` / `Space` / on-screen ▶ = next; `←` = prev; `Home`/`End` = jump to first/last; progress dots jump to a chapter. A **Present** button requests fullscreen via the Fullscreen API on the deck element.
- **Counters:** count-up animations via `requestAnimationFrame` on the Houston price and the closing stats.
- Keyboard listeners are scoped so they only act while the Ted's Life view is visible.

### City coordinates (approximate, for the SVG map)

Refined during implementation; approximate placement on a US silhouette (west→east):

- San Francisco, CA — far-west coast, mid-height
- Reno, NV — far west, slightly north of Vegas
- Las Vegas, NV — west, below Reno
- Houston, TX — south-central

## Accessibility

- Full keyboard navigation with visible focus states and `aria-label`s on controls; the deck uses appropriate roles.
- Respects `prefers-reduced-motion`: skips the camera pan and count-up animations (jumps to final values) for users who need it.
- Sufficient color contrast using existing ink/paper tokens.

## Styling

Uses existing design tokens exclusively — no new colors:

- Map & pins: forest-green (`--brand-*`).
- Travel path & accents: copper (`--accent-*`).
- Background: warm cream paper (`--paper*`).
- Type: Fraunces display for headings, Inter for body.
- Shadows/radii/spacing: existing `--shadow-*`, `--radius-*`, `--space-*` scales.
- Motion: existing `--ease-spring` / `--ease-out`.

## Testing / Verification

- Serve locally (`node serve.mjs`) and screenshot each chapter to confirm layout, camera framing, and palette match (per project screenshot workflow, adapted to this Mac/Playwright setup).
- Verify the tab is hidden for a non-admin/family session and visible for an admin.
- Verify keyboard controls, progress dots, fullscreen, and counters.
- Verify `prefers-reduced-motion` disables animation.

## Editing Later

All copy, per-city data, and fun-fact stats live in the `CHAPTERS` and `STATS` config arrays at the top of `TedsLifeView`. Adding a hard year to a chapter, tweaking wording, or adjusting a stat is a one-place edit.
