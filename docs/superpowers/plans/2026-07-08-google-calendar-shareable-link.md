# Google Calendar via Shareable Link — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Family Archive Calendar's OAuth-based Google Calendar connection with a shareable-link + shipped-API-key flow that reads public calendars, keeping event chips, per-calendar toggles, and admin-only gating identical.

**Architecture:** Drop Google Identity Services entirely. A tolerant `parseCalendarLink()` extracts a calendar ID from a pasted shareable link (`?cid=`), iCal URL, or raw id. `GoogleCalendar` reads calendar metadata + events from Google Calendar API v3 using `window.GOOGLE_API_KEY` (shipped, referrer-restricted, in `config.js`) via `key=` query param instead of a Bearer token. The connect modal becomes "paste a shareable link"; non-public calendars are rejected with a clear message.

**Tech Stack:** Vanilla JS (no build step, no framework), hand-written CSS, `fetch`, `atob`/`URLSearchParams`. Verification via headless Chrome (project convention); the one pure function gets a Node-runnable test.

## Global Constraints

- **Vanilla JS, no build step, no framework, no new dependencies.** Plain `<script>` globals; `config.js` loads before `app.js`. (Note: the repo's `CLAUDE.md`/`AGENTS.md` describing Tailwind/Windows/Puppeteer are stale boilerplate — the real project is hand-written CSS, macOS, headless Chrome.)
- **Local-server + headless-Chrome verification.** Serve with `node serve.mjs` at `http://localhost:3000`; screenshot with headless Chrome. Never screenshot `file://`.
- **CSP.** The app runs under a strict CSP in `index.html`. Only `https://www.googleapis.com` is needed at runtime (already allowed). Do not add `calendar.google.com`.
- **Admin-only.** Google Calendar features stay gated behind `Auth.canUseGoogleCalendar()`.
- **Read-only.** GET only; nothing written back to Google.
- **Ship via PR to `main`** on `tedyoogrammarly/familytree`, isolated on a branch off `main` (a worktree, so the in-progress `v4.66-teds-life` WIP is untouched). Add a `CHANGELOG` entry in `app.js` (version **4.67**). Do NOT commit the spec/plan docs (user asked to keep planning docs uncommitted for now).
- **Copy the API key verbatim into `config.js` only if the user provides one.** The repo ships the placeholder `window.GOOGLE_API_KEY = ''`. Never invent a key.

**Baseline line numbers are against `main`** (`git show main:app.js`): `GoogleCalendar` module ≈ 7150–7361; `refreshGoogleIndicator` ≈ 7581; `renderGoogleEvents` ≈ 7588; `openGoogleModal`/`closeGoogleModal` ≈ 7629–7635; `renderGoogleModal` ≈ 7636–7760; `CHANGELOG` array ≈ 10327. Line numbers shift as edits land — match on code, not line number.

---

### Task 1: `parseCalendarLink()` pure function (TDD via Node)

**Files:**
- Test (throwaway): `tools/test-parse-calendar-link.mjs`
- Implement in: `app.js` (new top-level `function parseCalendarLink(...)` placed just above the `// -------------------- GOOGLE CALENDAR --------------------` banner)

**Interfaces:**
- Produces: `parseCalendarLink(input: string): string | null` — returns a Google calendar ID, or `null` if unparseable. Consumed by `GoogleCalendar.addCalendar`.

- [ ] **Step 1: Write the failing test** — `tools/test-parse-calendar-link.mjs`. This file contains its own copy of the function so it can run standalone under Node (the real copy goes into `app.js`; keep the two identical). `atob`, `decodeURIComponent`, `URL` are Node globals.

```js
import assert from 'node:assert';

// ---- function under test (keep identical to app.js copy) ----
function parseCalendarLink(input) {
  if (!input) return null;
  const s = String(input).trim();

  // 1) iCal URL: /calendar/ical/<calId>/public/basic.ics (calId is URL-encoded)
  const ical = s.match(/\/calendar\/ical\/([^/]+)\//);
  if (ical) { try { return decodeURIComponent(ical[1]); } catch { return ical[1]; } }

  // 2) cid= param (full URL or bare "cid=..."), base64 → calendar id
  const m = s.match(/[?&]cid=([^&\s]+)/);
  const cidToken = m ? m[1]
    : (/^[A-Za-z0-9\-_]+={0,2}$/.test(s) && !s.includes('@') && s.length >= 16 ? s : null);
  if (cidToken) {
    try {
      let b = decodeURIComponent(cidToken).replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      const decoded = atob(b);
      if (decoded && /@/.test(decoded)) return decoded;
    } catch { /* fall through */ }
  }

  // 3) raw calendar id (email-like or *.calendar.google.com)
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return s;

  return null;
}
// ---- end function under test ----

// cid for "family@group.calendar.google.com"
const cid = Buffer.from('family@group.calendar.google.com').toString('base64'); // ZmFtaWx5QGdyb3VwLmNhbGVuZGFyLmdvb2dsZS5jb20=
assert.strictEqual(
  parseCalendarLink(`https://calendar.google.com/calendar/u/0?cid=${cid}`),
  'family@group.calendar.google.com', 'full cid URL');
