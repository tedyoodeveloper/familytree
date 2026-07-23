# Google Calendar via Shareable Link — replace OAuth connect flow

**Date:** 2026-07-08
**Status:** Approved design — ready for implementation planning
**Scope:** Replace the connection mechanism of the Calendar page's Google Calendar integration in the Family Archive SPA. Event display, chips, per-calendar toggles, and admin-only gating are unchanged.

## Summary

Today, connecting Google Calendar requires the admin to create an **OAuth 2.0 Client ID** in Google Cloud, paste it, complete a sign-in popup, and grant the `calendar.readonly` scope. Tokens are short-lived (~1h) and silently re-authorized.

Replace that entire mechanism with a **shareable link**: in Google Calendar the admin makes a calendar public and copies its "shareable link" (the `https://calendar.google.com/calendar/u/0?cid=…` link), then pastes it into the app. The app decodes the calendar ID from the link and reads the public calendar's name + events via the Google Calendar API v3 using **one referrer-restricted API key shipped in `config.js`**.

Result: no OAuth Client ID setup, no sign-in popup, no expiring tokens, no re-auth, no server-side proxy, and no CSP change (`googleapis.com` is already allowed). Multiple links may be added (one calendar each), events render as chips exactly as today, and the whole feature stays admin-only.

## Goals

