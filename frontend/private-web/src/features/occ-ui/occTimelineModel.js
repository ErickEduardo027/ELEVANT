// The geometry and the words of the stand band (OccTimeline): where a visit falls in the time window, the full hours of
// the station on its axis, and the name a bar is read out with. Pure: the window and `now` come from the caller.
import { formatClock, toInstantMs } from './occTime';
import { SIGNALS } from './statusVocabulary';

/** The states of a visit on the band: planned, the aircraft on its stand, or already gone. */
export const TIMELINE_BAR_STATES = Object.freeze(['planned', 'onStand', 'departed']);

/**
 * The signals a conflict can carry (contratos 2.4, overlays on any state): `attention`, the amber triangle («Sin
 * agente que la cubra», «Pasó su hora de salida»), and `urgent`, the red octagon («Otra aeronave llega a esta
 * posición»). A plain notice is not a conflict.
 */
export const TIMELINE_CONFLICT_SIGNALS = Object.freeze(['attention', 'urgent']);

const TIME_KINDS = Object.freeze(['actual', 'estimated', 'scheduled']);
const MINUTE_MS = 60_000;
const QUARTER_MS = 15 * MINUTE_MS;
const minuteFormats = new Map();
const hourFormats = new Map();
const HOUR_MS = 60 * MINUTE_MS;
/** The room an hour's number needs on the axis, in CSS pixels («14:00» in the mono face, with its gap). */
export const AXIS_LABEL_PX = 44;
// The steps the axis may write its hours at: every hour, or every 2, 3, 4 or 6 hours of the station.
const AXIS_STEPS_H = Object.freeze([1, 2, 3, 4, 6]);

// The window as two numbers, or null when it is not a window.
function windowOf(windowStart, windowEnd) {
  const start = toInstantMs(windowStart);
  const end = toInstantMs(windowEnd);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

/** Where `at` falls in the window, from 0 at its start to 1 at its end, held to that range; NaN if anything is invalid. */
export function timeToFraction(at, windowStart, windowEnd) {
  const window = windowOf(windowStart, windowEnd);
  const ms = toInstantMs(at);
  if (window === null || !Number.isFinite(ms)) return Number.NaN;
  return Math.min(1, Math.max(0, (ms - window.start) / (window.end - window.start)));
}

/**
 * Where a visit's bar goes in the window: `{ left, width }` as fractions of the window, plus what was cut. A missing
 * (or unreadable) `startAt` leaves the bar open from the window's start (`openStart`), a missing `endAt` open to its
 * end (`openEnd`); a bar that began before the window is `clippedStart`, one that ends after it `clippedEnd`. `null`
 * for a bar wholly outside the window, one that ends before it starts, or an invalid window.
 */
export function barGeometry(bar, windowStart, windowEnd) {
  const window = windowOf(windowStart, windowEnd);
  if (window === null) return null;
  const startMs = toInstantMs(bar?.startAt);
  const endMs = toInstantMs(bar?.endAt);
  const openStart = !Number.isFinite(startMs);
  const openEnd = !Number.isFinite(endMs);
  const start = openStart ? window.start : startMs;
  const end = openEnd ? window.end : endMs;
  if (end < start || end <= window.start || start >= window.end) return null;
  const span = window.end - window.start;
  const from = Math.max(start, window.start);
  return {
    left: (from - window.start) / span, width: (Math.min(end, window.end) - from) / span, openStart, openEnd,
    clippedStart: !openStart && start < window.start,
    clippedEnd: !openEnd && end > window.end,
  };
}

// The minute of the hour in `timeZone`: 0 on a full hour of the station, whatever its offset from UTC.
function minuteInZone(ms, timeZone) {
  const key = timeZone ?? '';
  let format = minuteFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { minute: 'numeric', timeZone });
    minuteFormats.set(key, format);
  }
  return Number(format.format(ms));
}

// The hour of the day in `timeZone`, 0 to 23.
function hourInZone(ms, timeZone) {
  const key = timeZone ?? '';
  let format = hourFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone });
    hourFormats.set(key, format);
  }
  return Number(format.format(ms)) % 24;
}

/**
 * The full hours of the station inside the window, for the band's axis: `[{ at, fraction, label, hour }]`, with `at` in
 * milliseconds, `label` «14:00» and `hour` the station's hour of the day (14). Every time zone in use sits a whole number of quarter hours from UTC, so the
 * quarter hours of the window are enough to find its full local hours, also across midnight and a change of offset.
 */
export function hourTicks(windowStart, windowEnd, timeZone, locale) {
  const window = windowOf(windowStart, windowEnd);
  if (window === null) return [];
  const ticks = [];
  for (let at = Math.ceil(window.start / QUARTER_MS) * QUARTER_MS; at <= window.end; at += QUARTER_MS) {
    if (minuteInZone(at, timeZone) !== 0) continue;
    ticks.push({
      at, fraction: (at - window.start) / (window.end - window.start), label: formatClock(at, locale, timeZone),
      hour: hourInZone(at, timeZone),
    });
  }
  return ticks;
}

/**
 * Every how many hours the axis writes its numbers on an axis `widthPx` wide (PAN-09 and POS-06, 29 November 2026): the
 * smallest of 1, 2, 3, 4 and 6 h that gives each number AXIS_LABEL_PX, so a 24 h TAF in a narrow panel and the stand
 * band of a laptop do not run their hours into each other. 1 without a width (the first render, or a test without
 * layout); 6 when even that does not fit.
 */
