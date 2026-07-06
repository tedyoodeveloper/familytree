# Shared Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a weekly time-grid view, an independent Work/Personal/Family filter, and an in-app "personal appointment" flow to the Family Archive Calendar page.

**Architecture:** Extend the existing `CalendarView`, `GoogleCalendar`, and internal event model in `app.js`. All new state lives in the single Supabase `archive` JSONB blob (via `Store.save()`), so no new table and no new OAuth scope. Google stays read-only; appointments are internal events tagged `category:'personal'` with times. Admin-only, matching current calendar gating.

**Tech Stack:** Vanilla JS (no framework/build), hand-written CSS with existing custom-property tokens, Supabase (existing archive blob + RLS), Google Identity Services (existing, unchanged). Verification uses the project's Playwright harness scripts in `tools/` + `node --check` (there is no unit-test runner in this repo).

## Global Constraints

- **Branch:** implement on a fresh branch off `origin/main` named `v4.72-shared-calendar` (create via a git worktree at execution time). Do NOT branch off `v4.66-teds-life`.
- **No new dependencies, no CDN, no inline `<script>`/inline event handlers** (strict CSP; attach listeners via the existing `on(el, ev, fn)` helper). Inline `<style>`/SVG is fine.
- **No new OAuth scope; no writes to Google** (keep `calendar.readonly`; no `events.insert`).
- **No new Supabase table** — persist all new state in `Store.state` (the archive blob) via `Store.save()`.
- **Admin-only** for all new calendar features; reuse `Auth.isAdmin()` / `Auth.canUseGoogleCalendar()` / `Auth.canEditCalendarEvents()`. Do not change family-role access.
- **Styling:** hand-written CSS only, using existing tokens (`--brand-*`, `--accent-*`, `--ink-*`, `--paper*`, `--shadow-*`, `--radius-*`, `--space-*`, `--font-display`, `--font-sans`, `--ease-*`). No Tailwind, no Google blue as a theme color.
- **Changelog:** on ship, add one entry to `changelog.json` (repo root) and bump `const APP_VERSION` in `app.js` (the inline array no longer exists on `main`). Newest entry first; family-facing prose.
- **DOM helpers available:** `$(sel)`, `$$(sel)`, `on(el,ev,fn)`, `escape(str)`, `clamp(n,lo,hi)`, `toIsoDate(date)`, `uid(prefix)`, `toast(msg[,kind])`.
- **Verify locally:** `node serve.mjs` serves the repo at `http://localhost:3000`; Playwright is installed in the repo's `node_modules`. Harness scripts must run from the repo root. Filter Supabase noise in harnesses with `!/status of 400/.test(text)` (existing pattern).

---

## File Structure

- `app.js` (modify): `Store` state defaults + load-time backfill; `GoogleCalendar` (normalization helper + category setter); `CalendarView` (view mode, week rendering, filter application, toolbar wiring); new `AppointmentModal` object near `CalendarView`; `APP_VERSION` bump.
- `index.html` (modify): Calendar toolbar (Month/Week toggle, filter chips, "+ Appointment" button), a `#cal-week` grid container beside `#cal-grid`, a new lightweight `#appt-modal`, and a Work/Personal/Other `<select>` in the per-calendar rows the gcal modal renders.
- `styles.css` (modify): new `.cal-week-*`, `.cal-filter-*`, and `.appt-*` blocks; a category `<select>` style in the gcal modal.
- `changelog.json` (modify): one new v4.72 entry.
- `tools/verify-calendar.mjs` (create): Playwright harness that drives the mock-family app (no Supabase login) and asserts the new behaviors.

**Weekday order:** the month grid uses Sun-first (`['Sun','Mon','Tue','Wed','Thu','Fri','Sat']`, app.js:7534). The week view MUST use the same Sun-first order.

**Category vocabulary (used everywhere):**
- Google calendars: `category ∈ {'work','personal','other'}` on `cfg.calendars[]` (default `'other'`).
- Internal events: `category ∈ {'family','personal'}` (default `'family'`; appointments = `'personal'`).
- Filter groups: `work` (Google `work`), `personal` (Google `personal` + internal `personal`), `family` (internal `family` + birthdays + anniversaries + holidays + reminders).

---

## Task 1: State foundation — view mode, filters, event-category backfill

**Files:**
- Modify: `app.js` — the object literal that defines the default app state (search `state.events ||=` / the app-state initializer near `app.js:1006` and the load/hydrate path in `Store`).
- Test: `tools/verify-calendar.mjs` (create; extended in later tasks).

**Interfaces:**
- Produces: `Store.state.calendarView` (`'week'|'month'`, default `'week'`), `Store.state.calendarFilters` (`{work:boolean, personal:boolean, family:boolean}`, default all `true`), and every item in `Store.state.events` has a `category` string (`'family'` unless already `'personal'`).
- Consumes: existing `Store.save()`, `Store.state`.

- [ ] **Step 1: Write the failing harness check**

Create `tools/verify-calendar.mjs` (run from repo root; server must be running):

