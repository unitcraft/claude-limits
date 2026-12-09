// format.js — the pure arithmetic and wording of a limit row (task T2.20).
//
// Separated from app.js for one reason: these are the parts that can be WRONG in a
// way nobody sees. A misplaced rounding in the cell geometry or an off-by-one in the
// elapsed share looks plausible on screen and is only caught by a test — so they
// live here, take no DOM, and are exercised by scripts/test-format.mjs under node.
//
// Everything here follows subplan 01.1 §2. Where the spec gives a formula it is
// transcribed, not reinvented.

/**
 * Window length in ms: five hours for the session, seven days for the weekly ones,
 * thirty days for Kimi Code's month -- the server's own `window_sec_of`
 * (model/live.nv). The month counted as a week until 2026-10-02: eighteen days before
 * its reset the elapsed share came out negative, was clamped to zero, and the time
 * strip under a month row was simply not there.
 */
export function windowMs(kind) {
  if (kind === 'session') return 5 * 3600_000;
  if (kind === 'monthly') return 30 * 86400_000;
  return 7 * 86400_000;
}

/**
 * Share of the window already elapsed, 0..1 (01.1 §2.6). The page computes this
 * itself from resets_at; the backend sends nothing for it.
 */
export function elapsedShare(kind, resetsAtIso, now = Date.now()) {
  if (!resetsAtIso) return 0;
  const end = Date.parse(resetsAtIso);
  if (Number.isNaN(end)) return 0;
  const w = windowMs(kind);
  return clamp((now - (end - w)) / w, 0, 1);
}

export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * Cell geometry for the "cells" bar style (01.1 §2.2): a cell is either whole or
 * absent, never clipped. Step 10 px = 8 px cell + 2 px gap; the trailing gap is not
 * drawn, hence the -2.
 */
export function cellGeometry(widthPx, percent, forecastPercent = null) {
  const n = Math.max(0, Math.floor((widthPx + 2) / 10));
  if (n === 0) return { cells: 0, barWidth: 0, fillWidth: 0, filledCells: 0, ghostFrom: 0, ghostWidth: 0 };
  // Coerced before any arithmetic: see wireNumber. A fractional percent arrives as
  // a string, and clamp() on a string returns the string unchanged.
  const pNum = wireNumber(percent) ?? 0;
  const filled = Math.round(clamp(pNum, 0, 100) / 100 * n);
  const geo = {
    cells: n,
    barWidth: n * 10 - 2,
    filledCells: filled,
    fillWidth: filled === 0 ? 0 : filled * 10 - 2,
    ghostFrom: 0,
    ghostWidth: 0,
  };
  // The forecast ghost runs from the filled edge to the predicted cell, and only
  // when the prediction is ahead of the present (01.1 §2.2).
  const fp = wireNumber(forecastPercent);
  if (fp != null && fp > pNum) {
    const to = Math.round(clamp(fp, 0, 100) / 100 * n);
    if (to > filled) {
      geo.ghostFrom = filled * 10;
      geo.ghostWidth = (to - filled) * 10 - 2;
    }
  }
  return geo;
}

