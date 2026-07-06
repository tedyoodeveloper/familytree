# Shared Calendar — Weekly view, Work/Personal/Family filter, in-app appointments

**Date:** 2026-07-06
**Status:** Approved design — ready for implementation planning
**Scope:** Extend the existing Calendar page of the Family Archive SPA.

## Summary

Extend the Family Archive Calendar so a busy Google work calendar is legible and so Ted and his wife (Doan) share one clean picture of his schedule:

1. **Weekly time-grid view** (Google-style), added alongside the current Month grid via a Month/Week toggle. Week is the default because the dense work calendar is the pain point.
2. **Work / Personal / Family filter** — three independent on/off toggles (multi-select) that show/hide each group in both views.
3. **In-app "personal appointments"** — a lightweight flow for Doan (an admin) to schedule appointments for Ted that both see, distinct from the heavy family-event modal.

Everything is client-side and stored in the existing app blob. No new OAuth scope, no write-back to Google, and no new database table.

## Goals

- Make a dense Google work calendar readable by time-of-day (week grid).
- Give Ted + Doan a single, filterable view of Work + Personal + Family.
- Let Doan quickly add timed appointments for Ted, visible to both immediately.
- Reuse existing patterns (CalendarView, GoogleCalendar, event model); zero new dependencies.

## Non-Goals

- **No write-back to Google Calendar.** Appointments live in the app only; the Google integration stays read-only (`calendar.readonly`). Ted can copy any appointment into Google himself.
- **No new OAuth scope** and no server-side token handling.
- **No change to family-role access** this pass. The shared calendar (Google events, week view, filter, appointments) remains **admin-only**, matching today's gating. Both Ted and Doan are admins.
- **No new Supabase table.** Because Doan is an admin, her additions persist through the existing admin-write path to the `archive` blob.

## Background (current state)

- **Google integration** (`GoogleCalendar`, `app.js:7622-7831`): Google Identity Services implicit flow, browser-side short-lived token stored in `Store.state.googleCalendar`, scope `calendar.readonly`, per-calendar enable toggles in the `#gcal-modal`. Read-only (GET only; no insert). Admin-only (`Auth.canUseGoogleCalendar()`).
- **CalendarView** (`app.js:7833-8232`): **month grid only** (`{year, month}` state). Merges internal events, birthdays, anniversaries, US holidays, reminders, and (admin-only, async) Google event chips.
- **Internal events**: `Store.state.events` array in the single JSONB `archive` blob (localStorage + Supabase). Event shape has `date` (single day, **no time-of-day**), plus rich trip/attendee/expense fields. Created via the heavy `#event-modal`.
- **Roles**: `admin` and `family`. Doan (wife) is an **admin** (named in the vault gate). Family role = read-only calendar.
- **Persistence/RLS**: read = any authenticated user; write = admins only. Realtime on `archive`.

## Design

### 1. Weekly view + Month/Week toggle

- Add a view switcher to the calendar toolbar: **Month | Week**. `CalendarView` gains a `mode` state (`'week' | 'month'`), defaulting to **`'week'`**, persisted in `Store.state.calendarView` (so it reopens where you left it, defaulting to week on first use).
- **Week grid**: seven day columns (same weekday order as the month grid), a scrollable hour axis, and a slim **all-day row** at the top.
  - **Timed events** (Google events with times; personal appointments with a start time) are positioned by start/end time.
  - **All-day / date-only items** (family events, birthdays, anniversaries, holidays, all-day Google events) render in the all-day row.
  - **Overlapping events** within a day split into side-by-side columns (standard week-view layout).
  - A soft **"now" indicator line** marks the current time on today's column.
  - Week navigation: prev/next week + Today; the toolbar label shows the week range (e.g., "Jul 6 – 12, 2026").
- **Month view** is unchanged in behavior, reachable via the toggle.
- Clicking an empty week time-slot opens the **Add appointment** modal prefilled with that day + time (see §3). Clicking an event chip opens its details (existing behavior for internal events; Google chips link out via `htmlLink`).

### 2. Work / Personal / Family filter (independent multi-select)

- A row of three **toggle chips** above the grid (both views): **Work · Personal · Family**. Each is an **independent on/off toggle** — any combination may be shown at once; all three are ON by default. They are NOT mutually exclusive (no single-select).
- Group membership:
  - **Work** = Google calendars tagged `work`.
  - **Personal** = Google calendars tagged `personal` **plus** in-app personal appointments (`category:'personal'`).
  - **Family** = the app's own events (`category:'family'`), birthdays, anniversaries, holidays, reminders.
