'use client';

import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from '../../../i18n/LanguageScope';
import { BUSINESS_TIME_ZONE } from '../../../services/businessDay';
import { buildMilestonePhases } from '../../occ-ui/milestonePhases';
import OccMilestoneStrip from '../../occ-ui/OccMilestoneStrip';
import OccPlate from '../../occ-ui/OccPlate';
import OccStandSwatch from '../../occ-ui/OccStandSwatch';
import { TAGS } from '../../occ-ui/statusVocabulary';
import { PUJ_ARP } from '../core/cameraPresets';
import { useOccMap } from '../core/OccMapContext';
import { ORBIT_VIEW_NAMES } from '../kinematics/orbitCamera';
import { mapMessages } from '../mapMessages';
import { arrivalOf, flightFacts, operationFacts } from './followPanelModel';

// The panel of «Seguir en 3D» (CN-30): in the right slot of the map while its camera orbits the followed aircraft
// (core/OccMap.jsx), collapsible. occ-map.css places it (.occ-map-follow-panel, M1): left of the map's control column,
// inside the top and bottom insets, so it covers neither the zoom group nor the rail and the rail's menus open over it;
// on a narrow map a sheet along the bottom, still left of the column. It is never measured into the stage insets: folded,
// its pill would feed the inset it is placed by. SEG-03 (QA-SEGUIR3D, 2026-11-29): open, it tells the map where it sits
// (`follow.three.setPanel`, panelRoomOf) and only the orbit's camera leaves it room, so the followed aircraft sits in the
// middle of the area left in sight and never under it; MON-07 (2026-12-01): folded, it still tells where its header
// sits (`folded: true`), so the orbit keeps the aircraft out from under the header too. It shows:
// - the camera: the six views («Muy cerca», M4, flies in close behind the tail), turn / tilt / zoom in steps or held,
//   «Restablecer cámara» (MON-16: not the rail's «Restablecer vista», which frames the screen's view), «Girar
//   automáticamente» and «Dejar de seguir» (Esc does the same; a drag on the map orbits, the wheel zooms);
// - the flight: the identity, the route, the instruments (altitude, speed, vertical rate, heading), the squawk, how far
//   from Punta Cana and when it arrives, and its phase, read four times a second from the map's own frames
//   (ANTICONGELAMIENTO-3D, 2026-11-29: the map hands them over at that rate, never a render per frame);
// - the operation of an ELEVANT flight from its map flight row (code, state, stand, the times of its leg, the delay, the
//   milestones by phase) and what the page adds of it (`operational(flight)`: `{ agents, services, notes }`, the names
//   of its assigned agents and services and notes of it, or a node). Other traffic shows the
//   flight alone.
// The content is this component's; `className` adds to where it sits.
// QA-SEGUIR3D (2026-11-29): a reading in words («En tierra», «On ground») is set smaller and never cut (SEG-09); an
// aircraft whose position is estimated from the schedule (`quality: 'estimated'`, MON-13) says so under its route, with
// the dashed swatch and the sentence of the data block, and marks every reading taken from that position «est.» in a
// dashed tile, never as a live reading.
// ANTICONGELAMIENTO-3D (2026-11-29): while the map's 3D watchdog holds the quality lower to keep it fluid
// (`view3d.qualityReduced`), the camera section says so in one line with «Restaurar» (`view3d.restoreQuality`).

const finite = value => typeof value === 'number' && Number.isFinite(value);
const noSubscription = () => () => {};
const nothing = () => null;
const HOLD_AFTER_MS = 320;

const BUTTON = 'flex min-h-10 min-w-10 items-center justify-center rounded border border-occ-line bg-occ-panel px-2 text-sm font-semibold text-occ-text hover:bg-occ-panel-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-occ-accent';
const BUTTON_ON = 'flex min-h-10 min-w-10 items-center justify-center rounded border border-occ-accent bg-occ-accent-soft px-2 text-sm font-semibold text-occ-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-occ-accent';

function Icon({ d, title = null }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden={title === null} focusable="false" className="h-4 w-4">
      <path d={d} style={{ fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }} />
    </svg>
  );
}