/**
 * Two largest units (01.1 §0): `2d 17h`, `1h 02m`, `45m`. Minutes are zero-padded
 * only when they follow hours — a bare `05m` would read as a clock.
 */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  // THE SECOND UNIT IS PADDED, THE FIRST IS NOT, and a second unit of zero is
  // dropped. The rule was already half here -- `1h 02m` pads, `5m` deliberately does
  // not ("that reads as a clock") -- and the days branch did neither, giving `4d 6h`
  // where 01.1 line 128 writes `4d 07h`, and `7d 0h` for a whole week.
  //
  // `7d 0h` is the one that reads as a mistake rather than a style: nobody writes the
  // hours of a duration that has none.
  if (d > 0) return h === 0 ? `${d}d` : `${d}d ${String(h).padStart(2, '0')}h`;
  if (h > 0) return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m`;
}

/**
 * The reset moment as the row shows it (01.1 §2.4): bare time today, weekday and
 * time within the week, day and month beyond six days.
 */
/**
 * The zone captions are drawn in: the BACKEND's, which arrives as `SnapshotView.tz`.
 *
 * ONE SETTER RATHER THAN AN ARGUMENT THREADED THROUGH FOUR SIGNATURES. The zone is a
 * property of the whole page, not of a row, and the chain to a caption is
 * renderList -> renderAccount -> renderRow -> formatReset. Passing it down means four
 * places to forget it in, and forgetting it is exactly the defect this replaces --
 * `tz` was carried in every snapshot and read by nothing.
 *
 * A caller may still pass a zone explicitly, which is what the tests and probes do;
 * null means "whatever the page is set to", and an unset page means the viewer's own
 * zone, as before.
 */
/**
 * View options that come from the config and change what the page DRAWS.
 *
 * Same shape as the caption zone below, and for the same reason: `renderRow` is
 * reached through renderList -> renderAccount, and threading a settings object down
 * three signatures means three places to forget it.
 *
 * `time_bar` is here because 01.1 §2.2 makes the strip a toggle in §5.2 -- and the
 * page drew it unconditionally. The toggle existed in the settings panel, was written
 * to the config, and no code on the page ever read it back: a control that changed
 * nothing at all.
 */
let viewOptions = { time_bar: true };

export function setViewOptions(opts) {
  viewOptions = { time_bar: true, ...(opts || {}) };
}

export function getViewOptions() {
  return viewOptions;
}

/** Read render flags from the real GET /api/config response shape. */
export function configUiOptions(reply) {
  return reply && reply.config && reply.config.ui ? reply.config.ui : undefined;
}

let captionZone = null;

export function setCaptionZone(tz) {
  captionZone = tz || null;
}

export function getCaptionZone() {
  return captionZone;
}

/**
 * A number off the wire. The one place a contract value becomes arithmetic.
 *
 * WHY IT EXISTS BEFORE IT IS NEEDED. Today `percent` is an integer JSON number, so
 * every site below works whether it coerces or not. That is what makes this worth
 * fixing now rather than later: the convention says a FRACTIONAL share travels as a
 * STRING (api.md:512 -- "количество, доля, процент с дробью | строка десятичного
 * числа"), and the day one does, twelve sites change behaviour at once and only one
 * of them coerces.
 *
 * The failure is not a crash. `Math.round("74.5")` is fine. But
 * `fc.percent_at_reset > limit.percent` compares two STRINGS lexicographically, and
 * "9.5" > "74.5" is true -- so the forecast ghost appears on the wrong rows and the
 * bar is drawn backwards, plausibly, with no error anywhere. A silent wrong answer
 * is the expensive kind.
 *
 * null and undefined come back as null rather than 0: "no value" and "zero per cent"
 * are different, and folding them makes a missing forecast look like a full one.
 */
export function wireNumber(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * A clock caption in the page's zone. Every "19:47" on this page goes through here.
 *
 * WHY A FUNCTION AND NOT `toLocaleTimeString` AT EACH SITE. There were ten of those,
 * in three syntaxes, and the audit that found them had to classify each one by hand
 * as a caption or an axis. Captions belong in the backend's zone and axes in the
 * browser's -- plan 01 §3.4, verbatim: "готовые подписи `*_label` считаются в поясе
 * бэкенда, оси графиков страница строит в поясе браузера". A shared function makes
 * the caption case the easy one to reach for; the axis case stays an explicit,
 * visible choice in chart.js rather than an accident.
 */
export function captionTime(d) {
  const at = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(at.getTime())) return '';
  const opts = { hour: '2-digit', minute: '2-digit', hour12: false };
  return at.toLocaleTimeString('en', captionZone ? { ...opts, timeZone: captionZone } : opts);
}

/** The same, with the date, for tables that span days. */
export function captionDateTime(d) {
  const at = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(at.getTime())) return '';
  const opts = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false };
  return at.toLocaleString('en', captionZone ? { ...opts, timeZone: captionZone } : opts);
}

export function formatResetMoment(resetsAtIso, now = Date.now(), tz = captionZone) {
  if (!resetsAtIso) return '';
  const at = new Date(resetsAtIso);
  if (Number.isNaN(at.getTime())) return '';

  // THE ZONE IS THE BACKEND'S, NOT THE BROWSER'S, and `tz` is how it arrives:
  // SnapshotView.tz says so in as many words -- "IANA zone of the BACKEND, for
  // captions; the page draws axes in the browser's zone". 01.1 line 11 says every
  // time example is in the backend machine's zone, and line 44 puts reset captions
  // among the values that come from the backend.
  //
  // Until 2026-09-09 this function called toLocaleTimeString with no zone, so it
  // rendered wherever the viewer happened to be. `tz` was carried in every snapshot,
  // assigned to state.tz, and read by nothing. A viewer three hours away read a
  // reset time three hours wrong, with no way to tell.
  //
  // An unknown zone falls back to the browser's rather than throwing: a wrong-looking
  // caption beats a blank row, and it is what happened before anyway.
  const zoned = (opts) => {
    if (!tz) return opts;
    try {
      // Reject a bad zone here rather than at every call site below.
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return { ...opts, timeZone: tz };
    } catch {
      return opts;
    }
  };

  const hhmm = at.toLocaleTimeString('en', zoned({ hour: '2-digit', minute: '2-digit', hour12: false }));

  // "Same day" must also be asked in that zone -- 23:30 UTC and 02:30 in Moscow are
  // the same instant on different days, and the caption says which.
  const dayOf = (d) => d.toLocaleDateString('en-CA', zoned({
    year: 'numeric', month: '2-digit', day: '2-digit' }));
  if (dayOf(at) === dayOf(new Date(now))) return hhmm;

  if (at.getTime() - now > 6 * 86400_000) {
    const day = at.toLocaleDateString('en', zoned({ day: 'numeric' }));
    const mon = at.toLocaleDateString('en', zoned({ month: 'short' }));
    return `${day} ${mon} ${hhmm}`;
  }
  return `${at.toLocaleDateString('en', zoned({ weekday: 'short' }))} ${hhmm}`;
}

/**
 * Time left the REFERENCE's way (`duration_of` in scripts/claude_limits.py): `2d 18h`,
 * `1h 52min`, `7min`, `now`. The owner chose the reference's captions over the card's
 * (2026-10-02); `formatDuration` stays for the tooltips and the strip.
 */
export function durationRef(ms) {
  const total = Math.floor(ms / 1000);
  if (total <= 0) return 'now';
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}min`;
  return `${m}min`;
}

