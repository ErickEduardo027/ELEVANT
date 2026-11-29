import { ATTRIBUTION_SEPARATOR, OPENFREEMAP_ATTRIBUTION } from '../style/occStyle';

// The credit line of every OCC map (design A7, owner decision 6): the base map's data and tiles, always, then each
// source the API names while it is active, as «Datos de aeronaves: {name}» linked to its home page and licence.
// Text that comes from the API is escaped and only https links are emitted; MapLibre sanitizes the result again.
// The airfield of the own dataset brings its credit on its own GeoJSON source (AIRFIELD_ATTRIBUTION): MapLibre lists
// a source's credit only while one of its layers is drawn at the current zoom. The satellite images of PR M8 do the
// same on their raster sources (GIBS_ATTRIBUTION), the references drawn from OurAirports on theirs
// (OURAIRPORTS_ATTRIBUTION), and the aerodrome weather is a source with its own label.

const ATTRIBUTION_SELECTOR = 'details.maplibregl-ctrl-attrib';
const HTML_ESCAPES = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });

/**
 * The fixed part: OpenStreetMap, OpenFreeMap and OpenMapTiles with their links. The style's vector source carries
 * the same text, so MapLibre, which drops a credit that another one contains, shows it once.
 */
export const FIXED_ATTRIBUTION = OPENFREEMAP_ATTRIBUTION;

/** Text made safe for HTML content and attribute values. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => HTML_ESCAPES[character]);
}

const creditLink = (href, text) => `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`;

/**
 * The credit of OurAirports (public domain, which asks for none: the map gives it all the same), linked to its home
 * page. From PR M8 the references drawn from its data carry it on their own source (style/referenceLayers.js:
 * OURAIRPORTS_SOURCE: the extended centrelines, the airports of the region and the navaids), so the map shows it only
 * while one of them is drawn. The airfield credit ends with the same text, so with both on screen MapLibre, which drops
 * a credit another one contains, shows it once.
 */
export const OURAIRPORTS_ATTRIBUTION = creditLink('https://ourairports.com/', 'OurAirports');

/**
 * The credit of the airfield drawn from mdpc.layout.json (PR M3): its pavement, taxiways and buildings come from an
 * OpenStreetMap extract, offered under the ODbL, and its runway ends from OurAirports (public domain). The fixed part
 * of every credit line already names «© OpenStreetMap contributors (ODbL)» (FIXED_ATTRIBUTION), so the airfield source
 * carries only OurAirports, the same text as the references' credit: MapLibre shows it once, while the airfield or a
 * reference is drawn, and OpenStreetMap is named once on the line (TRA-13, QA of 2026-11-28).
 */
export const AIRFIELD_ATTRIBUTION = OURAIRPORTS_ATTRIBUTION;

/** The home of NASA's Global Imagery Browse Services: the documentation of the GIBS API. */
export const GIBS_URL = 'https://nasa-gibs.github.io/gibs-api-docs/';

/**
 * The credit of the satellite images (PR M8, traffic/weatherLayers.js): the GOES-East infrared and the IMERG rain come
 * from NASA GIBS. Both raster sources carry it, so MapLibre lists it, once, only while one of their layers is drawn.
 */
export const GIBS_ATTRIBUTION = creditLink(GIBS_URL, 'NASA GIBS');

/** The URL normalized when it is an absolute https URL, otherwise `null` (http, javascript:, data:, relative…). */
export function httpsUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const linkOrText = (href, text) => (href === null ? escapeHtml(text) : creditLink(href, text));
const plain = value => (typeof value === 'string' ? value.trim() : '');

function sourceCredit(source, label) {
  const name = plain(source?.name);
  if (name === '') return null;
  const credit = `${escapeHtml(label)}: ${linkOrText(httpsUrl(source.homeUrl), name)}`;
  const licenseName = plain(source.licenseName);
  return licenseName === '' ? credit : `${credit} (${linkOrText(httpsUrl(source.licenseUrl), licenseName)})`;
}

// The licence names the API sends in Spanish (backend ReadsbProfile: adsb.fi's «Uso personal y no comercial»), by the
// key of their words in mapMessages (attribution.licenses), so the credit follows the screen's language (PAN-14).
const KNOWN_LICENSES = new Map([['uso personal y no comercial', 'attribution.licenses.personalNonCommercial']]);

/** The name of a licence in the screen's language when it is one the map knows, else as the API sent it (trimmed). */
export function licenseWords(name, t) {
  const words = plain(name);
  const key = KNOWN_LICENSES.get(words.toLowerCase());
  return key !== undefined && typeof t === 'function' ? t(key) : words;
}

/**
 * The class of the link that opens the map's «Créditos y licencias» dialog (PR M5, ui/MapCreditsDialog.jsx). MapLibre
 * sanitizes the attribution (no button, no data- attributes, only http(s) and mailto links), so the link is an anchor
 * to the page itself with this class and the role of a button; OccMap opens the dialog on its click, or on Enter or
 * Space while it has the focus, and never lets the page follow it.
 */
export const CREDITS_LINK_CLASS = 'occ-map-credits-link';

/** The anchor the link points to: nothing on the page has it, so following it would only add a hash. */
export const CREDITS_LINK_HREF = '#creditos-del-mapa';

/** The link that opens the credits dialog, with the words of the screen's language. */
export function creditsLink(label) {
  return `<a href="${CREDITS_LINK_HREF}" class="${CREDITS_LINK_CLASS}" role="button">${escapeHtml(label)}</a>`;
}

/** The credits link an event comes from (a click on it or a key while it has the focus), else null. */
export function creditsLinkOf(event) {
  const target = event?.target;
  return typeof target?.closest === 'function' ? target.closest(`a.${CREDITS_LINK_CLASS}`) : null;
}

/**
 * The attribution HTML of a map: the fixed part, then one credit per active source (`{ name, homeUrl, licenseName,
 * licenseUrl }`, as the air picture sends it), each once. `aircraftDataLabel` is the word of the screen's language. A
 * source may bring its own `label` (PR M8: «Clima» for the aerodrome weather of NOAA); without one it is aircraft data.
 * With `creditsLabel` (PR M5), the line ends with the link that opens the «Créditos y licencias» dialog.
 */
export function buildAttribution(activeSources = [], { aircraftDataLabel = 'Datos de aeronaves', creditsLabel = '' } = {}) {
  const credits = (Array.isArray(activeSources) ? activeSources : [])
    .map(source => sourceCredit(source, plain(source?.label) || aircraftDataLabel))
    .filter(Boolean);
  const link = plain(creditsLabel) === '' ? [] : [creditsLink(plain(creditsLabel))];
  return [FIXED_ATTRIBUTION, ...new Set(credits), ...link].join(ATTRIBUTION_SEPARATOR);
}

/**
 * Closes the compact attribution inside `container`: MapLibre 6.16 adds it open, and opens it again when its text
 * first arrives. Returns whether there was one. The map engine keeps it closed until the person opens it. (The last
 * frozen map, GoesCloudMap, left with its own helper in lane M7 on 2026-11-27.)
 */
export function collapseCompactAttribution(container) {
  const details = container?.querySelector?.(ATTRIBUTION_SELECTOR);
  if (!details) return false;
  details.removeAttribute('open');
  details.classList.remove('maplibregl-compact-show');
  return true;
}