const ICONS = Object.freeze({
  rotateLeft: 'M7 5 L3 8 L7 11 M3.5 8 H11 a5 5 0 0 1 0 10 H8',
  rotateRight: 'M13 5 L17 8 L13 11 M16.5 8 H9 a5 5 0 0 0 0 10 H12',
  tiltUp: 'M10 15 V4 M5.5 8.5 L10 4 L14.5 8.5',
  tiltDown: 'M10 5 V16 M5.5 11.5 L10 16 L14.5 11.5',
  zoomIn: 'M10 4 V16 M4 10 H16',
  zoomOut: 'M4 10 H16',
  collapse: 'M6 8 L10 12 L14 8',
  expand: 'M6 12 L10 8 L14 12',
});

/**
 * Where the panel `element` sits in its map (the closest `.occ-map`), as OccMap's setFollowPanel takes it: `{ fromRight,
 * fromBottom, width, height }` in px, from the map's right edge to the panel's left edge and from the map's bottom edge
 * to its top; null outside a map or without a size.
 */
export function panelRoomOf(element) {
  const root = element?.closest?.('.occ-map') ?? null;
  if (!root) return null;
  const map = root.getBoundingClientRect();
  const panel = element.getBoundingClientRect();
  if (!(map.width > 0 && map.height > 0 && panel.width > 0 && panel.height > 0)) return null;
  return { fromRight: map.right - panel.left, fromBottom: map.bottom - panel.top, width: panel.width,
    height: panel.height };
}

/** A button that steps once on a click and, held, keeps turning (`hold(sign)` and `hold(0)`); a key steps once. */
function HoldButton({ label, icon, onStep, onHold }) {
  const timer = useRef(null);
  const held = useRef(false);
  const release = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (held.current) onHold(0);
    held.current = false;
  };
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={BUTTON}
      onPointerDown={event => {
        if (event.button !== 0) return;
        onStep();
        timer.current = setTimeout(() => {
          held.current = true;
          onHold(1);
        }, HOLD_AFTER_MS);
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      // A click from the keyboard (Enter, Space) steps once; one from the pointer already stepped on its press.
      onClick={event => {
        if (event.detail === 0) onStep();
      }}
    >
      <Icon d={icon} />
    </button>
  );
}

/**
 * One instrument: its name and its reading, the reading large; a reading in words (`words`) smaller and whole, and an
 * estimated one (`estimated`, the vocabulary's «est.») in a dashed tile with the mark after its name.
 */
function Reading({ label, value, unit = null, words = false, estimated = null }) {
  return (
    <div data-estimated={estimated ? 'true' : undefined}
      className={`min-w-0 rounded border border-occ-line bg-occ-canvas px-2 py-1.5${estimated ? ' border-dashed' : ''}`}>
      <dt className="flex items-baseline gap-1 text-xs text-occ-muted">
        <span className="truncate">{label}</span>
        {estimated && <span data-occ-tag="estimated" className="shrink-0 font-semibold text-occ-text">{estimated}</span>}
      </dt>
      <dd className={`mt-0.5 flex items-baseline gap-1 font-mono font-semibold text-occ-text ${words
        ? 'text-sm leading-6' : 'text-lg leading-6'}`}>
        <span className={words ? 'break-words' : 'truncate'}>{value ?? '—'}</span>
        {unit !== null && value !== null && <span className="text-xs font-normal text-occ-muted">{unit}</span>}
      </dd>
    </div>
  );
}

function Fact({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-occ-line py-1 last:border-b-0">
      <dt className="shrink-0 text-occ-muted">{label}</dt>
      <dd className="min-w-0 text-right text-occ-text">{children ?? '—'}</dd>
    </div>
  );
}

// MON-10 (2026-11-28): the vertical speed in the number format of the other readings, its sign always shown but at 0.
const signed = (value, locale) => new Intl.NumberFormat(locale, { signDisplay: 'exceptZero' }).format(value);

/**
 * The panel; nothing while the map does not follow in 3D. `flights` are the screen's map flight rows (the followed
 * flight's row is found by its key), `stationCode` the station's code (PUJ by default), `operational` what the page adds
 * of an ELEVANT flight's operation (a node, or a function of its row), `className` classes added to its own.
 */