/** `2026-10-07 21:00` in the backend's zone -- the reference's `local_time`. */
export function dateTimeIn(atMs, tz = captionZone) {
  const at = new Date(atMs);
  const zone = (opts) => {
    if (!tz) return opts;
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return { ...opts, timeZone: tz };
    } catch {
      return opts;
    }
  };
  const day = at.toLocaleDateString('en-CA', zone({ year: 'numeric', month: '2-digit', day: '2-digit' }));
  const hhmm = at.toLocaleTimeString('en', zone({ hour: '2-digit', minute: '2-digit', hour12: false }));
  return `${day} ${hhmm}`;
}

/**
 * The reset caption in THREE parts — date, time, countdown — so the row can lay them
 * out as columns that align across rows (time under time, date under date, 2026-10-03).
 * Null when there is nothing to show; the row then falls back to the one-line form.
 */
export function formatResetParts(resetsAtIso, now = Date.now(), tz = captionZone) {
  if (!resetsAtIso) return null;
  const at = Date.parse(resetsAtIso);
  if (Number.isNaN(at)) return null;
  const both = dateTimeIn(at, tz);            // "2026-10-07 21:00", backend zone
  const sp = both.indexOf(' ');
  if (sp < 0) return null;
  return { date: both.slice(0, sp), time: both.slice(sp + 1), left: `(${durationRef(at - now)})` };
}