- Toggling a chip shows/hides that group in the current view. Selection persists in `Store.state.calendarFilters` (e.g., `{ work:true, personal:true, family:true }`).

### 3. In-app personal appointments (admin)

- A lightweight **"+ Appointment"** toolbar button, and clicking an empty week time-slot, open a small modal (separate from the heavy `#event-modal`): **Title · Date · Start time · End time (optional) · Location · Notes**.
- Saves as an internal event with `category:'personal'`, `startTime`/`endTime` (`'HH:MM'`), reusing existing event persistence (`Store.state.events` in the blob). Because the actor is an admin (Doan), the write persists for both immediately via the normal admin path + realtime.
- Renders in a **distinct color/icon** (the "Personal" group color) so appointments Doan adds are visually obvious, and appears under the **Personal** filter.
- Nothing is sent to Google.

### 4. Data model changes (all in the `archive` blob)

- **Google event normalization** (`GoogleCalendar`): retain **start/end date-times** (currently dropped — only `date`/`allDay` kept) so the week grid can place events by time; carry each event's source-calendar `category`.
- **Google calendar tagging**: each connected calendar gains `category ∈ {'work','personal','other'}` stored on `cfg.calendars[]`. Tagged via a small selector per calendar row in the existing `#gcal-modal`. Default `'other'`; the user tags them once (manual, explicit).
- **Internal event category/time**: events gain optional `category` (`'family'` default for existing events, `'personal'` for appointments) and optional `startTime`/`endTime` (`'HH:MM'`). Existing events without these remain valid (treated as all-day `family`).
- **View/filter state**: `Store.state.calendarView` (`'week'|'month'`) and `Store.state.calendarFilters` (`{work,personal,family}` booleans).

### 5. Components & integration points

- `index.html` — Calendar page: add the Month/Week toggle + filter chips to `.cal-toolbar`/`.cal-legend`; add a `#cal-week` grid container alongside `#cal-grid`; add a lightweight `#appt-modal`; add a Work/Personal/Other selector to the per-calendar rows the gcal modal renders.
- `app.js` — `CalendarView`: `mode` state, `renderWeek()` (time-grid + all-day row + overlap layout + now-line), filter application shared by week+month, appointment modal wiring, empty-slot click-to-create. `GoogleCalendar`: keep times + category in the normalized shape. Reuse `Store.save()`/persistence.
- `styles.css` — new `.cal-week-*` block (hand-written, existing tokens; Google-week structure in the warm Family-Archive palette, not Google blue). Filter chips reuse the existing chip styles.
- Changelog: one `changelog.json` entry + `APP_VERSION` bump on ship (per current changelog mechanism).

### 6. Permissions

Admin-only, unchanged from today: `canViewCalendar` (admin+family) still governs landing on the page, but Google events, the week grid's Google content, the filter, and appointments follow the existing admin gates (`canUseGoogleCalendar`, `canEditCalendarEvents`). Family-role access is out of scope for this pass. Both Ted and Doan are admins.

## Error handling & edge cases

- **Expired Google token**: existing silent re-auth (`reauthorize`) applies; if it fails, Work/Personal Google groups simply show nothing (no crash) and the connect affordance remains.
- **Events without times**: default to the all-day row.
- **Missing end time**: render a **30-minute** default block. **End before start**: clamp end to start + 30 min.
- **`prefers-reduced-motion`**: no essential animation; the now-line and transitions degrade gracefully.
- **Dense overlaps**: cap side-by-side columns and let the day column scroll rather than shrinking events to unreadable slivers.

## Testing / Verification

- Serve locally (`node serve.mjs`) and screenshot Week + Month with the mock-family harness (`tools/preview-views.mjs`); verify timed events land at correct times, all-day row, overlap columns, and the now-line.
- Verify each filter chip independently hides/shows only its group in both views, and combinations persist across reload.
- Verify the Add-appointment modal creates a `personal` timed event that appears in both views under Personal and persists (admin write).
- Verify Work/Personal/Other tagging in the gcal modal routes Google events to the right filter group.
- Confirm no console/CSP errors and that Month view behavior is unchanged.

## Editing later

View mode, filters, calendar tags, and appointments are all plain fields in the app blob; wording/colors for the Personal group and the default appointment duration live in small constants near `CalendarView`.