export function axisLabelStep(windowStart, windowEnd, widthPx) {
  const window = windowOf(windowStart, windowEnd);
  if (window === null || !(widthPx > 0)) return 1;
  const hourPx = widthPx * (HOUR_MS / (window.end - window.start));
  return AXIS_STEPS_H.find(step => step * hourPx >= AXIS_LABEL_PX) ?? AXIS_STEPS_H.at(-1);
}

// Where an hour's number sits on the axis, in pixels: centred on its line, but starting at a line by the left edge and
// ending at one by the right edge (OccTimeline's tickPlacement).
function labelExtent(fraction, widthPx) {
  const at = fraction * widthPx;
  if (fraction < 0.04) return [at, at + AXIS_LABEL_PX];
  if (fraction > 0.96) return [at - AXIS_LABEL_PX, at];
  return [at - AXIS_LABEL_PX / 2, at + AXIS_LABEL_PX / 2];
}

/**
 * Which hour lines of the axis write their number: `ticks` (hourTicks) each with `labelled`. Only the hours on the step
 * (axisLabelStep) keep it, and none whose number would fall under the «ahora» chip: the chip is `nowChipPx` wide at
 * `nowFraction`, to the left of its line past the middle of the axis and to its right before. The lines themselves
 * stay at every hour. Without a width every hour is labelled.
 */
export function axisLabels(ticks, { windowStart, windowEnd, widthPx, nowFraction = null, nowChipPx = 0 } = {}) {
  const step = axisLabelStep(windowStart, windowEnd, widthPx);
  const measured = widthPx > 0;
  return ticks.map(tick => {
    let labelled = tick.hour % step === 0;
    if (labelled && measured && Number.isFinite(nowFraction)) {
      const [left, right] = labelExtent(tick.fraction, widthPx);
      const now = nowFraction * widthPx;
      const [from, to] = nowFraction > 0.5 ? [now - nowChipPx, now] : [now, now + nowChipPx];
      labelled = right <= from || left >= to;
    }
    return { ...tick, labelled };
  });
}

/**
 * The signal a bar's conflict carries: `null` for a bar without a conflict, `attention` when the conflict names no
 * signal, else its own. An unknown signal throws, so a typo in the console's model never draws a silent conflict.
 */
export function timelineConflictSignal(bar) {
  if (!bar?.conflict) return null;
  const signal = bar.conflict.signal ?? 'attention';
  if (!TIMELINE_CONFLICT_SIGNALS.includes(signal)) throw new RangeError(`Unknown OCC timeline conflict signal: ${String(signal)}`);
  return signal;
}

// «Urgente: Otra aeronave llega a esta posición»: the word of the signal, then the conflict's own words, if any.
function conflictWords(bar, language) {
  const signal = timelineConflictSignal(bar);
  if (signal === null) return '';
  const word = SIGNALS[signal][language];
  const reason = bar.conflict.label;
  return typeof reason === 'string' && reason.length > 0 ? `${word}: ${reason}` : word;
}

// «AA904 a AA905», or the one flight there is.
function flightsOf(bar, t) {
  const { arrivalFlight, departureFlight } = bar;
  if (arrivalFlight && departureFlight) return t('timeline.flights', { arrival: arrivalFlight, departure: departureFlight });
  return arrivalFlight || departureFlight || '';
}

// «llega 14:40 estimada»: the time with the word of its kind, the words of the flight strip. A kind it does not know
// is left out rather than read as a key.
function endWords(key, at, kind, { t, locale, timeZone }) {
  const kindWord = TIME_KINDS.includes(kind) ? t(`flightStrip.timeKind.${kind}`) : '';
  return t(key, { time: formatClock(at, locale, timeZone), kind: kindWord }).trim();
}

/**
 * How a bar of the band is read out: «AA904 a AA905, posición A5, llega 14:40 estimada, sale 15:35 programada, en
 * operación». An open end says «sin llegada» or «sin salida»; a visit in operation says so, any other says its state
 * («planificada», «en posición», «salió»); then «demo» and «posición estimada» when they apply, and a conflict last, the
 * word of its signal before its own words («Urgente: Otra aeronave llega a esta posición»).
 * `row.label` is the stand code; `t` translates occUiMessages and `language` (`es` by default) picks the signal's word.
 * An unknown state or conflict signal throws.
 */
export function timelineBarName(bar, row, { t, language = 'es', locale, timeZone = 'UTC' }) {
  if (!TIMELINE_BAR_STATES.includes(bar?.state)) throw new RangeError(`Unknown OCC timeline bar state: ${String(bar?.state)}`);
  const words = { t, locale, timeZone };
  const parts = [
    flightsOf(bar, t),
    t('timeline.stand', { code: row?.label ?? '' }),
    Number.isFinite(toInstantMs(bar.startAt))
      ? endWords('timeline.arrives', bar.startAt, bar.startKind, words) : t('timeline.noArrival'),
    Number.isFinite(toInstantMs(bar.endAt))
      ? endWords('timeline.departs', bar.endAt, bar.endKind, words) : t('timeline.noDeparture'),
    bar.inOperation ? t('timeline.inOperation') : t(`timeline.state.${bar.state}`),
    bar.demo ? t('timeline.demo') : '',
    bar.estimated ? t('timeline.estimated') : '',
    conflictWords(bar, language),
  ];
  return parts.filter(part => typeof part === 'string' && part.length > 0).join(', ');
}