/** `resets 2026-10-07 21:00 (5d 0h)` — the whole caption of the reset column, as the reference prints it. */
export function formatReset(resetsAtIso, now = Date.now(), tz = captionZone) {
  if (!resetsAtIso) return '—';
  const at = Date.parse(resetsAtIso);
  if (Number.isNaN(at)) return '—';
  // The moment comes from the backend's zone; the countdown is recomputed here every
  // minute (01.1 lines 124 and 148 -- "locally, without asking the backend"). That is
  // why the page does not simply print the backend's `reset_label`, which bundles the
  // two: its countdown would be as old as the last poll.
  return `resets ${dateTimeIn(at, tz)} (${durationRef(at - now)})`;
}

/**
 * The row label (01.1 §2.1). `weekly_scoped` carries the model name; a scoped row
 * without one would be indistinguishable from another, so it falls back visibly.
 */
export function rowLabel(limit) {
  if (limit.kind === 'session') return 'session 5h';
  if (limit.kind === 'weekly_all') return 'all 7d';
  const model = limit.model || (limit.scope && limit.scope.model && limit.scope.model.display_name);
  return `${model || 'scoped'} 7d`;
}

/**
 * Fixed row order (01.1 §2.1): session, all models, then models alphabetically.
 * A stable order matters more than it looks — rows that reshuffle between polls
 * make a page impossible to read at a glance.
 *
 * Monthly and plan rows are CREDIT POOLS (Qoder: plan, add-on, campaign grants):
 * they keep the backend's order, which is the endpoint's, and sit after the
 * model rows. Sorting them by model put `add-on` above the purchased `plan`.
 */
export function sortLimits(limits) {
  const rank = (l) => (l.kind === 'session' ? 0 : l.kind === 'weekly_all' ? 1 : 2);
  const pool = (l) => l.kind === 'monthly' || l.kind === 'plan';
  return [...limits].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    const pa = pool(a);
    const pb = pool(b);
    if (pa && pb) return 0;
    if (pa) return 1;
    if (pb) return -1;
    return rowLabel(a).localeCompare(rowLabel(b));
  });
}

/**
 * Severity for colouring. The BACKEND decides it from the user's thresholds, and
 * the endpoint's own `server_severity` is kept for debugging only (01.1 §2.2).
 * `locked` is red at any percent — a locked account at 40 % is still locked.
 */
export function severityOf(limit) {
  if (limit.locked_reason) return 'critical';
  return limit.severity || 'normal';
}

/**
 * May this failure be retried automatically? (01.3 §5, convention §17.)
 *
 * Only reads. A 4xx other than 429 means the request itself is wrong, and repeating
 * it just spends the endpoint's patience — which on this project is not an
 * abstraction: the machine has already been rate-limited for exactly that.
 */
export function isRetryable(method, status, path = '') {
  // A search is a read: 01.3 section 5 names `POST /api/history/search` beside GET,
  // and convention section 17 says the same in general terms ("reads: GET, search,
  // count"). It is a POST only because its filter does not fit in a query string --
  // nothing about it changes state, and the contract declares it safe to repeat.
  // Every OTHER write stays out, with or without a 429.
  const safe = method === 'GET' || method === 'HEAD'
    || (method === 'POST' && path.split('?')[0] === '/api/history/search');
  if (!safe) return false;
  if (status === 429) return true;
  if (status >= 400 && status < 500) return false;
  return status >= 500 || status === 0;     // 0 = network failure, no response
}

/**
 * Delay before attempt N (1-based), in ms. `Retry-After` WINS over any computed
 * value — the server knows when it will be ready and we do not. Otherwise
 * exponential with jitter, so several tabs do not return in lockstep.
 *
 * `rand` is injectable purely so the jitter can be tested.
 *
 * `retryAfterSeconds` must come from the parser of the same name, never from
 * `Number(header)`: the header may be an HTTP-date, and `Number` turns that into
 * NaN, which lands here as "no header" and backs off in half a second while the
 * server asked for five minutes.
 */
export function retryDelay(attempt, retryAfterSeconds = null, rand = Math.random) {
  if (retryAfterSeconds != null && retryAfterSeconds >= 0) return retryAfterSeconds * 1000;
  const base = Math.min(500 * 2 ** (attempt - 1), 8000);
  return Math.round(base * (0.8 + rand() * 0.4));        // +-20 %
}