export default function Follow3dPanel({ flights = null, stationCode = 'PUJ', operational = null, className = '' }) {
  const { follow, view3d } = useOccMap();
  const three = follow?.three ?? null;
  const { t, language, locale } = useTranslation(mapMessages);
  const [open, setOpen] = useState(true);
  const titleId = useId();
  const store = three?.subject ?? null;
  const subject = useSyncExternalStore(store?.subscribe ?? noSubscription, store?.get ?? nothing, store?.get ?? nothing);
  const panelRef = useRef(null);
  const setPanel = three?.setPanel ?? null;
  const shown = three?.on === true;
  // SEG-03: the panel reports where it sits, again whenever it or the map changes size; folded (MON-07) it reports its
  // header with `folded: true`; gone, nothing.
  useLayoutEffect(() => {
    if (typeof setPanel !== 'function') return undefined;
    const element = panelRef.current;
    if (!shown || !element) {
      setPanel(null);
      return undefined;
    }
    const report = () => {
      const room = panelRoomOf(element);
      setPanel(room && !open ? { ...room, folded: true } : room);
    };
    report();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(report) : null;
    observer?.observe(element);
    const root = element.closest('.occ-map');
    if (root) observer?.observe(root);
    return () => {
      observer?.disconnect();
      setPanel(null);
    };
  }, [setPanel, shown, open]);
  if (!three?.on) return null;
  const item = subject?.item ?? null;
  const rows = Array.isArray(flights) ? flights : (flights?.flights ?? null);
  const flight = item?.flightKey && Array.isArray(rows) ? rows.find(row => row?.flightKey === item.flightKey) ?? null : null;
  const facts = flightFacts(item, flight, { station: { code: stationCode, point: PUJ_ARP } });
  // The instant of the aircraft's picture (its position plus its age): an actual time after it is still to come.
  const nowMs = Number.isFinite(item?.positionAt) ? item.positionAt + (Number.isFinite(item.ageS) ? item.ageS : 0) * 1_000
    : null;
  const operation = operationFacts(flight, item, { locale, language, nowMs });
  const added = typeof operational === 'function' ? (flight ? operational(flight) : null) : operational;
  const isFacts = added !== null && typeof added === 'object' && !('$$typeof' in added)
    && (Array.isArray(added.agents) || Array.isArray(added.notes) || Array.isArray(added.services));
  const agents = isFacts ? (added.agents ?? []).filter(Boolean) : null;
  const services = isFacts && Array.isArray(added.services) ? added.services.filter(Boolean) : null;
  const notes = isFacts ? (added.notes ?? []).filter(Boolean) : [];
  const extra = isFacts ? null : added;
  const identifier = facts?.title ?? '—';
  const views = ORBIT_VIEW_NAMES;

  let altitude = null;
  if (facts?.altitude.ground) altitude = t('follow3d.ground');
  else if (finite(facts?.altitude.ft)) altitude = new Intl.NumberFormat(locale).format(facts.altitude.ft);
  // MON-13: one arrival only. The flight's own estimate (the times line's «Est.») wins over the count from distance and
  // speed, which the panel tells only when the flight has no estimate.
  const arrival = arrivalOf(facts, operation);
  let distance = null;
  let arrivalWords = null;
  if (finite(facts?.distanceNm)) {
    const nm = facts.distanceNm.toFixed(1);
    if (arrival?.kind === 'count') distance = t('follow3d.distanceEta', { nm, min: arrival.min });
    else distance = t('follow3d.distanceOnly', { nm });
    if (arrival?.kind === 'flight') arrivalWords = t('follow3d.arrivalAt', { time: arrival.at });
  }
  let delay = null;
  if (finite(operation?.delayMin)) {
    if (Math.abs(operation.delayMin) < 3) delay = t('follow3d.onTime');
    else if (operation.delayMin > 0) delay = t('follow3d.delayMin', { min: operation.delayMin });
    else delay = t('follow3d.earlyMin', { min: -operation.delayMin });
  }
  // MON-13: the readings of a position estimated from the schedule carry the vocabulary's «est.».
  const estimatedTag = facts?.estimated ? (TAGS.estimated[language] ?? TAGS.estimated.es) : null;
  let view3dNotice = null;
  if (view3d?.follow === 'failed') view3dNotice = 'view3dFailed';
  else if (view3d?.notice === 'paused') view3dNotice = 'view3dPaused';

  return (
    <aside
      ref={panelRef}
      aria-labelledby={titleId}
      data-testid="follow-3d-panel"
      data-follow-view={three.view ?? ''}
      data-open={open ? 'true' : 'false'}
      className={`occ-map-follow-panel pointer-events-auto flex flex-col overflow-hidden rounded-[var(--occ-radius-overlay)] border border-occ-line border-l-2 border-l-occ-accent bg-occ-panel-float text-sm text-occ-text ${className}`.trim()}
    >
      <header className="flex items-center gap-2 border-b border-occ-line px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="sr-only">{t('follow3d.panel', { id: identifier })}</h2>
          <p aria-hidden="true" className="truncate font-mono text-base font-semibold leading-6">{identifier}</p>
          {facts?.subtitle && <p className="truncate text-xs text-occ-muted">{facts.subtitle}</p>}
        </div>
        <button type="button" onClick={three.stop} className={`${BUTTON} border-occ-accent`} aria-keyshortcuts="Escape">
          {t('follow3d.stop')}
        </button>
        <button type="button" aria-expanded={open} aria-label={open ? t('follow3d.collapse') : t('follow3d.expand')}
          title={open ? t('follow3d.collapse') : t('follow3d.expand')} onClick={() => setOpen(value => !value)}
          className={BUTTON}>
          <Icon d={open ? ICONS.collapse : ICONS.expand} />
        </button>
      </header>

      {open && (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2">
          <section aria-label={t('follow3d.camera')} className="space-y-2">
            <div role="radiogroup" aria-label={t('follow3d.camera')} className="grid grid-cols-3 gap-1">
              {views.map(view => (
                <button key={view} type="button" role="radio" aria-checked={three.view === view}
                  onClick={() => three.setView(view)}
                  className={`${three.view === view ? BUTTON_ON : BUTTON} text-xs`}>
                  {t(`follow3d.views.${view}`)}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <HoldButton label={t('follow3d.rotateLeft')} icon={ICONS.rotateLeft} onStep={() => three.rotate(-1)}
                onHold={sign => three.hold('rotate', -sign)} />
              <HoldButton label={t('follow3d.rotateRight')} icon={ICONS.rotateRight} onStep={() => three.rotate(1)}
                onHold={sign => three.hold('rotate', sign)} />
              <HoldButton label={t('follow3d.tiltUp')} icon={ICONS.tiltUp} onStep={() => three.tilt(1)}
                onHold={sign => three.hold('tilt', sign)} />
              <HoldButton label={t('follow3d.tiltDown')} icon={ICONS.tiltDown} onStep={() => three.tilt(-1)}
                onHold={sign => three.hold('tilt', -sign)} />
              <HoldButton label={t('follow3d.zoomIn')} icon={ICONS.zoomIn} onStep={() => three.zoom(1)}
                onHold={sign => three.hold('zoom', sign)} />
              <HoldButton label={t('follow3d.zoomOut')} icon={ICONS.zoomOut} onStep={() => three.zoom(-1)}
                onHold={sign => three.hold('zoom', -sign)} />
            </div>
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={three.reset} className={`${BUTTON} text-xs`}>{t('follow3d.reset')}</button>
              <button type="button" aria-pressed={three.auto} onClick={() => three.setAuto(!three.auto)}
                className={`${three.auto ? BUTTON_ON : BUTTON} text-xs`}>{t('follow3d.auto')}</button>
            </div>
            <p className="text-xs text-occ-muted">{t('follow3d.gestures')}</p>
            {view3dNotice !== null && (
              <p role="status" data-follow-3d-notice={view3dNotice} className="text-xs font-semibold text-occ-warn">
                {t(`follow3d.${view3dNotice}`)}
              </p>
            )}
            {view3d?.qualityReduced === true && (
              <div role="status" data-follow-3d-quality="reduced"
                className="flex items-center justify-between gap-2 text-xs text-occ-muted">
                <span>{t('follow3d.qualityReduced')}</span>
                <button type="button" onClick={view3d.restoreQuality} className={`${BUTTON} shrink-0 text-xs`}>
                  {t('follow3d.restoreQuality')}
                </button>
              </div>
            )}
          </section>

          {facts !== null && (
            <section aria-label={t('follow3d.flight')} className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {facts.type && <OccPlate kind="code">{facts.type}</OccPlate>}
                {facts.registration && <OccPlate kind="registration">{facts.registration}</OccPlate>}
                {(facts.from || facts.to) && (
                  <span className="font-mono text-sm font-semibold">{`${facts.from ?? '—'} – ${facts.to ?? '—'}`}</span>
                )}
                <span data-follow-phase={facts.phase} className="ml-auto text-xs font-semibold text-occ-accent">
                  {t(`follow3d.phases.${facts.phase}`)}
                </span>
              </div>
              {estimatedTag && (
                <p data-follow-source="estimated" className="flex items-start gap-1.5 text-xs text-occ-text">
                  <OccStandSwatch tag="estimated" />
                  <span>{TAGS.estimated.description[language] ?? TAGS.estimated.description.es}</span>
                </p>
              )}
              <dl className="grid grid-cols-2 gap-1">
                <Reading label={t('follow3d.altitude')} value={altitude} unit={facts.altitude.ground ? null : 'ft'}
                  words={facts.altitude.ground} estimated={estimatedTag} />
                <Reading label={t('follow3d.speed')} value={facts.speedKt} unit="kt" estimated={estimatedTag} />
                <Reading label={t('follow3d.vertical')}
                  value={finite(facts.verticalFpm) ? signed(facts.verticalFpm, locale) : null}
                  unit="ft/min" estimated={estimatedTag} />
                <Reading label={t('follow3d.heading')}
                  value={finite(facts.headingDeg) ? `${String(facts.headingDeg).padStart(3, '0')}°` : null}
                  estimated={estimatedTag} />
              </dl>
              <dl>
                {facts.airline && <Fact label={t('follow3d.airline')}>{facts.airline}</Fact>}
                {facts.squawk && <Fact label={t('follow3d.squawk')}><span className="font-mono">{facts.squawk}</span></Fact>}
                {distance && (
                  <Fact label={t('follow3d.distance')}>
                    {distance}
                    {estimatedTag && <span data-occ-tag="estimated" className="ml-1 font-semibold">{estimatedTag}</span>}
                    {arrivalWords && <span data-follow-arrival="flight">{` · ${arrivalWords}`}</span>}
                  </Fact>
                )}
              </dl>
            </section>
          )}

          {operation !== null ? (
            <section aria-label={t('follow3d.operation')} className="space-y-2">
              <h3 className="text-xs font-semibold text-occ-muted">{t('follow3d.operation')}</h3>
              <dl>
                {operation.code && <Fact label={t('follow3d.code')}><span className="font-mono">{operation.code}</span></Fact>}
                {operation.status && <Fact label={t('follow3d.status')}>{operation.status}</Fact>}
                {!operation.imported && <Fact label={t('follow3d.status')}>{t('follow3d.notImported')}</Fact>}
                {operation.stand && (
                  <Fact label={t('follow3d.stand')}>
                    {operation.terminal ? t('follow3d.standTerminal', { stand: operation.stand, terminal: operation.terminal })
                      : operation.stand}
                  </Fact>
                )}
                <Fact label={t(`follow3d.times.${operation.direction}`)}>
                  {t('follow3d.timesLine', { scheduled: operation.scheduled ?? '—', estimated: operation.estimated ?? '—',
                    actual: operation.actual ?? '—' })}
                </Fact>
                {delay && <Fact label={t('follow3d.delay')}>{delay}</Fact>}
                {agents !== null && (
                  <Fact label={t('follow3d.agents')}>{agents.length > 0 ? agents.join(', ') : t('follow3d.noAgents')}</Fact>
                )}
                {services !== null && (
                  <Fact label={t('follow3d.services')}>
                    {services.length > 0 ? services.join(', ') : t('follow3d.noServices')}
                  </Fact>
                )}
              </dl>
              {notes.length > 0 && (
                <ul data-follow-notes="" className="space-y-0.5 text-xs font-semibold text-occ-warn">
                  {notes.map(note => <li key={note}>{note}</li>)}
                </ul>
              )}
              {operation.mismatch && (
                <p data-stand-mismatch="" className="text-xs font-semibold text-occ-warn">
                  {t('dataBlock.standMismatch', operation.mismatch)}
                </p>
              )}
              <OccMilestoneStrip phases={buildMilestonePhases(flight?.milestones, language)}
                status={operation.milestones.length > 0 ? 'ready' : 'empty'} timeZone={BUSINESS_TIME_ZONE} />
              {extra}
            </section>
          ) : (
            facts !== null && <p className="text-xs text-occ-muted">{t('follow3d.notElevant')}</p>
          )}
        </div>
      )}
    </aside>
  );
}