- Replace "paste OAuth Client ID → popup → grant scope" with "paste shareable link."
- Keep event display identical: colored chips on the calendar grid, per-calendar show/hide, admin-only.
- Zero new dependencies, zero backend/proxy, zero CSP change.
- Support multiple pasted links (parity with today's multi-calendar list).
- Fail loudly and clearly when a pasted calendar isn't actually public.

## Non-Goals

- **No write-back to Google.** Read-only display only, same as today.
- **No OAuth, no GIS script, no token handling.** All of that is removed.
- **No private-calendar support.** A shareable-link + API-key read only works against **public** calendars. Private calendars are out of scope (would require the OAuth flow being removed, or a server-side proxy — both explicitly rejected during design).
- **No new Supabase table or Edge Function.** Config lives in the existing app state blob.
- **No change to role gating.** Google Calendar stays admin-only (`Auth.canUseGoogleCalendar()`).
- **No color-from-Google.** Per-user calendar colors come from the OAuth `calendarList` and aren't available anonymously; colors are auto-assigned locally instead.

## Background (current state)

- **`GoogleCalendar` module** (`app.js:7622–7831`): Google Identity Services implicit flow. `connect(clientId)` opens the popup and stores `accessToken` + `tokenExpiresAt`; `reauthorize()`/`ensureToken()` refresh silently; `refreshMetadata()` pulls userinfo email + the full `calendarList`; `fetchEventsForMonth()`/`fetchOneCalendar()` GET events with an `Authorization: Bearer` header and handle 401 re-auth. Config: `Store.state.googleCalendar = { clientId, accessToken, tokenExpiresAt, userEmail, calendars:[{id,summary,backgroundColor,primary,enabled}], lastSync, showEvents }`.
- **`CalendarView` Google glue** (`app.js:8053–8231`): `refreshGoogleIndicator()`, `renderGoogleEvents()` (admin-only; renders `.cal-chip-google` chips into date cells), and `renderGoogleModal()` (the `#gcal-modal` connect/settings UI — OAuth setup steps, Client ID field, connected state with calendar toggles + "Sync now" + "Disconnect").
- **CSP** (`index.html`): `connect-src` already includes `https://www.googleapis.com`. `script-src`/`frame-src` include `https://accounts.google.com` (only needed by GIS — removable after this change). `calendar.google.com` is **not** in `connect-src` and is **not needed** (links are decoded client-side; the only network calls are to `googleapis.com`).
- **`config.js`**: ships public config (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) as `window.*` globals loaded before `app.js`. New home for the API key.
- **Related recent work:** `2026-07-06-shared-calendar-design.md` added a Week view + Work/Personal/Family filter on top of the OAuth integration. This change is compatible: it keeps the `calendars:[…]` entry shape (with `enabled` + color) that the filter/tagging logic consumes; only how those entries get created/populated changes.

## Design

### 1. Config shape (link-centric)

`Store.state.googleCalendar` changes shape:

```js
{
  calendars: [                       // one entry per pasted shareable link
    { id, summary, backgroundColor, enabled, link }
  ],
  showEvents: true,
  lastSync: 0,
}
```

Dropped fields: `clientId`, `accessToken`, `tokenExpiresAt`, `userEmail`, and per-calendar `primary`.

The shipped API key is **not** stored in this blob — it lives in `config.js` as `window.GOOGLE_API_KEY` and is read at call time.

### 2. `config.js` — shipped API key

Add a documented global alongside the existing ones:

```js
// Public, HTTP-referrer-restricted Google API key used to read PUBLIC Google
// Calendars via the Calendar API v3. Safe to ship (referrer-locked; only reads
// calendars already made public). Leave '' to disable the integration.
window.GOOGLE_API_KEY = '';
```

The repo ships a **placeholder** (`''`). The admin generates a key once (Google Cloud → enable Calendar API → create API key → restrict by HTTP referrer to the app origins) and pastes it here. `supabase/SETUP.md` (or a sibling doc) gets a short "Google Calendar API key" section documenting this. When `GOOGLE_API_KEY` is empty, the connect modal shows a notice that the key must be added to `config.js`, and no fetches are attempted.

### 3. Link parsing — `parseCalendarLink(input) → calId | null`

A tolerant parser accepts any of:
- Full shareable URL: `https://calendar.google.com/calendar/u/0?cid=<base64>` → base64-decode the `cid` value to the calendar ID (email-like). Tolerate URL-safe base64 (`-`/`_`) and missing `=` padding.
- iCal URL: `https://calendar.google.com/calendar/ical/<calId>/public/basic.ics` → extract and URL-decode `<calId>`.
- Raw calendar ID pasted directly (e.g. `abc@group.calendar.google.com` or a gmail address) → use as-is.

Returns the calendar ID, or `null` if nothing parseable is found (surfaced as an inline error).

### 4. Fetching (API key, no OAuth)

- **Name/metadata:** `GET https://www.googleapis.com/calendar/v3/calendars/{calId}?key={GOOGLE_API_KEY}` → `summary`. Used when adding a link, to label the calendar.
- **Events:** `GET https://www.googleapis.com/calendar/v3/calendars/{calId}/events?key={GOOGLE_API_KEY}&timeMin=…&timeMax=…&singleEvents=true&orderBy=startTime&maxResults=250` — identical query params and response mapping to today's `fetchOneCalendar`, only swapping the `Authorization: Bearer` header for the `key=` query param.
- **Removed:** `loadScript`, `buildTokenClient`, `connect`, `reauthorize`, `ensureToken`, `refreshMetadata`, all 401/token-expiry handling, and `SCOPE`/`GIS_URL`/`tokenClient`.
- **Event cache** (`eventCache` Map, keyed `calId|year-month`) is unchanged.
- **Color:** auto-assigned per calendar from a small fixed palette, cycling by index (Google no longer provides a per-user color anonymously).

### 5. Not-public handling (block + explain)

When adding a link, the app fetches the calendar metadata. If Google returns **403/404** (calendar exists but isn't public, or the id is wrong), the add is **rejected** with a clear inline error — e.g. *"This calendar isn't public. In Google Calendar, open the calendar's settings → 'Access permissions' → check 'Make available to public', then copy the shareable link again."* Nothing is saved, so there's never a connected-but-empty calendar that looks broken. A bad/absent API key surfaces its own distinct message.

### 6. UI — `renderGoogleModal` (`#gcal-modal`)

- **Not-configured state** (no calendars yet):
  - Intro line unchanged in spirit ("Display events from your Google Calendar… read-only").
  - Setup `<details>` rewritten: (1) enable the Google Calendar API in Google Cloud and add the API key to `config.js` [one-time, only if key missing]; (2) in Google Calendar, make the calendar **public**; (3) open the calendar's settings → **Get shareable link** → copy it.
  - Input relabeled **"Paste shareable link"** (placeholder shows the `…?cid=` form). Primary button: **"Add calendar."**
  - If `GOOGLE_API_KEY` is empty: show a notice and disable the add button.
- **Add flow:** parse the link → fetch metadata with the key → on success push `{id, summary, backgroundColor, enabled:true, link}` and re-render; on 403/404 or parse failure show the inline error (§5).
- **Configured state:** list added calendars (name + color swatch + enable checkbox + a **remove** control per row), the existing "Show Google events" checkbox, a **"Sync now"** button (clears the event cache and re-fetches; also re-checks each calendar's metadata), and a **"Disconnect"** button that clears all `googleCalendar` config after confirm. "Connected · <email> / Last synced" line loses the email (no userinfo without OAuth); keep "Last synced <time>."
- `refreshGoogleIndicator()` / `renderGoogleEvents()` updated to key off `cfg.calendars?.length` and `window.GOOGLE_API_KEY` instead of `cfg.clientId`/`accessToken`.

### 7. Migration from old OAuth config

On load, an old-shape `googleCalendar` (has `clientId`/`accessToken`) is treated as **not connected**: OAuth-only fields are ignored/cleared and any pre-existing `calendars` entries that lack a `link` are dropped (their ids came from `calendarList`, not a shareable link, and can't be re-fetched anonymously). No stored events are lost (events were never persisted — always fetched live). The admin re-adds each calendar once via its shareable link. This is a one-person, admin-only action, so the cost is minimal and no automated migration is warranted.

### 8. CSP / cleanup

- **No CSP change required** for functionality (`googleapis.com` already allowed; `calendar.google.com` not contacted).
- **Optional cleanup** (include in the plan, low risk): drop `https://accounts.google.com` from `script-src` and `frame-src` since GIS is no longer loaded. Kept out of "required" so a reviewer can defer it.

## Components & boundaries

- **`parseCalendarLink(input)`** — pure string→calId (or null). Independently testable, no I/O.
- **`GoogleCalendar`** — slimmed to: `config()`, `hasKey()` (`!!window.GOOGLE_API_KEY`), `addCalendar(link)` (parse + metadata fetch + push or throw a typed error), `fetchEventsForMonth`/`fetchOneCalendar` (key-based), `setCalendarEnabled`, `setShowEvents`, `removeCalendar(id)`, `disconnect`. No auth surface.
- **`CalendarView` Google glue** — `renderGoogleModal` (add/list/remove UI), `renderGoogleEvents` (unchanged chip rendering), `refreshGoogleIndicator` (new connected test).

## Testing

- `parseCalendarLink` unit cases: full `?cid=` URL (standard + URL-safe base64 + no padding); iCal URL; raw calendar id (gmail + group); junk → null.
- Manual (headless Chrome per project workflow): empty-key notice; add a public calendar (chips appear, correct color, name); add a non-public link (blocked with explanation, nothing saved); add a second calendar; toggle show/enable; Sync now; remove; disconnect; reload persists.
- Old-OAuth-config present on load → treated as not-connected, no crash.

## Ship

Family Archive is live production and ships via **PR merge to `main`** on `tedyoogrammarly/familytree`; changes are isolated on a branch off `main`. This work goes on its own branch off `main` (separate from the in-progress `v4.66-teds-life` WIP), with a `CHANGELOG` entry added in `app.js` (and `changelog.json`) per project convention.