/**
 * The time strip's tooltip: `time elapsed 61% · 4d 07h of 7d` (01.1 §2.2 line 128).
 *
 * The page showed `time elapsed 61%` and stopped there. The percentage alone does not
 * say what it is a percentage OF, and the whole point of the strip is the comparison
 * between two rates -- a share without its window is half a sentence.
 *
 * When the forecast says the limit will not last, the spec appends the second half:
 * `· at the current rate the limit runs out at 99% of the window`.
 */
/**
 * Where in its window a limit runs out, as a percentage of the window -- or null when
 * the forecast does not say it will.
 *
 * 01.1 §2.2 gives the formula: `(runs_out_at − window_start) / window`. Both the
 * hatching and the tooltip need it, and computing it twice is how the two would come
 * to disagree about the same instant.
 *
 * null rather than 0 when there is no forecast: "does not run out" and "runs out at
 * the very start" are opposite answers.
 */
export function runsOutShare(limit) {
  const fc = limit && limit.forecast;
  if (!fc || !fc.runs_out_at) return null;

  // THE SAME RULER AS THE FILL. `elapsedShare` derives the window from `kind` --
  // five hours for a session, seven days otherwise, 01.1 §2.6 -- and the first
  // version of this function read `window_sec` from the payload instead. Two
  // measurements of one strip against two different windows: the fill would say 98%
  // and the hatch 93% for the same instant, and the picture would be quietly wrong
  // rather than visibly broken.
  //
  // Found by the hatching's own test, on data where the two sources disagreed.
  const win = windowMs(limit.kind) / 1000;
  if (!Number.isFinite(win) || win <= 0) return null;
  const at = Date.parse(fc.runs_out_at);
  const reset = Date.parse(limit.resets_at);
  if (Number.isNaN(at) || Number.isNaN(reset)) return null;
  const startOfWindow = reset - win * 1000;
  return ((at - startOfWindow) / (win * 1000)) * 100;
}

/**
 * The colour of the forecast's TIME (owner, 2026-10-06): how far into its window the
 * limit lasts. Runs out at 95% of the window or later -- 'ok' (it practically reaches
 * the reset); from 80% -- 'warning'; earlier -- 'critical'. null when the forecast
 * names no run-out moment: there is no time to colour.
 */
export function runsOutTone(limit) {
  const share = runsOutShare(limit);
  return share == null ? null : toneOfShare(share);
}

function toneOfShare(share) {
  if (share >= 95) return 'ok';
  if (share >= 80) return 'warning';
  return 'critical';
}

/**
 * Where the time strip's hatching ends (owner, 2026-10-06): how much of its window
 * the limit lasts at the current pace, and its colour by the same edges as the
 * forecast's time. A forecast that does not run out lasts the whole window -- hatched
 * to the end, green; no forecast at all -- null, no hatch: "lasts" and "unknown" are
 * not one answer.
 */
export function forecastReach(limit) {
  const fc = limit && limit.forecast;
  if (!fc) return null;
  if (!fc.runs_out_at) return { share: 100, tone: 'ok' };
  const share = runsOutShare(limit);
  if (share == null) return null;
  const clamped = Math.max(0, Math.min(100, share));
  return { share: clamped, tone: toneOfShare(share) };
}

export function stripTooltip(limit, elapsedPct) {
  const head = `time elapsed ${elapsedPct}%`;
  const win = Number(limit && limit.window_sec);
  if (!Number.isFinite(win) || win <= 0) return head;

  // FROM THE DATA, NOT FROM THE ROUNDED PERCENTAGE. `seconds_left` is exact;
  // recomputing the elapsed time out of a percentage that has already been rounded to
  // a whole number loses up to half a per cent, which at a seven-day window is an
  // hour. The spec's own example is `4d 07h of 7d` at 61%, and going back through the
  // percentage gives `4d 06h` -- a number nobody can reconcile with the clock.
  const left = wireNumber(limit.seconds_left);
  const spent = left != null && left >= 0 && left <= win
    ? win - left
    : Math.round(win * (elapsedPct / 100));
  const body = `${head} · ${formatDuration(spent * 1000)} of ${formatDuration(win * 1000)}`;

  const share = runsOutShare(limit);
  if (share == null) return body;
  return `${body} · at the current rate the limit runs out at ${Math.round(share)}% of the window`;
}

