import { COMMON_TIME_ZONES } from '../../services/stationCatalogService';

// The time zones a station may take in «Estaciones» (StationsPanel; 10 de diciembre de 2026), as options of the exact
// Combobox: never free text, as the API refuses a zone it does not know (`invalid_time_zone`). They are the IANA zones
// this browser knows (Intl.supportedValuesOf), AVIAM's usual ones first, plus UTC, which the API accepts and Intl does
// not list; without Intl's list, the usual ones alone. A station's saved zone is always among them, so its field never
// shows empty. Each zone is found by its name, its city («santo domingo») or its offset now («utc-4»).

/** The headings of the list when Intl gives the whole list. */
export const ZONE_GROUPS = Object.freeze({ usual: 'Zonas habituales', others: 'Otras zonas' });

function supportedZones() {
  try {
    return typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : null;
  } catch {
    return null;
  }
}

/** The offset of `zone` at `at`, as «UTC−4» or «UTC+5:30», or '' when this browser does not know the zone. */
export function zoneOffset(zone, at = new Date()) {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(at)
      .find(part => part.type === 'timeZoneName')?.value ?? '';
    if (!name.startsWith('GMT')) return '';
    return `UTC${(name.slice(3) || '+0').replace('-', '−')}`;
  } catch {
    return '';
  }
}

const cityOf = zone => zone.split('/').pop().replace(/_/g, ' ');

function optionOf(zone, group, at) {
  const offset = zoneOffset(zone, at);
  return {
    value: zone, label: zone, ...(offset ? { hint: offset } : {}), keywords: zone.includes('/') ? [cityOf(zone)] : [],
    ...(group ? { group } : {}),
  };
}

// The list is the same for every field of the page: built once (some 400 zones), so each field prepares it once.
let base = null;

function baseOptions() {
  if (base) return base;
  const at = new Date();
  const supported = supportedZones();
  if (!supported?.length) {
    base = COMMON_TIME_ZONES.map(zone => optionOf(zone, null, at));
  } else {
    const usual = new Set(COMMON_TIME_ZONES);
    base = [...COMMON_TIME_ZONES.map(zone => optionOf(zone, ZONE_GROUPS.usual, at)),
      ...supported.filter(zone => !usual.has(zone)).map(zone => optionOf(zone, ZONE_GROUPS.others, at))];
  }
  return base;
}

/**
 * The options of a time zone field. `saved` (the zone the station keeps) leads them when the list lacks it (an alias
 * such as US/Eastern, or a zone this browser does not know), so the field shows it; the array is the shared one
 * otherwise, as stable as the page.
 */
export function timeZoneOptions(saved = '') {
  const options = baseOptions();
  const zone = String(saved ?? '').trim();
  if (!zone || options.some(option => option.value === zone)) return options;
  return [optionOf(zone, options[0]?.group ?? null, new Date()), ...options];
}

/** Drops the built list, so a test can build it again with another Intl. */
export function resetTimeZoneOptionsForTests() {
  base = null;
}