assert.strictEqual(
  parseCalendarLink(cid.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')),
  'family@group.calendar.google.com', 'url-safe, unpadded bare cid');
assert.strictEqual(
  parseCalendarLink('https://calendar.google.com/calendar/ical/ted%40gmail.com/public/basic.ics'),
  'ted@gmail.com', 'iCal URL');
assert.strictEqual(parseCalendarLink('ted@gmail.com'), 'ted@gmail.com', 'raw id');
assert.strictEqual(parseCalendarLink('not a link'), null, 'junk → null');
assert.strictEqual(parseCalendarLink(''), null, 'empty → null');
console.log('all parseCalendarLink cases passed');
```

- [ ] **Step 2: Run it, expect PASS** (the test embeds the implementation, so it verifies the algorithm before porting):

Run: `node "tools/test-parse-calendar-link.mjs"`
Expected: `all parseCalendarLink cases passed`

- [ ] **Step 3: Port the verified function into `app.js`** — paste the exact `parseCalendarLink` body (between the `// ---- ` markers, without the markers) as a new top-level function immediately above the `// -------------------- GOOGLE CALENDAR --------------------` comment.

- [ ] **Step 4: Commit**

```bash
git add app.js
git commit -m "feat(calendar): add parseCalendarLink() for shareable-link parsing"
```

(The `tools/test-*.mjs` file is a throwaway harness; it may be committed or removed — do not wire it into any build.)

---

### Task 2: Rewrite `GoogleCalendar` module to key-based reads

**Files:**
- Modify: `app.js` — replace the entire `const GoogleCalendar = { … };` object (main ≈ 7156–7361).

**Interfaces:**
- Consumes: `parseCalendarLink` (Task 1), `Store.state`/`Store.save`, `window.GOOGLE_API_KEY`.
- Produces: `GoogleCalendar.config()`, `.apiKey()`, `.hasKey()`, `.isConfigured()`, `.migrate()`, `.addCalendar(link)`, `.removeCalendar(id)`, `.refreshMetadata()`, `.fetchEventsForMonth(y,m)`, `.fetchOneCalendar(id,min,max)`, `.setCalendarEnabled(id,on)`, `.setShowEvents(on)`, `.disconnect()`. `addCalendar` throws `Error` with `.message` in `{BAD_LINK, DUPLICATE, NO_KEY, NOT_PUBLIC, BAD_KEY, FETCH_FAILED}` (mapped to friendly text in the modal).

- [ ] **Step 1: Replace the module** with:

```js
// -------------------- GOOGLE CALENDAR --------------------
// Read-only display of PUBLIC Google Calendars, addressed by their shareable
// link. No OAuth: we decode the calendar id from the link and read metadata +
// events from Calendar API v3 using window.GOOGLE_API_KEY (shipped in
// config.js, HTTP-referrer-restricted). Only public calendars are readable.
const GoogleCalendar = {
  API_BASE: 'https://www.googleapis.com/calendar/v3',
  PALETTE: ['#4285f4', '#0b8043', '#8e24aa', '#e67c00', '#d81b60', '#3f51b5', '#00897b', '#c2185b'],
  eventCache: new Map(), // 'calId|YYYY-M' → [event]

  config() { return Store.state.googleCalendar || {}; },
  apiKey() { return (window.GOOGLE_API_KEY || '').trim(); },
  hasKey() { return !!this.apiKey(); },
  isConfigured() { return (this.config().calendars || []).length > 0; },

  // Normalize any legacy (OAuth-era) config: strip token fields and drop
  // calendars that lack a shareable `link` (their ids came from calendarList
  // and can't be re-fetched anonymously). Idempotent.
  migrate() {
    const cfg = Store.state.googleCalendar;
    if (!cfg) return;
    const legacy = ('clientId' in cfg) || ('accessToken' in cfg) ||
      (Array.isArray(cfg.calendars) && cfg.calendars.some(c => !c.link));
    if (!legacy) return;
    Store.state.googleCalendar = {
      calendars: (cfg.calendars || []).filter(c => c && c.link).map(c => ({
        id: c.id, summary: c.summary || c.id,
        backgroundColor: c.backgroundColor || '#4285f4',
        enabled: c.enabled !== false, link: c.link,
      })),
      showEvents: cfg.showEvents !== false,
      lastSync: cfg.lastSync || 0,
    };
    Store.save();
    this.eventCache.clear();
  },

  _pickColor() {
    const used = (this.config().calendars || []).length;
    return this.PALETTE[used % this.PALETTE.length];
  },

  async fetchCalendarMeta(calId) {
    if (!this.hasKey()) throw new Error('NO_KEY');
    const url = `${this.API_BASE}/calendars/${encodeURIComponent(calId)}?key=${encodeURIComponent(this.apiKey())}`;
    let r;
    try { r = await fetch(url); } catch { throw new Error('FETCH_FAILED'); }
    if (r.status === 403 || r.status === 404) throw new Error('NOT_PUBLIC');
    if (r.status === 400) throw new Error('BAD_KEY');
    if (!r.ok) throw new Error('FETCH_FAILED');
    return r.json(); // { id, summary, ... }
  },

  async addCalendar(link) {
    const calId = parseCalendarLink(link);
    if (!calId) throw new Error('BAD_LINK');
    const cfg = this.config();
    if ((cfg.calendars || []).some(c => c.id === calId)) throw new Error('DUPLICATE');
    const meta = await this.fetchCalendarMeta(calId); // throws NOT_PUBLIC / BAD_KEY / NO_KEY
    cfg.calendars = cfg.calendars || [];
    const color = this._pickColor();
    cfg.calendars.push({ id: calId, summary: meta.summary || calId, backgroundColor: color, enabled: true, link: String(link).trim() });
    if (cfg.showEvents === undefined) cfg.showEvents = true;
    cfg.lastSync = Date.now();
    Store.state.googleCalendar = cfg;
    Store.save();
    this.eventCache.clear();
    return cfg.calendars[cfg.calendars.length - 1];
  },

  removeCalendar(id) {
    const cfg = this.config();
    cfg.calendars = (cfg.calendars || []).filter(c => c.id !== id);
    Store.state.googleCalendar = cfg;
    Store.save();
    this.eventCache.clear();
  },

  // Re-fetch each calendar's summary and clear the event cache.
  async refreshMetadata() {
    const cfg = this.config();
    for (const c of (cfg.calendars || [])) {
      try { const m = await this.fetchCalendarMeta(c.id); if (m.summary) c.summary = m.summary; } catch { /* keep old name */ }
    }
    cfg.lastSync = Date.now();
    Store.state.googleCalendar = cfg;
    Store.save();
    this.eventCache.clear();
  },

  async fetchEventsForMonth(year, month /* 0-11 */) {
    const cfg = this.config();
    if (!this.hasKey() || !cfg.calendars?.length) return [];
    const enabled = cfg.calendars.filter(c => c.enabled);
    if (!enabled.length) return [];
    const timeMin = new Date(year, month - 1, 1).toISOString();
    const timeMax = new Date(year, month + 2, 1).toISOString();
    const out = [];
    for (const cal of enabled) {
      const key = `${cal.id}|${year}-${month}`;
      let items;
      if (this.eventCache.has(key)) items = this.eventCache.get(key);
      else {
        items = await this.fetchOneCalendar(cal.id, timeMin, timeMax);
        if (items == null) continue;
        this.eventCache.set(key, items);
      }
      items.forEach(ev => {
        const startDate = ev.start?.date || (ev.start?.dateTime ? ev.start.dateTime.slice(0, 10) : null);
        if (!startDate) return;
        out.push({
          id: 'g:' + (ev.id || Math.random().toString(36).slice(2)),
          date: startDate,
          summary: ev.summary || '(untitled)',
          htmlLink: ev.htmlLink || '',
          color: cal.backgroundColor || '#4285f4',
          calendarName: cal.summary,
          allDay: !!ev.start?.date,
        });
      });
    }
    return out;
  },

  async fetchOneCalendar(calId, timeMin, timeMax) {
    if (!this.hasKey()) return null;
    const params = new URLSearchParams({
      key: this.apiKey(), timeMin, timeMax,
      singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
    });
    const url = `${this.API_BASE}/calendars/${encodeURIComponent(calId)}/events?${params}`;
    let r;
    try { r = await fetch(url); } catch { return null; }
    if (!r.ok) return null;
    const d = await r.json();
    return d.items || [];
  },

  setCalendarEnabled(id, enabled) {
    const cfg = this.config();
    const c = (cfg.calendars || []).find(x => x.id === id);
    if (!c) return;
    c.enabled = enabled;
    Store.state.googleCalendar = cfg;
    Store.save();
    this.eventCache.clear();
  },

  setShowEvents(show) {
    const cfg = this.config();
    cfg.showEvents = !!show;
    Store.state.googleCalendar = cfg;
    Store.save();
  },

  disconnect() {
    Store.state.googleCalendar = { calendars: [], showEvents: true, lastSync: 0 };
    Store.save();
    this.eventCache.clear();
  },
};
```

- [ ] **Step 2: Verify the app still boots** (module is referenced at load). Start server if not running, screenshot, confirm no console error / non-blank frame:

```bash
lsof -nP -iTCP:3000 -sTCP:LISTEN >/dev/null 2>&1 || (node serve.mjs &) ; sleep 1
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir=/tmp/ft_profile \
  --virtual-time-budget=4000 --window-size=1400,1000 \
  --screenshot=/tmp/ft_boot.png "http://localhost:3000/index.html"
```
Expected: `/tmp/ft_boot.png` renders the app (not blank).

- [ ] **Step 3: Commit**

```bash
git add app.js
git commit -m "feat(calendar): read public Google Calendars via API key instead of OAuth"
```

---

### Task 3: `config.js` — ship the API-key global

**Files:**
- Modify: `config.js` (append after `SUPABASE_ANON_KEY`)

- [ ] **Step 1: Add the global**

```js

// Public, HTTP-referrer-restricted Google API key for reading PUBLIC Google
// Calendars via Calendar API v3 (Calendar page → "Add calendar" by shareable
// link). Safe to ship: referrer-locked, and it can only read calendars already
// made public. Leave '' to keep the Google Calendar integration disabled.
// To enable: Google Cloud → enable "Google Calendar API" → create an API key →
// restrict it by HTTP referrer to this app's origin(s) → paste it here.
window.GOOGLE_API_KEY = '';
```

- [ ] **Step 2: Commit**

```bash
git add config.js
git commit -m "feat(calendar): add GOOGLE_API_KEY config placeholder"
```

---

### Task 4: Rebuild the connect modal + view glue

**Files:**
- Modify: `app.js` — `refreshGoogleIndicator` (≈7581), `renderGoogleEvents` guard (≈7591), `openGoogleModal` (call `migrate()`), and the whole `renderGoogleModal` (≈7636–7760).

**Interfaces:**
- Consumes: `GoogleCalendar.*` (Task 2), `toast`, `escape`, `on`, `$`, `Auth.canUseGoogleCalendar`.

- [ ] **Step 1: Update `refreshGoogleIndicator`** — connected = has ≥1 calendar and a key:

```js
  refreshGoogleIndicator() {
    const cfg = GoogleCalendar.config();
    const connected = GoogleCalendar.hasKey() && (cfg.calendars?.length > 0);
    $('#cal-google-dot').hidden = !connected;
    $('#cal-google-label').textContent = connected ? 'Google · synced' : 'Google';
  },
```

- [ ] **Step 2: Update `renderGoogleEvents` guard** — replace the `if (!cfg.clientId || !cfg.showEvents) return;` line with:

```js
    if (!GoogleCalendar.hasKey() || !cfg.calendars?.length || !cfg.showEvents) return;
```

- [ ] **Step 3: Migrate on modal open** — in `openGoogleModal`, call migrate first:

```js
  openGoogleModal() {
    GoogleCalendar.migrate();
    this.renderGoogleModal();
    $('#gcal-modal').setAttribute('aria-hidden', 'false');
  },
```

- [ ] **Step 4: Replace `renderGoogleModal`** with the link-based UI:

```js
  renderGoogleModal() {
    const body = $('#gcal-body');
    const cfg  = GoogleCalendar.config();
    const hasKey = GoogleCalendar.hasKey();
    const configured = (cfg.calendars || []).length > 0;

    const errText = (code) => ({
      BAD_LINK: "That doesn't look like a Google Calendar link. Paste the calendar's shareable link (it contains “?cid=”).",
      DUPLICATE: 'That calendar is already added.',
      NO_KEY: 'No Google API key is set. Add GOOGLE_API_KEY to config.js first.',
      NOT_PUBLIC: "This calendar isn't public. In Google Calendar → the calendar's Settings → “Access permissions”, tick “Make available to public”, then copy the shareable link again.",
      BAD_KEY: 'The Google API key in config.js was rejected. Check it’s valid and that the Calendar API is enabled.',
      FETCH_FAILED: 'Could not reach Google Calendar. Check your connection and try again.',
    }[code] || 'Something went wrong. Please try again.');

    if (!configured) {
      body.innerHTML = `
        <p class="muted small">Display events from a public Google Calendar alongside family events. Read-only; nothing is written back to Google.</p>
        ${hasKey ? '' : '<p class="form-error" role="alert" style="margin:8px 0;">No Google API key is set. Add <code>GOOGLE_API_KEY</code> to <code>config.js</code> to enable this.</p>'}
        <details class="gcal-setup">
          <summary>How to get a shareable link</summary>
          <ol class="gcal-steps">
            <li>In <a href="https://calendar.google.com/" target="_blank" rel="noopener">Google Calendar</a>, hover the calendar in the left list → ⋮ → <strong>Settings and sharing</strong>.</li>
            <li>Under <strong>Access permissions</strong>, tick <strong>“Make available to public”</strong>.</li>
            <li>Scroll to <strong>“Integrate calendar”</strong> and copy the <strong>Public URL to this calendar</strong> (the <code>…?cid=</code> link).</li>
            <li>Paste it below and press Add.</li>
          </ol>
        </details>
        <label class="field">
          <span>Shareable link</span>
          <input id="gcal-link" placeholder="https://calendar.google.com/calendar/u/0?cid=…" autocomplete="off" ${hasKey ? '' : 'disabled'} />
        </label>
        <p id="gcal-error" class="form-error" role="alert"></p>
        <div class="modal-actions">
          <button class="btn btn-primary" id="gcal-add" ${hasKey ? '' : 'disabled'}>Add calendar</button>
          <button class="btn btn-ghost" type="button" data-close>Cancel</button>
        </div>
      `;
      on($('#gcal-add'), 'click', async () => {
        const link = $('#gcal-link').value.trim();
        const err = $('#gcal-error');
        if (!link) { err.textContent = 'Paste a shareable link first.'; return; }
        err.textContent = '';
        const btn = $('#gcal-add'); btn.disabled = true; btn.textContent = 'Adding…';
        try {
          await GoogleCalendar.addCalendar(link);
          toast('Calendar added.');
          this.renderGoogleModal();
          this.refreshGoogleIndicator();
          this.render();
        } catch (e) {
          err.textContent = errText(e.message);
          btn.disabled = false; btn.textContent = 'Add calendar';
        }
      });
      return;
    }

    const cals = cfg.calendars || [];
    const lastSyncText = cfg.lastSync
      ? new Date(cfg.lastSync).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : 'never';
    body.innerHTML = `
      <div class="gcal-header">
        <div>
          <div class="gcal-status"><span class="gcal-status-dot is-on"></span><strong>Connected</strong></div>
          <p class="muted small" style="margin:4px 0 0;">Last synced ${escape(lastSyncText)}</p>
        </div>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" id="gcal-show" ${cfg.showEvents ? 'checked' : ''} />
        <span>Show Google events on the calendar</span>
      </label>
      <div class="field">
        <span>Calendars</span>
        <div class="gcal-list">
          ${cals.map(c => `
            <label class="gcal-cal-row">
              <input type="checkbox" data-gcal-id="${escape(c.id)}" ${c.enabled ? 'checked' : ''} />
              <span class="gcal-cal-swatch" style="background:${escape(c.backgroundColor)}"></span>
              <span class="gcal-cal-name">${escape(c.summary)}</span>
              <button type="button" class="btn btn-ghost btn-sm gcal-cal-remove" data-remove-id="${escape(c.id)}" aria-label="Remove ${escape(c.summary)}">Remove</button>
            </label>
          `).join('')}
        </div>
      </div>
      <label class="field">
        <span>Add another calendar</span>
        <input id="gcal-link" placeholder="https://calendar.google.com/calendar/u/0?cid=…" autocomplete="off" />
      </label>
      <p id="gcal-error" class="form-error" role="alert"></p>
      <div class="modal-actions">
        <button class="btn btn-primary" id="gcal-add">Add calendar</button>
        <button class="btn btn-secondary" id="gcal-sync">Sync now</button>
        <button class="btn btn-danger-ghost" id="gcal-disconnect">Disconnect all</button>
      </div>
    `;
    on($('#gcal-show'), 'change', (e) => { GoogleCalendar.setShowEvents(e.target.checked); this.render(); });
    body.querySelectorAll('[data-gcal-id]').forEach(cb => on(cb, 'change', () => {
      GoogleCalendar.setCalendarEnabled(cb.dataset.gcalId, cb.checked); this.render();
    }));
    body.querySelectorAll('[data-remove-id]').forEach(b => on(b, 'click', () => {
      GoogleCalendar.removeCalendar(b.dataset.removeId);
      this.renderGoogleModal(); this.refreshGoogleIndicator(); this.render();
    }));
    on($('#gcal-add'), 'click', async () => {
      const link = $('#gcal-link').value.trim(); const err = $('#gcal-error');
      if (!link) { err.textContent = 'Paste a shareable link first.'; return; }
      err.textContent = '';
      const btn = $('#gcal-add'); btn.disabled = true; btn.textContent = 'Adding…';
      try {
        await GoogleCalendar.addCalendar(link);
        toast('Calendar added.'); this.renderGoogleModal(); this.refreshGoogleIndicator(); this.render();
      } catch (e) { err.textContent = errText(e.message); btn.disabled = false; btn.textContent = 'Add calendar'; }
    });
    on($('#gcal-sync'), 'click', async () => {
      const btn = $('#gcal-sync'); const err = $('#gcal-error');
      btn.disabled = true; btn.textContent = 'Syncing…'; err.textContent = '';
      try {
        await GoogleCalendar.refreshMetadata();
        this.renderGoogleModal(); this.refreshGoogleIndicator(); this.render();
        toast('Synced from Google Calendar.');
      } catch (e) { err.textContent = e.message || 'Sync failed.'; btn.disabled = false; btn.textContent = 'Sync now'; }
    });
    on($('#gcal-disconnect'), 'click', () => {
      if (!confirm('Remove all connected Google Calendars from this browser?')) return;
      GoogleCalendar.disconnect();
      toast('Google Calendar disconnected.');
      this.renderGoogleModal(); this.refreshGoogleIndicator(); this.render();
    });
  },
```

- [ ] **Step 2: Verify in browser** — reload, open the Calendar tab, click the Google control to open `#gcal-modal`. With an empty key: modal shows the "No Google API key" notice and the input/Add button are disabled. Screenshot and read it back:

```bash
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir=/tmp/ft_profile \
  --virtual-time-budget=4000 --window-size=1400,1000 \
  --screenshot=/tmp/ft_modal.png "http://localhost:3000/index.html"
```
(Because the modal requires an admin login + click, drive it via the browser session used for other verifications; confirm the not-configured layout renders and the disabled state shows when the key is empty. If a temporary non-empty test key is available, also confirm a bad link shows the BAD_LINK message and a non-public link shows the NOT_PUBLIC message — then clear it.)

- [ ] **Step 3: Commit**

```bash
git add app.js
git commit -m "feat(calendar): shareable-link connect modal (add/list/remove public calendars)"
```

---

### Task 5: CSP cleanup — drop `accounts.google.com`

**Files:**
- Modify: `index.html` (CSP meta, lines ≈14/19/20)

- [ ] **Step 1: Remove `https://accounts.google.com`** from `script-src`, `connect-src`, and `frame-src` (GIS is no longer loaded; grep confirmed no other usage). Leave `https://www.googleapis.com` in `connect-src`. Resulting lines:

```
    script-src 'self' https://cdn.jsdelivr.net;
    connect-src 'self' data: https://*.supabase.co wss://*.supabase.co https://api.open-meteo.com https://api.zippopotam.us https://www.googleapis.com;
    frame-src https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com;
```

- [ ] **Step 2: Verify** — reload; app boots, no CSP violation in console, calendar modal still opens.

- [ ] **Step 3: Commit**

```bash
git add index.html
git commit -m "chore(csp): drop accounts.google.com now that GIS/OAuth is removed"
```

---

### Task 6: Changelog + setup doc

**Files:**
- Modify: `app.js` — prepend a new entry to the `CHANGELOG` array (≈10327)
- Modify: `supabase/SETUP.md` — add a short "Google Calendar API key" section

- [ ] **Step 1: Add CHANGELOG entry** as the new first element of the array:

```js
  {
    version: '4.67',
    date: '2026-07-08',
    title: 'Connect Google Calendar with a shareable link',
    changes: [
      'Connecting a Google Calendar no longer needs a Google Cloud OAuth Client ID or a sign-in popup. Instead, make the calendar public in Google Calendar, copy its shareable link, and paste it in Calendar → Google. Events show up as before, and you can add several calendars.',
      'Because this reads public calendars only, a private link is rejected with a clear message explaining how to make the calendar public.',
      'Existing OAuth connections are cleared by this update — re-add each calendar once using its shareable link.',
    ],
  },
```

- [ ] **Step 2: Add setup note** to `supabase/SETUP.md`:

```markdown
## Google Calendar API key (optional)

The Calendar page can show events from **public** Google Calendars added by
their shareable link. This needs one Google API key, shipped in `config.js`:

1. Google Cloud Console → enable **Google Calendar API**.
2. Create an **API key**; restrict it by **HTTP referrer** to the app's origin(s).
3. Put it in `config.js`: `window.GOOGLE_API_KEY = 'YOUR_KEY';`

Leave `GOOGLE_API_KEY = ''` to keep the integration disabled. The key is safe to
ship (referrer-locked; reads only calendars already made public).
```

- [ ] **Step 3: Verify** — reload, open History/changelog UI, confirm the 4.67 entry renders at the top.

- [ ] **Step 4: Commit**

```bash
git add app.js supabase/SETUP.md
git commit -m "docs(calendar): changelog 4.67 + Google API key setup note"
```

---

### Task 7: Ship — PR to `main` and merge

- [ ] **Step 1: Push the branch** (created off `main` in an isolated worktree so the `v4.66-teds-life` WIP is untouched):

```bash
git push -u origin <branch>
```

- [ ] **Step 2: Open the PR**

```bash
gh pr create --base main --title "Calendar: connect Google Calendar via shareable link" \
  --body "Replaces the OAuth Client ID + popup flow with pasting a public calendar's shareable link, read via a shipped referrer-restricted API key. No CSP additions; drops accounts.google.com. Admin-only, read-only, event chips unchanged. v4.67."
```

- [ ] **Step 3: Verify CI/checks** (if any) pass, then **merge**:

```bash
gh pr merge --squash --delete-branch
```

- [ ] **Step 4: Confirm** the merge landed on `main` (`gh pr view --json state,mergedAt`). Merging to `main` is what deploys (external git integration).

---

## Self-Review

**Spec coverage:**
- Config shape → Task 2 (`disconnect`/`addCalendar` write the new shape) + Task 2 `migrate`. ✓
- `config.js` key → Task 3. ✓
- `parseCalendarLink` (cid/iCal/raw) → Task 1. ✓
- Key-based metadata + events fetch, no OAuth → Task 2. ✓
- Not-public → block+explain → Task 2 `fetchCalendarMeta` throws `NOT_PUBLIC`; Task 4 maps to message; nothing saved (throw is before push). ✓
- UI (setup steps, paste-link, list/add/remove, sync, disconnect, empty-key notice) → Task 4. ✓
- Migration from old OAuth config → Task 2 `migrate` + Task 4 calls it on modal open. ✓
- CSP: no addition; optional cleanup → Task 5. ✓
- Multiple calendars + auto color → Task 2 (`_pickColor`, `addCalendar`). ✓
- Ship on branch off main + changelog 4.67 → Tasks 6–7. ✓

**Placeholder scan:** No TBD/TODO; every code step shows full code. `GOOGLE_API_KEY=''` is the intended shipped default, documented. ✓

**Type/name consistency:** `parseCalendarLink`, `hasKey`, `apiKey`, `isConfigured`, `migrate`, `addCalendar`, `removeCalendar`, `fetchCalendarMeta`, `fetchEventsForMonth`, `fetchOneCalendar`, `refreshMetadata`, `setCalendarEnabled`, `setShowEvents`, `disconnect` are used identically across Tasks 2 and 4. Error codes `{BAD_LINK,DUPLICATE,NO_KEY,NOT_PUBLIC,BAD_KEY,FETCH_FAILED}` thrown in Task 2 all have messages in Task 4's `errText`. ✓