/**
 * The percentage's tooltip. `forecast later` when there is no
 * forecast yet (01.1 §2.7 line 218) -- the page had no tooltip on the number at all,
 * so a reader saw a bare percentage and no hint that a forecast was coming.
 */
export function percentTooltip(limit) {
  const fc = limit && limit.forecast;
  if (fc) return `${Math.round(wireNumber(limit.percent) ?? 0)}% used`;
  return 'forecast later';
}

/**
 * The forecast caption's tooltip (01.1 §2.4 line 153): the rate the estimate rests on,
 * spelled out, because the caption itself is short by design.
 */
export function forecastTooltip(fc) {
  if (!fc) return '';
  const rate = wireNumber(fc.rate_per_hour);
  const basis = fc.basis === 'working_hours' ? 'working-hours' : 'clock';
  const mins = wireNumber(fc.sample_minutes);
  const parts = [];
  if (rate != null) parts.push(`at the current ${basis} rate of ${rate}%/h`);
  if (fc.percent_at_reset != null) {
    parts.push(`the limit reaches ${Math.round(wireNumber(fc.percent_at_reset) ?? 0)}% by the reset`);
  }
  if (mins != null) parts.push(`from ${formatDuration(mins * 60000)} of history`);
  return parts.join(' · ');
}

export const MAX_RETRIES = 3;

/** No `Retry-After` we can read means a full minute: the floor the backend enforces. */
export const REFUSAL_DEFAULT_SEC = 60;
/** And a ceiling, so one absurd header cannot disable the button for the session. */
export const REFUSAL_MAX_SEC = 3600;

/**
 * `Retry-After` in seconds, or null when there is nothing readable to obey.
 *
 * THE ONE PLACE THE HEADER IS READ. It has two legal forms (RFC 9110 10.2.3):
 * delay-seconds, or an HTTP-date. Anywhere that reads only one of them silently
 * ignores the server half the time.
 *
 * Measured 2026-09-08, before this function existed as a shared door: the GET path
 * did `Number(header)`, which is NaN for a date, and fell through to exponential
 * backoff -- 500 ms. The button path parsed the date properly -- 300 000 ms. The same
 * header, a 600-fold difference, and the short one is the server being ignored
 * rather than obeyed. probes/hunt-conventions-retry-after/measure.mjs is that
 * measurement, and it stays runnable.
 *
 * Returns null rather than a default, so each caller states its own fallback: the
 * button waits a minute, a GET backs off exponentially. Those are different
 * policies and they should be visible as such, but they must read the SAME header.
 */
export function retryAfterSeconds(header, nowMs = Date.now()) {
  const raw = (header ?? '').toString().trim();
  if (raw === '') return null;

  // delay-seconds: the grammar is digits only, so "12abc" is not 12 and "-5" is not
  // a delay. Zero is legal and means "ready now" -- an answer, not an absence.
  if (/^\d+$/.test(raw)) return Math.min(Number(raw), REFUSAL_MAX_SEC);

  // An HTTP-date is a DEADLINE, so report the honest distance to it and let each
  // caller decide. A deadline already past comes back NEGATIVE rather than zero,
  // because the two are not the same answer: an explicit `Retry-After: 0` is the
  // server saying it is ready, while a stale date is a header that arrived late and
  // says nothing reliable about now. Collapsing them made the button obey a
  // half-hour-old date as though the server had just cleared it.
  const at = Date.parse(raw);
  if (!Number.isNaN(at)) {
    const sec = Math.ceil((at - nowMs) / 1000);
    return sec <= 0 ? sec : Math.min(sec, REFUSAL_MAX_SEC);
  }
  return null;
}

/**
 * Seconds the "refresh" button stays blocked after a reply, 0 for "not blocked".
 *
 * Only a 429 blocks it. The header is read by `retryAfterSeconds` -- this function
 * only decides the POLICY: anything unreadable, and anything that says "now", still
 * waits the default, because the 429 itself stands. Falling back to zero is what the
 * inline version did, via NaN, and it turned the one case it could not parse into no
 * wait at all.
 */