```js
// Playwright harness for the Shared Calendar feature. Run: node tools/verify-calendar.mjs
import { chromium } from 'playwright';

const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = [];
p.on('pageerror', e => errs.push('pageerror: ' + e.message));
p.on('console', m => { if (m.type() === 'error' && !/status of 400/.test(m.text())) errs.push('console: ' + m.text()); });
await p.goto('http://localhost:3000', { waitUntil: 'networkidle' });

// Force an admin session with no Supabase, then open the Calendar.
await p.evaluate(() => {
  const login = document.getElementById('login-view');
  const app = document.getElementById('app-view');
  if (login) login.hidden = true;
  if (app) app.hidden = false;
  Auth.current = 'admin-bootstrap';
  document.body.classList.add('is-admin');
});

const state = await p.evaluate(() => ({
  view: Store.state.calendarView,
  filters: Store.state.calendarFilters,
  allEventsHaveCategory: (Store.state.events || []).every(e => typeof e.category === 'string'),
}));
console.log('TASK1', JSON.stringify(state));
console.assert(state.view === 'week', 'calendarView should default to week');
console.assert(state.filters && state.filters.work === true && state.filters.personal === true && state.filters.family === true, 'filters default all true');
console.assert(state.allEventsHaveCategory, 'every event has a category');

console.log(errs.length ? ('ERRORS:\n' + errs.join('\n')) : 'no console/page errors');
await b.close();
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `node serve.mjs & sleep 1; node tools/verify-calendar.mjs`
Expected: assertion failures (`calendarView` undefined, `filters` undefined).

- [ ] **Step 3: Add defaults + backfill in `app.js`**

In the app-state default initializer (where `events`, `reminders`, `googleCalendar` defaults live near `app.js:1006`), add defaults so a fresh/empty state has them:

```js
// Shared Calendar (v4.72): view mode + filter groups persisted in the blob.
calendarView: 'week',            // 'week' | 'month'
calendarFilters: { work: true, personal: true, family: true },
```

Then in `Store`'s load/hydrate path (where existing backfills run — search for other `Store.state.X ||=` / defensive backfills applied after loading state), add:

```js
// v4.72 backfills — tolerate older blobs saved before Shared Calendar shipped.
if (Store.state.calendarView !== 'week' && Store.state.calendarView !== 'month') Store.state.calendarView = 'week';
if (!Store.state.calendarFilters || typeof Store.state.calendarFilters !== 'object') {
  Store.state.calendarFilters = { work: true, personal: true, family: true };
}
(Store.state.events || []).forEach(ev => { if (!ev.category) ev.category = 'family'; });
```

- [ ] **Step 4: Run the harness to confirm it passes**

Run: `node tools/verify-calendar.mjs`
Expected: `TASK1 {"view":"week","filters":{...all true},"allEventsHaveCategory":true}` and `no console/page errors`.

- [ ] **Step 5: Commit**

```bash
git add app.js tools/verify-calendar.mjs
git commit -m "feat(calendar): persist view mode + filter groups; backfill event category"
```

---

## Task 2: Retain Google event times + category (normalization helper)

**Files:**
- Modify: `app.js` — `GoogleCalendar.fetchEventsForMonth` (around `app.js:7418-7455`); extract the per-item mapping into a pure helper `GoogleCalendar.normalizeEvent(ev, cal)`.
- Test: `tools/verify-calendar.mjs` (add a Task-2 block).

**Interfaces:**
- Produces: `GoogleCalendar.normalizeEvent(rawGoogleEvent, calObj)` → `{ id, date, summary, htmlLink, color, calendarName, allDay, startTime, endTime, category }` where `startTime`/`endTime` are `'HH:MM'` (local) or `null` for all-day; `category = calObj.category || 'other'`. `fetchEventsForMonth` returns an array of these.
- Consumes: `cfg.calendars[]` items now may carry `category` (added in Task 3; default `'other'` here).

- [ ] **Step 1: Add a Task-2 block to the harness (unit-style, pure helper)**

Append to `tools/verify-calendar.mjs` before `await b.close();`:

```js
const norm = await p.evaluate(() => {
  const timed = GoogleCalendar.normalizeEvent(
    { id: 'x1', summary: 'Standup', htmlLink: 'h',
      start: { dateTime: '2026-07-07T09:30:00-07:00' }, end: { dateTime: '2026-07-07T10:00:00-07:00' } },
    { id: 'c1', summary: 'Work', color: '#123', category: 'work' });
  const allDay = GoogleCalendar.normalizeEvent(
    { id: 'x2', summary: 'Holiday', start: { date: '2026-07-04' }, end: { date: '2026-07-05' } },
    { id: 'c2', summary: 'Personal', color: '#456', category: 'personal' });
  return { timed, allDay };
});
console.log('TASK2', JSON.stringify(norm));
console.assert(norm.timed.startTime === '09:30' && norm.timed.endTime === '10:00', 'timed event keeps HH:MM');
console.assert(norm.timed.allDay === false && norm.timed.category === 'work', 'timed flags');
console.assert(norm.allDay.allDay === true && norm.allDay.startTime === null && norm.allDay.category === 'personal', 'all-day flags');
```

- [ ] **Step 2: Run to confirm it fails**

Run: `node tools/verify-calendar.mjs`
Expected: FAIL — `GoogleCalendar.normalizeEvent is not a function`.

- [ ] **Step 3: Implement the helper and use it**

Add to the `GoogleCalendar` object (near `fetchEventsForMonth`):

```js
// Convert a raw Google event + its calendar into the grid's normalized shape.
// Keeps local HH:MM start/end for the week time-grid; null for all-day. (v4.72)
normalizeEvent(ev, cal) {
  const isAllDay = !!ev.start?.date;
  const startIso = ev.start?.dateTime || null;
  const endIso   = ev.end?.dateTime || null;
  const hhmm = (iso) => {
    if (!iso) return null;
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const date = ev.start?.date || (startIso ? startIso.slice(0, 10) : null);
  return {
    id: 'g:' + ev.id,
    date,
    summary: ev.summary || '(no title)',
    htmlLink: ev.htmlLink || '',
    color: cal.color || 'var(--accent-500)',
    calendarName: cal.summary || '',
    allDay: isAllDay,
    startTime: isAllDay ? null : hhmm(startIso),
    endTime:   isAllDay ? null : hhmm(endIso),
    category: cal.category || 'other',
  };
},
```

Then in `fetchEventsForMonth`, replace the inline object build (the block that currently sets `{ id, date, summary, htmlLink, color, calendarName, allDay }` from each `ev`) with a call to the helper:

```js
// inside the per-calendar / per-event loop, replacing the inline mapping:
const norm = this.normalizeEvent(ev, cal);
if (!norm.date) continue;      // skip events with no resolvable date
out.push(norm);
```

(Preserve the surrounding loop, `cal` variable, and the `eventCache` behavior exactly; only the per-item construction changes.)

- [ ] **Step 4: Run to confirm it passes**

Run: `node tools/verify-calendar.mjs`
Expected: `TASK2 {...}` with the three assertions passing; still `no console/page errors`.

- [ ] **Step 5: Commit**

```bash
git add app.js tools/verify-calendar.mjs
git commit -m "feat(calendar): normalize Google events with start/end times + category"
```

---

## Task 3: Work/Personal/Other tagging in the Connect-Google modal

**Files:**
- Modify: `app.js` — `GoogleCalendar` (add `setCalendarCategory`), `CalendarView.renderGoogleModal` (the per-calendar row around `app.js:7857`).
- Modify: `styles.css` — small style for the category select.
- Test: `tools/verify-calendar.mjs` (Task-3 block).

**Interfaces:**
- Produces: `GoogleCalendar.setCalendarCategory(id, category)` persists `cfg.calendars[].category` and clears `eventCache`. Each calendar row renders a `<select class="gcal-cat" data-gcal-cat="{id}">` with Work/Personal/Other.
- Consumes: `GoogleCalendar.config()`, `Store.save()`.

- [ ] **Step 1: Add Task-3 harness block**

Append before `await b.close();`:

```js
const cat = await p.evaluate(() => {
  Store.state.googleCalendar = { clientId: 'x', accessToken: '', tokenExpiresAt: 0, userEmail: '',
    calendars: [{ id: 'c1', summary: 'Work', color: '#123', enabled: true }], lastSync: 0, showEvents: true };
  GoogleCalendar.setCalendarCategory('c1', 'work');
  return GoogleCalendar.config().calendars[0].category;
});
console.log('TASK3', cat);
console.assert(cat === 'work', 'category persists on calendar');
```

- [ ] **Step 2: Run to confirm it fails**

Run: `node tools/verify-calendar.mjs`
Expected: FAIL — `GoogleCalendar.setCalendarCategory is not a function`.

- [ ] **Step 3: Add the setter**

In `GoogleCalendar`, next to `setCalendarEnabled`:

```js
setCalendarCategory(id, category) {
  const cfg = this.config();
  const c = (cfg.calendars || []).find(x => x.id === id);
  if (!c) return;
  c.category = (category === 'work' || category === 'personal') ? category : 'other';
  Store.state.googleCalendar = cfg;
  Store.save();
  this.eventCache.clear();
},
```

- [ ] **Step 4: Render the selector + wire it**

In `renderGoogleModal`, the per-calendar row currently is (around app.js:7857):

```js
<label class="gcal-cal-row">
  <input type="checkbox" data-gcal-id="${escape(c.id)}" ${c.enabled ? 'checked' : ''} />
  ... calendar name ...
</label>
```

Add a category select inside that row (after the name span). Use the exact `c` in scope:

```js
<select class="gcal-cat" data-gcal-cat="${escape(c.id)}" aria-label="Calendar type">
  <option value="work"     ${c.category === 'work' ? 'selected' : ''}>Work</option>
  <option value="personal" ${c.category === 'personal' ? 'selected' : ''}>Personal</option>
  <option value="other"    ${(c.category || 'other') === 'other' ? 'selected' : ''}>Other</option>
</select>
```

Then near the existing `body.querySelectorAll('[data-gcal-id]')` wiring (app.js:7877), add:

```js
body.querySelectorAll('[data-gcal-cat]').forEach(sel => on(sel, 'change', () => {
  GoogleCalendar.setCalendarCategory(sel.dataset.gcalCat, sel.value);
  this.render();
}));
```

- [ ] **Step 5: Add the select style**

In `styles.css`, near existing `.gcal-cal-row` rules:

```css
.gcal-cal-row { display: flex; align-items: center; gap: var(--space-3); }
.gcal-cat { margin-left: auto; font-size: 12px; padding: 3px 8px; border-radius: var(--radius-sm);
  border: 1px solid var(--ink-200); background: #fff; color: var(--ink-800); }
```

- [ ] **Step 6: Run harness + screenshot the modal**

Run: `node tools/verify-calendar.mjs` → `TASK3 work`, assertion passes.
Then screenshot: extend the harness to open the modal (`CalendarView.openGoogleModal()` after seeding a configured `googleCalendar`) and `await p.screenshot({ path: 'temporary screenshots/cal-gcal-modal.png' })`; open the PNG and confirm each calendar row shows a Work/Personal/Other dropdown.

- [ ] **Step 7: Commit**

```bash
git add app.js styles.css tools/verify-calendar.mjs
git commit -m "feat(calendar): tag Google calendars as Work/Personal/Other in connect modal"
```

---

## Task 4: Filter chips (Work/Personal/Family) applied to Month view

**Files:**
- Modify: `index.html` — add a `#cal-filters` chip row to the calendar toolbar/legend area (inside `#view-calendar`, near `.cal-toolbar`).
- Modify: `app.js` — `CalendarView`: `renderFilters()`, `filterGroupFor(item)`, apply filter when building month cells; wire chip clicks.
- Modify: `styles.css` — `.cal-filter-*` chip styles.
- Test: `tools/verify-calendar.mjs` (Task-4 block).

**Interfaces:**
- Produces: `CalendarView.filterOn(group)` → boolean (reads `Store.state.calendarFilters`); `CalendarView.setFilter(group, on)` persists + re-renders; `CalendarView.groupOf(kind, category)` → `'work'|'personal'|'family'` mapping used by both views.
- Consumes: `Store.state.calendarFilters` (Task 1), event `category`, Google normalized `category` (Task 2).

- [ ] **Step 1: Add Task-4 harness block**

Append before `await b.close();`:

```js
const filt = await p.evaluate(() => {
  const g = (kind, cat) => CalendarView.groupOf(kind, cat);
  return {
    work: g('google', 'work'), pers: g('google', 'personal'), oth: g('google', 'other'),
    apptGroup: g('event', 'personal'), famEvent: g('event', 'family'), bday: g('birthday'),
  };
});
console.log('TASK4', JSON.stringify(filt));
console.assert(filt.work === 'work' && filt.pers === 'personal' && filt.oth === 'work', 'google other→work bucket');
console.assert(filt.apptGroup === 'personal' && filt.famEvent === 'family' && filt.bday === 'family', 'internal buckets');
```

(Design note: Google `'other'` calendars fall into the **Work** group so they are never orphaned; personal Google + internal personal = **Personal**.)

- [ ] **Step 2: Run to confirm it fails**

Run: `node tools/verify-calendar.mjs`
Expected: FAIL — `CalendarView.groupOf is not a function`.

- [ ] **Step 3: Add the grouping + filter helpers**

In `CalendarView`:

```js
// Map any calendar item to one of the three filter groups. (v4.72)
groupOf(kind, category) {
  if (kind === 'google') return category === 'personal' ? 'personal' : 'work'; // work + other → work
  if (kind === 'event')  return category === 'personal' ? 'personal' : 'family';
  return 'family'; // birthday / anniversary / holiday / reminder
},
filterOn(group) {
  const f = Store.state.calendarFilters || { work: true, personal: true, family: true };
  return f[group] !== false;
},
setFilter(group, on) {
  Store.state.calendarFilters ||= { work: true, personal: true, family: true };
  Store.state.calendarFilters[group] = !!on;
  Store.save();
  this.render();
},
```

- [ ] **Step 4: Add the chip row to `index.html`**

Inside `#view-calendar`, in the toolbar/legend area (near `.cal-legend`), add:

```html
<div class="cal-filters" id="cal-filters" role="group" aria-label="Calendar filters">
  <button type="button" class="cal-filter-chip" data-filter="work"     aria-pressed="true">Work</button>
  <button type="button" class="cal-filter-chip" data-filter="personal" aria-pressed="true">Personal</button>
  <button type="button" class="cal-filter-chip" data-filter="family"   aria-pressed="true">Family</button>
</div>
```

- [ ] **Step 5: Render chip state + wire clicks (in `CalendarView`)**

Add a `renderFilters()` and call it from `render()` (near the top, after the label is set):

```js
renderFilters() {
  $$('#cal-filters .cal-filter-chip').forEach(chip => {
    const on = this.filterOn(chip.dataset.filter);
    chip.classList.toggle('is-on', on);
    chip.setAttribute('aria-pressed', String(on));
  });
},
```

Wire clicks once in `init()` (after the other `on(...)` bindings):

```js
$$('#cal-filters .cal-filter-chip').forEach(chip =>
  on(chip, 'click', () => this.setFilter(chip.dataset.filter, !this.filterOn(chip.dataset.filter))));
```

- [ ] **Step 6: Apply the filter in Month rendering**

Where `render()` builds `eventsByDate` (app.js:7565-7570), skip events whose group is filtered off:

```js
visibleEvents.forEach(ev => {
  if (!ev.date) return;
  if (!this.filterOn(this.groupOf('event', ev.category))) return;   // v4.72 filter
  if (!eventsByDate.has(ev.date)) eventsByDate.set(ev.date, []);
  eventsByDate.get(ev.date).push(ev);
});
```

For birthdays/anniversaries/holidays/reminders, guard their chip insertion with `if (!this.filterOn('family')) …` (skip). In `renderGoogleEvents` (app.js:7749 loop), skip chips whose group is off:

```js
events.forEach(ev => {
  if (!this.filterOn(this.groupOf('google', ev.category))) return;  // v4.72 filter
  ... existing chip build ...
});
```

- [ ] **Step 7: Add chip styles (`styles.css`)**

```css
.cal-filters { display: flex; gap: var(--space-2); margin: var(--space-2) 0; }
.cal-filter-chip {
  font-family: var(--font-sans); font-size: 13px; font-weight: 600;
  padding: 5px 14px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--ink-200); background: var(--paper-soft); color: var(--ink-500);
  transition: transform .16s var(--ease-spring), background-color .2s var(--ease-out);
}
.cal-filter-chip:hover { transform: translateY(-1px); }
.cal-filter-chip.is-on[data-filter="work"]     { background: var(--brand-500);  color: #fff; border-color: var(--brand-500); }
.cal-filter-chip.is-on[data-filter="personal"] { background: var(--accent-500); color: #fff; border-color: var(--accent-500); }
.cal-filter-chip.is-on[data-filter="family"]   { background: var(--ink-700);    color: #fff; border-color: var(--ink-700); }
```

- [ ] **Step 8: Run harness + screenshot Month with filters**

Run: `node tools/verify-calendar.mjs` → `TASK4 {...}` passes.
Screenshot: in the harness, seed an event with `category:'personal'`, `Views.show('calendar')`, toggle Family off (`CalendarView.setFilter('family', false)`), screenshot `temporary screenshots/cal-month-filtered.png`; confirm chips render and family items hide independently while personal remains.

- [ ] **Step 9: Commit**

```bash
git add app.js index.html styles.css tools/verify-calendar.mjs
git commit -m "feat(calendar): independent Work/Personal/Family filter chips (Month view)"
```

---

## Task 5: Weekly time-grid view + Month/Week toggle

**Files:**
- Modify: `index.html` — add a Month/Week toggle to the toolbar and a `#cal-week` container beside `#cal-grid`.
- Modify: `app.js` — `CalendarView`: `mode`, `weekStart`, `renderWeek()`, helpers `timeToMin`, `layoutDayColumns`; toggle wiring; `render()` dispatch by mode; week-aware prev/next/today.
- Modify: `styles.css` — `.cal-week-*` block.
- Test: `tools/verify-calendar.mjs` (Task-5 block).

**Interfaces:**
- Produces: `CalendarView.mode` (`'week'|'month'`, from `Store.state.calendarView`); `CalendarView.setMode(m)`; `CalendarView.renderWeek()`; `CalendarView.layoutDayColumns(items)` mutating each item with `_col` (0-based) and `_ncols` (columns in its overlap cluster); `CalendarView.timeToMin('HH:MM')` → minutes.
- Consumes: filter helpers (Task 4), normalized Google events with `startTime`/`endTime` (Task 2), internal events with optional `startTime`/`endTime` (Task 6 adds appointments; date-only events render all-day).

Grid constants (define near `CalendarView`): `const WEEK_START_HOUR = 0, WEEK_END_HOUR = 24, HOUR_PX = 48;` (full day, auto-scrolled to 07:00). Default block for events missing an end time: 30 minutes.

- [ ] **Step 1: Add Task-5 harness block (overlap layout is the risky part)**

Append before `await b.close();`:

```js
const lay = await p.evaluate(() => {
  const items = [
    { startMin: 540, endMin: 600 },  // 9:00–10:00
    { startMin: 570, endMin: 630 },  // 9:30–10:30 (overlaps #1)
    { startMin: 660, endMin: 690 },  // 11:00–11:30 (separate)
  ];
  CalendarView.layoutDayColumns(items);
  return items.map(i => ({ c: i._col, n: i._ncols }));
});
console.log('TASK5', JSON.stringify(lay));
console.assert(lay[0].n === 2 && lay[1].n === 2, 'overlapping pair splits into 2 columns');
console.assert(lay[0].c !== lay[1].c, 'overlapping events get different columns');
console.assert(lay[2].n === 1, 'non-overlapping event is full width');

const time = await p.evaluate(() => CalendarView.timeToMin('09:30'));
console.assert(time === 570, 'timeToMin');
```

- [ ] **Step 2: Run to confirm it fails**

Run: `node tools/verify-calendar.mjs`
Expected: FAIL — `CalendarView.layoutDayColumns is not a function`.

- [ ] **Step 3: Implement time + overlap helpers**

In `CalendarView`:

```js
timeToMin(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const [h, m] = hhmm.split(':').map(Number);
  return (h * 60) + (m || 0);
},
// Assigns _col (column index) and _ncols (columns in the overlap cluster) to
// each timed item so the week grid can place side-by-side overlaps. (v4.72)
layoutDayColumns(items) {
  items.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  // Split into clusters where events transitively overlap.
  const clusters = [];
  let cluster = [], clusterEnd = -1;
  for (const it of items) {
    if (cluster.length && it.startMin >= clusterEnd) { clusters.push(cluster); cluster = []; clusterEnd = -1; }
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.endMin);
  }
  if (cluster.length) clusters.push(cluster);
  // Greedy column packing within each cluster.
  for (const cl of clusters) {
    const colEnd = []; // end minute of the last event placed in each column
    for (const it of cl) {
      let col = colEnd.findIndex(end => end <= it.startMin);
      if (col === -1) { col = colEnd.length; colEnd.push(it.endMin); }
      else { colEnd[col] = it.endMin; }
      it._col = col;
    }
    for (const it of cl) it._ncols = colEnd.length;
  }
  return items;
},
```

- [ ] **Step 4: Run to confirm helpers pass**

Run: `node tools/verify-calendar.mjs`
Expected: `TASK5 [{"c":0,"n":2},{"c":1,"n":2},{"c":0,"n":1}]`, assertions pass.

- [ ] **Step 5: Add toggle + week container to `index.html`**

In the calendar toolbar (near the Today/prev/next controls), add:

```html
<div class="cal-viewtoggle" role="group" aria-label="Calendar view">
  <button type="button" class="cal-viewbtn" data-mode="month">Month</button>
  <button type="button" class="cal-viewbtn" data-mode="week">Week</button>
</div>
```

After the existing `#cal-grid` element, add a sibling:

```html
<div id="cal-week" class="cal-week" hidden></div>
```

- [ ] **Step 6: Add mode state, dispatch, and week-aware navigation (`app.js`)**

In `CalendarView.init()`, after setting `year`/`month`, initialize mode and the week anchor, and wire the toggle:

```js
this.mode = (Store.state.calendarView === 'month') ? 'month' : 'week';
this.weekStart = this.startOfWeek(new Date());   // Sunday of current week
$$('.cal-viewbtn').forEach(btn => on(btn, 'click', () => this.setMode(btn.dataset.mode)));
```

Add helpers + dispatch to `CalendarView`:

```js
startOfWeek(d) { const x = new Date(d); x.setHours(0,0,0,0); x.setDate(x.getDate() - x.getDay()); return x; },
setMode(mode) {
  this.mode = (mode === 'month') ? 'month' : 'week';
  Store.state.calendarView = this.mode;
  Store.save();
  this.render();
},
```

Change `render()` so it dispatches by mode. Wrap the existing month body in `renderMonth()` (rename the current `render()` body to `renderMonth()`), and make `render()`:

```js
render() {
  if (this.year == null || this.month == null) { const n = new Date(); this.year = n.getFullYear(); this.month = n.getMonth(); }
  $$('.cal-viewbtn').forEach(b => b.classList.toggle('is-active', b.dataset.mode === this.mode));
  this.renderFilters();
  const monthEls = ['#cal-grid', '#cal-weekdays'];
  const weekOn = this.mode === 'week';
  monthEls.forEach(sel => { const el = $(sel); if (el) el.hidden = weekOn; });
  $('#cal-week').hidden = !weekOn;
  if (weekOn) this.renderWeek(); else this.renderMonth();
  if (Auth.canUseGoogleCalendar()) this.renderGoogleEventsUnified();
},
```

Update prev/next/today so they move by week in week mode. In `shift(delta)`:

```js
shift(delta) {
  if (this.mode === 'week') {
    this.weekStart = new Date(this.weekStart);
    this.weekStart.setDate(this.weekStart.getDate() + (7 * delta));
    this.render();
    return;
  }
  this.month += delta;
  if (this.month < 0)  { this.month = 11; this.year -= 1; }
  if (this.month > 11) { this.month = 0;  this.year += 1; }
  this.render();
},
```

And Today (in `init`) sets `this.weekStart = this.startOfWeek(new Date())` as well as year/month before `render()`.

- [ ] **Step 7: Implement `renderWeek()`**

Add to `CalendarView`. It builds a header row (7 days), an all-day row, and a scrollable time grid; places timed items with the overlap columns; draws a now-line. Google events are added by `renderGoogleEventsUnified()` (Step 8) so week+month share one path.

```js
renderWeek() {
  const host = $('#cal-week');
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(this.weekStart); d.setDate(d.getDate() + i); return d; });
  const first = days[0], last = days[6];
  $('#cal-label').textContent =
    `${first.toLocaleDateString(undefined,{month:'short',day:'numeric'})} – ${last.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}`;

  const todayIso = toIsoDate(new Date());
  const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const hours = [];
  for (let h = WEEK_START_HOUR; h < WEEK_END_HOUR; h++) hours.push(h);

  // Header + all-day row
  const headCells = days.map((d,i) => {
    const iso = toIsoDate(d);
    return `<div class="cal-wk-daycol ${iso===todayIso?'is-today':''}" data-date="${iso}">
      <div class="cal-wk-dayname">${dayNames[d.getDay()]}</div>
      <div class="cal-wk-daynum">${d.getDate()}</div></div>`;
  }).join('');

  host.innerHTML = `
    <div class="cal-wk-head">
      <div class="cal-wk-gutter"></div>${headCells}
    </div>
    <div class="cal-wk-allday">
      <div class="cal-wk-gutter cal-wk-alllabel">all-day</div>
      ${days.map(d => `<div class="cal-wk-allcell" data-date="${toIsoDate(d)}"></div>`).join('')}
    </div>
    <div class="cal-wk-scroll">
      <div class="cal-wk-grid" style="--hour-px:${HOUR_PX}px;">
        <div class="cal-wk-axis">${hours.map(h => `<div class="cal-wk-hour"><span>${this.hourLabel(h)}</span></div>`).join('')}</div>
        ${days.map(d => `<div class="cal-wk-col" data-date="${toIsoDate(d)}" style="height:${(WEEK_END_HOUR-WEEK_START_HOUR)*HOUR_PX}px;"></div>`).join('')}
      </div>
    </div>`;

  // Internal events for the week (respecting filters). Date-only → all-day row; timed → grid.
  const isFamilyReadOnly = !Auth.isAdmin() && Auth.isFamily();
  const source = isFamilyReadOnly ? userEventsList() : (Store.state.events || []);
  const weekIsos = new Set(days.map(toIsoDate));
  const timedByDay = new Map(days.map(d => [toIsoDate(d), []]));
  source.forEach(ev => {
    if (!ev.date || !weekIsos.has(ev.date)) return;
    if (!this.filterOn(this.groupOf('event', ev.category))) return;
    const startMin = this.timeToMin(ev.startTime);
    if (startMin == null) { this.addAllDayChip(ev.date, ev.name || '(event)', this.groupOf('event', ev.category)); return; }
    let endMin = this.timeToMin(ev.endTime);
    if (endMin == null || endMin <= startMin) endMin = startMin + 30;
    timedByDay.get(ev.date).push({ startMin, endMin, label: ev.name || '(event)', group: this.groupOf('event', ev.category), kind: 'event', id: ev.id });
  });

  // Birthdays / anniversaries / holidays → all-day row under Family filter.
  if (this.filterOn('family')) this.addWeekFamilyAllDay(days);

  // Place timed internal items now; Google timed items get placed in renderGoogleEventsUnified.
  timedByDay.forEach((items, iso) => this.placeTimed(iso, items));

  this.drawNowLine(days);
  // Auto-scroll to 7am on first paint of the week.
  const scroller = host.querySelector('.cal-wk-scroll');
  if (scroller) scroller.scrollTop = 7 * HOUR_PX;
},
hourLabel(h) { const am = h < 12; const hr = (h % 12) || 12; return `${hr} ${am ? 'AM' : 'PM'}`; },
```

Add the placement + all-day helpers:

```js
placeTimed(iso, items) {
  const col = $(`#cal-week .cal-wk-col[data-date="${iso}"]`);
  if (!col || !items.length) return;
  this.layoutDayColumns(items);
  items.forEach(it => {
    const top = ((it.startMin - WEEK_START_HOUR * 60) / 60) * HOUR_PX;
    const height = Math.max(16, ((it.endMin - it.startMin) / 60) * HOUR_PX - 2);
    const widthPct = 100 / it._ncols;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `cal-wk-event cal-wk-${it.group}`;
    el.style.cssText = `top:${top}px;height:${height}px;left:${it._col * widthPct}%;width:calc(${widthPct}% - 3px);`;
    el.innerHTML = `<span class="cal-wk-ev-time">${this.minToLabel(it.startMin)}</span><span class="cal-wk-ev-title">${escape(it.label)}</span>`;
    if (it.kind === 'event' && it.id) on(el, 'click', () => EventsView.openModal(it.id));
    if (it.kind === 'google' && it.htmlLink) on(el, 'click', () => window.open(it.htmlLink, '_blank', 'noopener'));
    col.appendChild(el);
  });
},
minToLabel(min) { const h = Math.floor(min/60), m = min%60; const am = h<12; const hr=(h%12)||12; return `${hr}${m?':'+String(m).padStart(2,'0'):''} ${am?'am':'pm'}`; },
addAllDayChip(iso, label, group) {
  const cell = $(`#cal-week .cal-wk-allcell[data-date="${iso}"]`);
  if (!cell) return;
  const chip = document.createElement('div');
  chip.className = `cal-wk-allchip cal-wk-${group}`;
  chip.textContent = label;
  cell.appendChild(chip);
},
addWeekFamilyAllDay(days) {
  // Birthdays + anniversaries + US holidays for each day, mirroring renderMonth's sources.
  days.forEach(d => {
    const iso = toIsoDate(d), md = iso.slice(5, 10);
    Store.membersList().forEach(m => { if (m.birthday && m.birthday.slice(5,10) === md) this.addAllDayChip(iso, `🎂 ${m.displayName || m.firstName || 'Birthday'}`, 'family'); });
  });
  // (Anniversaries + holidays: reuse the same lookups renderMonth builds; add chips via addAllDayChip with 'family'.)
},
drawNowLine(days) {
  const now = new Date(); const iso = toIsoDate(now);
  const col = $(`#cal-week .cal-wk-col[data-date="${iso}"]`);
  if (!col) return;
  const min = now.getHours()*60 + now.getMinutes();
  const line = document.createElement('div');
  line.className = 'cal-wk-now';
  line.style.top = `${((min - WEEK_START_HOUR*60)/60)*HOUR_PX}px`;
  col.appendChild(line);
},
```

- [ ] **Step 8: Unify Google rendering across month + week**

Rename/replace the current `renderGoogleEvents()` body with `renderGoogleEventsUnified()` that dispatches by mode. Keep the existing month chip code as the `else` branch (guarded by the filter, per Task 4 Step 6). Add a week branch:

```js
async renderGoogleEventsUnified() {
  if (!Auth.canUseGoogleCalendar()) return;
  const cfg = GoogleCalendar.config();
  if (!cfg.clientId || !cfg.showEvents) return;
  if (this.mode === 'week') {
    const days = Array.from({length:7}, (_,i)=>{ const d=new Date(this.weekStart); d.setDate(d.getDate()+i); return d; });
    const weekIsos = new Set(days.map(toIsoDate));
    // fetch covers the month(s) spanning this week
    const months = new Set(days.map(d => `${d.getFullYear()}-${d.getMonth()}`));
    let all = [];
    for (const key of months) { const [y,m] = key.split('-').map(Number);
      try { all = all.concat(await GoogleCalendar.fetchEventsForMonth(y, m)); } catch {} }
    const byDay = new Map(days.map(d => [toIsoDate(d), []]));
    all.forEach(ev => {
      if (!weekIsos.has(ev.date)) return;
      if (!this.filterOn(this.groupOf('google', ev.category))) return;
      if (ev.allDay || ev.startTime == null) { this.addAllDayChip(ev.date, ev.summary, this.groupOf('google', ev.category)); return; }
      const startMin = this.timeToMin(ev.startTime);
      let endMin = this.timeToMin(ev.endTime); if (endMin == null || endMin <= startMin) endMin = startMin + 30;
      byDay.get(ev.date).push({ startMin, endMin, label: ev.summary, group: this.groupOf('google', ev.category), kind: 'google', htmlLink: ev.htmlLink });
    });
    byDay.forEach((items, iso) => this.placeTimed(iso, items));
    return;
  }
  // MONTH branch: existing chip-append code (with the Task-4 filter guard).
  ... existing renderGoogleEvents month body ...
},
```

Update the two existing callers (`init` refresh handler and `render`) to call `renderGoogleEventsUnified()`.

- [ ] **Step 9: Week styles (`styles.css`)**

```css
.cal-week { border: 1px solid var(--ink-200); border-radius: var(--radius); overflow: hidden; background: #fff; }
.cal-wk-head, .cal-wk-allday { display: grid; grid-template-columns: 56px repeat(7, 1fr); }
.cal-wk-head { border-bottom: 1px solid var(--ink-200); }
.cal-wk-daycol { text-align: center; padding: 6px 0; border-left: 1px solid var(--ink-100); }
.cal-wk-daycol.is-today .cal-wk-daynum { background: var(--brand-500); color:#fff; border-radius:999px; padding:1px 8px; display:inline-block; }
.cal-wk-dayname { font: 600 11px var(--font-sans); letter-spacing:.08em; text-transform:uppercase; color: var(--ink-500); }
.cal-wk-daynum { font: 600 18px var(--font-display); color: var(--ink-900); }
.cal-wk-allday { border-bottom: 1px solid var(--ink-200); min-height: 26px; }
.cal-wk-alllabel { font: 600 10px var(--font-sans); color: var(--ink-400); align-self:center; text-align:right; padding-right:6px; text-transform:uppercase; }
.cal-wk-allcell { border-left: 1px solid var(--ink-100); padding: 2px; display:flex; flex-direction:column; gap:2px; }
.cal-wk-allchip { font: 600 11px var(--font-sans); color:#fff; border-radius: var(--radius-xs); padding: 1px 6px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.cal-wk-scroll { max-height: calc(100vh - 320px); overflow-y: auto; }
.cal-wk-grid { display: grid; grid-template-columns: 56px repeat(7, 1fr); position: relative; }
.cal-wk-axis { border-right: 1px solid var(--ink-100); }
.cal-wk-hour { height: var(--hour-px); position: relative; }
.cal-wk-hour span { position:absolute; top:-7px; right:6px; font: 500 10px var(--font-sans); color: var(--ink-400); }
.cal-wk-col { position: relative; border-left: 1px solid var(--ink-100);
  background-image: repeating-linear-gradient(to bottom, transparent, transparent calc(var(--hour-px) - 1px), var(--ink-100) var(--hour-px)); }
.cal-wk-event { position:absolute; overflow:hidden; text-align:left; cursor:pointer;
  border:none; border-radius: var(--radius-xs); padding: 2px 5px; color:#fff;
  box-shadow: var(--shadow-soft); display:flex; flex-direction:column; gap:1px; }
.cal-wk-ev-time { font: 600 9px var(--font-sans); opacity:.9; }
.cal-wk-ev-title { font: 600 11px var(--font-sans); line-height:1.1; overflow:hidden; }
.cal-wk-work     { background: var(--brand-500); }
.cal-wk-personal { background: var(--accent-500); }
.cal-wk-family   { background: var(--ink-700); }
.cal-wk-now { position:absolute; left:0; right:0; height:2px; background: var(--danger); z-index:5; }
.cal-wk-now::before { content:''; position:absolute; left:-4px; top:-3px; width:8px; height:8px; border-radius:50%; background: var(--danger); }
.cal-viewtoggle { display:inline-flex; border:1px solid var(--ink-200); border-radius:999px; overflow:hidden; }
.cal-viewbtn { border:none; background: var(--paper-soft); color: var(--ink-600); font: 600 13px var(--font-sans); padding: 6px 14px; cursor:pointer; }
.cal-viewbtn.is-active { background: var(--brand-900); color: var(--paper-soft); }
```

- [ ] **Step 10: Run harness + screenshot Week**

Run: `node tools/verify-calendar.mjs` (Task-5 assertions pass).
Screenshot: in the harness, seed two overlapping `personal` timed events (add `startTime`/`endTime` to two `Store.state.events`), `Views.show('calendar')` (defaults to week), screenshot `temporary screenshots/cal-week.png`. Confirm: Sun-first header, all-day row, hour axis, the two events side-by-side, and the now-line on today's column. Confirm Month toggle still renders the month grid.

- [ ] **Step 11: Commit**

```bash
git add app.js index.html styles.css tools/verify-calendar.mjs
git commit -m "feat(calendar): weekly time-grid view with overlap layout + Month/Week toggle"
```

---

## Task 6: In-app appointment modal + click-to-create

**Files:**
- Modify: `index.html` — add `#appt-modal` (lightweight) + a `#cal-add-appt` toolbar button.
- Modify: `app.js` — new `AppointmentModal` object near `CalendarView`; wire the button and empty-slot clicks in the week grid.
- Modify: `styles.css` — `.appt-*` minor styles (reuse existing `.modal`/`.field` classes).
- Test: `tools/verify-calendar.mjs` (Task-6 block).

**Interfaces:**
- Produces: `AppointmentModal.open(prefill)` where `prefill = { date?, startTime? }`; on save creates `{ id: uid('evt'), name, date, startTime, endTime, location, description, category:'personal', attendees:[] }` in `Store.state.events`, `Store.save()`, then `CalendarView.render()`.
- Consumes: existing `.modal` show/hide pattern (`aria-hidden`), `Auth.canEditCalendarEvents()`.

- [ ] **Step 1: Add Task-6 harness block**

Append before `await b.close();`:

```js
const appt = await p.evaluate(() => {
  const before = (Store.state.events || []).length;
  AppointmentModal.saveFrom({ name: 'Dentist', date: '2026-07-07', startTime: '15:00', endTime: '', location: 'Downtown', description: '' });
  const ev = Store.state.events[0];
  return { added: Store.state.events.length - before, cat: ev.category, start: ev.startTime, name: ev.name };
});
console.log('TASK6', JSON.stringify(appt));
console.assert(appt.added === 1 && appt.cat === 'personal' && appt.start === '15:00' && appt.name === 'Dentist', 'appointment saved as personal timed event');
```

(`saveFrom(data)` is the pure persistence path the form calls; exposing it makes the write testable without the DOM.)

- [ ] **Step 2: Run to confirm it fails**

Run: `node tools/verify-calendar.mjs`
Expected: FAIL — `AppointmentModal is not defined`.

- [ ] **Step 3: Add the modal markup (`index.html`)**

Near the other modals:

```html
<div id="appt-modal" class="modal" aria-hidden="true">
  <div class="modal-backdrop" data-close></div>
  <div class="modal-panel modal-sm" role="dialog" aria-modal="true" aria-labelledby="appt-title">
    <header class="modal-head"><h3 id="appt-title">Add appointment</h3>
      <button class="icon-btn" data-close aria-label="Close">
        <svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
    </header>
    <form id="appt-form" class="modal-body">
      <label class="field"><span>Title</span><input name="name" required autocomplete="off" placeholder="Dentist, haircut, …" /></label>
      <div class="grid-2">
        <label class="field"><span>Date</span><input name="date" type="date" required /></label>
        <label class="field"><span>Start</span><input name="startTime" type="time" required /></label>
      </div>
      <div class="grid-2">
        <label class="field"><span>End (optional)</span><input name="endTime" type="time" /></label>
        <label class="field"><span>Location</span><input name="location" autocomplete="off" /></label>
      </div>
      <label class="field"><span>Notes</span><textarea name="description" rows="2"></textarea></label>
      <p class="form-error" id="appt-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn btn-primary" type="submit">Save appointment</button>
        <button class="btn btn-ghost" type="button" data-close>Cancel</button>
      </div>
    </form>
  </div>
</div>
```

Add the toolbar button in `#view-calendar` (admin-only via the existing `data-admin-only` attribute pattern):

```html
<button class="btn btn-secondary" id="cal-add-appt" data-admin-only>+ Appointment</button>
```

- [ ] **Step 4: Add `AppointmentModal` (`app.js`)**

```js
const AppointmentModal = {
  init() {
    on($('#cal-add-appt'), 'click', () => this.open());
    on($('#appt-modal'), 'click', (e) => { if (e.target.closest('[data-close]')) this.close(); });
    on($('#appt-form'), 'submit', (e) => { e.preventDefault(); this.submit(); });
  },
  open(prefill = {}) {
    if (!Auth.canEditCalendarEvents()) return;
    const f = $('#appt-form'); f.reset(); $('#appt-error').textContent = '';
    if (prefill.date) f.date.value = prefill.date;
    if (prefill.startTime) f.startTime.value = prefill.startTime;
    $('#appt-modal').setAttribute('aria-hidden', 'false');
    f.name.focus();
  },
  close() { $('#appt-modal').setAttribute('aria-hidden', 'true'); },
  submit() {
    const f = $('#appt-form'); const fd = new FormData(f);
    const name = (fd.get('name') || '').toString().trim();
    const date = (fd.get('date') || '').toString();
    const startTime = (fd.get('startTime') || '').toString();
    if (!name || !date || !startTime) { $('#appt-error').textContent = 'Title, date, and start time are required.'; return; }
    this.saveFrom({ name, date, startTime,
      endTime: (fd.get('endTime') || '').toString(),
      location: (fd.get('location') || '').toString().trim(),
      description: (fd.get('description') || '').toString().trim() });
    this.close();
    toast('Appointment added.');
  },
  // Pure persistence path (also called by the harness). (v4.72)
  saveFrom(data) {
    Store.state.events ||= [];
    Store.state.events.unshift({
      id: uid('evt'), name: data.name, date: data.date,
      startTime: data.startTime, endTime: data.endTime || '',
      location: data.location || '', description: data.description || '',
      category: 'personal', icon: '📌', attendees: [],
    });
    Store.save();
    if (typeof CalendarView !== 'undefined') CalendarView.render();
  },
};
```

Register `AppointmentModal.init()` in the app bootstrap where the other `*.init()` calls run (search for `CalendarView.init()` / `EventsView.init()` in the startup sequence and add `AppointmentModal.init();` alongside).

- [ ] **Step 5: Wire empty-slot click-to-create in the week grid**

In `renderWeek()` (Task 5), after building `host.innerHTML`, add a click handler on each day column that maps the click Y to a time and opens the modal:

```js
$$('#cal-week .cal-wk-col').forEach(col => on(col, 'click', (e) => {
  if (e.target.closest('.cal-wk-event')) return;      // ignore clicks on events
  if (!Auth.canEditCalendarEvents()) return;
  const rect = col.getBoundingClientRect();
  const min = clamp(Math.round(((e.clientY - rect.top) / HOUR_PX) * 60 / 15) * 15, 0, 23*60+45) + WEEK_START_HOUR*60;
  const hh = String(Math.floor(min/60)).padStart(2,'0'), mm = String(min%60).padStart(2,'0');
  AppointmentModal.open({ date: col.dataset.date, startTime: `${hh}:${mm}` });
}));
```

- [ ] **Step 6: Run harness + screenshot**

Run: `node tools/verify-calendar.mjs` → `TASK6 {"added":1,"cat":"personal","start":"15:00","name":"Dentist"}` passes.
Screenshot: in the harness after adding the appointment, `Views.show('calendar')` and screenshot `temporary screenshots/cal-appt.png`; confirm the appointment appears in the week grid at 3pm in the Personal color, and toggling Personal off hides it.

- [ ] **Step 7: Commit**

```bash
git add app.js index.html styles.css tools/verify-calendar.mjs
git commit -m "feat(calendar): in-app personal appointment modal + click-to-create in week grid"
```

---

## Task 7: Polish, changelog, version bump, full verification

**Files:**
- Modify: `styles.css` (final polish only if screenshots reveal issues).
- Modify: `changelog.json` (new v4.72 entry, prepended).
- Modify: `app.js` (`const APP_VERSION = '4.72';`).
- Test: `tools/verify-calendar.mjs` (full run) + `tools/verify-interactions.mjs` (regression) + screenshots.

**Interfaces:** none new.

- [ ] **Step 1: Full harness + regression run**

Run:
```
node tools/verify-calendar.mjs
node tools/verify-interactions.mjs
```
Expected: all `TASK1..TASK6` assertions pass; interactions harness still passes; both print `no console/page errors`.

- [ ] **Step 2: Screenshot sweep**

Capture and eyeball: `cal-week.png` (default), Month toggle, `cal-appt.png`, filter combinations (Work only; Personal only; all off = empty grid), `cal-gcal-modal.png` (category selectors). Fix any layout issues in `styles.css` only.

- [ ] **Step 3: Bump APP_VERSION**

In `app.js`: `const APP_VERSION = '4.72';`

- [ ] **Step 4: Add the changelog entry**

Prepend to `changelog.json` (newest first):

```json
{
  "version": "4.72",
  "date": "2026-07-06",
  "title": "Shared Calendar — weekly view, Work/Personal/Family filter, quick appointments",
  "changes": [
    "The Calendar now opens on a weekly time-grid (like Google's week view) so a busy day is easy to read at a glance; switch back to Month anytime with the Month/Week toggle.",
    "New Work · Personal · Family filter chips let you show or hide each group independently — tag each connected Google calendar as Work or Personal in the Connect Google window.",
    "You can now add a quick personal appointment (title, date, time, location, notes) right on the Calendar — handy for scheduling things for each other. It shows up under the Personal filter for both of you."
  ]
}
```

- [ ] **Step 5: Verify changelog loads**

Run the History-render check: load the app as admin, `Views.show('history')`, confirm `CHANGELOG[0].version === '4.72'` and entries render with no errors.

- [ ] **Step 6: Commit**

```bash
git add app.js styles.css changelog.json tools/verify-calendar.mjs
git commit -m "chore(calendar): v4.72 changelog + version bump; final polish"
```

- [ ] **Step 7: Ship**

Push the branch, open a PR to `main`, and (after review) merge to deploy — matching the project's PR→main flow. Confirm no Ted's Life content is present (`grep -c tedslife` = 0 in changed files).

---

## Self-Review (completed by author)

**Spec coverage:**
- Weekly view + Month/Week toggle → Task 5. ✓
- Work/Personal/Family independent multi-select filter → Task 4 (+ tagging in Task 3). ✓
- In-app appointments (admin, no Google write-back) → Task 6. ✓
- Data model (Google times + category, event category/startTime/endTime, view/filter state) → Tasks 1, 2, 6. ✓
- Google calendar Work/Personal/Other tagging → Task 3. ✓
- Admin-only, no new table/scope → enforced via existing `Auth` gates + blob storage (Global Constraints). ✓
- Edge cases (missing end → 30-min; end≤start → +30; all-day fallback; expired token no-crash) → Tasks 5–6 + inherited from existing Google code. ✓
- Changelog + version → Task 7. ✓

**Placeholder scan:** `addWeekFamilyAllDay` anniversaries/holidays are described with the concrete mechanism (reuse `renderMonth`'s existing lookups + `addAllDayChip(iso, label, 'family')`); birthdays fully coded. No TBD/TODO left.

**Type consistency:** `groupOf(kind, category)`, `filterOn(group)`, `timeToMin('HH:MM')→min`, `layoutDayColumns(items)→_col/_ncols`, `normalizeEvent(ev,cal)→{…startTime,endTime,category}`, `AppointmentModal.saveFrom(data)` names/shapes are used identically across Tasks 2–6.