export function refuseFor(status, header, nowMs = Date.now()) {
  if (status !== 429) return 0;
  const sec = retryAfterSeconds(header, nowMs);
  // UNREADABLE and ZERO are different answers and must stay different. Null means
  // the server said nothing we can act on, so the default minute applies. Zero means
  // the server said "ready now" -- an explicit `Retry-After: 0`, or a date already
  // past -- and obeying it is obeying the server. Folding the two together is what
  // this refactor did for about four minutes, and test-format.mjs said so.
  if (sec === null) return REFUSAL_DEFAULT_SEC;
  // A deadline already past: the 429 itself still stands, so wait the default
  // rather than nothing. An explicit zero is different and passes straight through.
  if (sec < 0) return REFUSAL_DEFAULT_SEC;
  return Math.min(sec, REFUSAL_MAX_SEC);
}

/**
 * The poll interval, read off a snapshot: `next_poll_at - fetched_at`, in seconds.
 *
 * 01.3 sec.3.3 has NO `interval_sec` in the snapshot; the page read one anyway, from a
 * fixture that had it, and against the real server said "polling paused" while the
 * rounds ran (found on the owner's stand, 2026-10-02). The two moments ARE in the
 * contract, and their difference is the interval. Null when either is missing or the
 * difference is not positive -- "paused" is then the honest word.
 */
export function intervalOf(snap) {
  if (!snap || !snap.fetched_at || !snap.next_poll_at) return null;
  const s = Math.round((Date.parse(snap.next_poll_at) - Date.parse(snap.fetched_at)) / 1000);
  return Number.isFinite(s) && s > 0 ? s : null;
}

/**
 * The right half of the footer (01.1 sec.1.2): `polling every 300 s . next 19:52`.
 *
 * The interval says how often; `next_poll_at` says WHEN, which is the half a person
 * waiting for a number actually wants. Absent or unreadable, the clause is dropped
 * rather than guessed -- `next NaN` is worse than no promise at all.
 */
export function footerRight(intervalSec, nextPollAt) {
  if (!intervalSec) return 'polling paused';
  const head = `polling every ${intervalSec} s`;
  if (!nextPollAt) return head;
  const at = new Date(nextPollAt);
  if (Number.isNaN(at.getTime())) return head;
  return `${head} \u00b7 next ${captionTime(at)}`;
}

/**
 * The legend, built from what is actually DRAWN rather than from the config
 * (01.1 sec.1.2: the hatch half only when the forecast is on). A legend explaining a
 * mark that is not on screen teaches the reader to distrust the other half of it.
 */
export function legendText({ timeBar, forecast }) {
  const parts = [];
  if (timeBar) parts.push('thin line = share of the window elapsed');
  if (forecast) parts.push('hatched = forecast at reset (working hours only)');
  return parts.join(' \u00b7 ');
}

/**
 * Logins and the directories holding them, counted DISTINCTLY (01.1 sec.1.2).
 *
 * A sum over accounts double-counts a parent folder that holds several logins, and
 * such a folder is not hypothetical: `POST /api/folders/probe` exists to report the
 * logins found inside one. The fixture happens to have no sharing, so a sum passes
 * there and misreports the moment somebody points the tool at their real folder.
 */
export function footerCounts(accounts) {
  const n = accounts.length;
  const dirs = new Set();
  for (const a of accounts) for (const d of a.dirs || []) dirs.add(d.id || d.path || String(d));
  const k = dirs.size;
  return `${n} login${n === 1 ? '' : 's'} in ${k} director${k === 1 ? 'y' : 'ies'}`;
}

// ------------------------------------------------------- account order (§4) --

/**
 * The `PUT /api/config` that saves an account order (01.3 sec.3.8).
 *
 * `If-Match` is not optional. The endpoint answers 428 without it, which is the safe
 * failure: two tabs dragging cards at once must not silently overwrite each other,
 * and a page that cannot name the version it edited has no business writing. When
 * the GET carried no ETag the header is omitted deliberately -- the 428 that follows
 * is the correct outcome, not a bug to paper over with a blind write.
 *
 * A PARTIAL tree: only `ui.accounts_order`. Sending the whole config back would make
 * every save a chance to overwrite a setting somebody changed in another tab.
 */
export function configPut(etag, body) {
  return {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(etag ? { 'if-match': etag } : {}),
    },
    body: JSON.stringify(body),
  };
}

/** The order save is one such PUT with a body of exactly one branch. */
export function orderRequest(etag, emails) {
  return configPut(etag, { ui: { accounts_order: emails } });
}

/**
 * Move item `from` to index `to`, returning a NEW array (01.1 §4.1).
 *
 * A copy rather than a splice in place, because the caller keeps the old array to
 * roll back to when the server refuses the new order — and an in-place move would
 * have destroyed exactly the thing the rollback needs.
 */
export function moveTo(list, from, to) {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const clamped = clamp(to, 0, out.length - 1);
  const [item] = out.splice(from, 1);
  out.splice(clamped, 0, item);
  return out;
}

/**
 * The key an account is ordered and hidden by (01.3 sec.3.8), lowered: its e-mail, or
 * `kimi:<name>` for Kimi Code -- the server's `AccountView @order_key`. A Kimi account
 * has no e-mail; keyed by it, the page saved its position ("?2") into the order, and
 * after a reload the account lost its place. "" for an account with neither.
 */
export function accountKey(acc) {
  if (acc && acc.email) return String(acc.email).toLowerCase();
  if (acc && (acc.provider === 'kimi' || acc.provider === 'codex' || acc.provider === 'zcode' || acc.provider === 'qoder') && acc.display_name) {
    return `${acc.provider}:${acc.display_name}`.toLowerCase();
  }
  return '';
}

/**
 * Accounts in the configured order (01.1 §4.2): e-mails listed in
 * `ui.accounts_order` first and in that order, everything else after, in the order
 * it was discovered. The key is the e-mail, lowercased — one account may sit in
 * several directories, and the config names it once.
 *
 * The backend already orders `accounts[]` this way (01.3 §3.3), so this exists for
 * the moment BETWEEN a drag and the server's answer: the page shows the new order at
 * once and the next snapshot confirms it. Without it a dropped card would jump back
 * for a second and then settle, which reads as a bug even when it is not.
 */
export function applyOrder(accounts, order) {
  if (!order || !order.length) return [...accounts];
  const rank = new Map(order.map((e, i) => [String(e).toLowerCase(), i]));
  const at = (a) => {
    const r = rank.get(accountKey(a));
    return r == null ? order.length : r;
  };
  // Index as the tiebreaker keeps it a STABLE sort even where the engine's is not,
  // so unlisted accounts stay in discovery order rather than shuffling per poll.
  return accounts
    .map((a, i) => [a, i])
    .sort((x, y) => at(x[0]) - at(y[0]) || x[1] - y[1])
    .map(([a]) => a);
}

/**
 * Which slot a pointer at `y` is over, given the cards' vertical extents (01.1 §4.1
 * draws the drop line between cards). `rects` are `{top, bottom}` in the same
 * coordinate space as `y`, in DOM order.
 *
 * The midpoint is the boundary: above it the card lands before, below it after. Any
 * other rule makes the drop line flicker when the pointer hovers an edge.
 */
export function dropIndexFor(rects, y) {
  for (let i = 0; i < rects.length; i++) {
    if (y < (rects[i].top + rects[i].bottom) / 2) return i;
  }
  return rects.length;
}

/**
 * The index the dragged card ends up at, given the SLOT the drop line sits in.
 *
 * These differ by one whenever the card moves down, because removing it first
 * shifts every later slot up. Getting this wrong moves a card one place short and
 * looks like the drag "not quite working" — the classic off-by-one of every
 * reorder list, which is why it is a named function with a test rather than an
 * expression inside an event handler.
 */
export function landingIndex(fromIndex, slot) {
  return slot > fromIndex ? slot - 1 : slot;
}
