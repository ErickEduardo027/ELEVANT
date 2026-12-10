/**
 * «Capas» of the OCC maps kept in the account (10 December 2026, ADR-0043): a general set for every screen and each
 * screen's own set, so the choices follow the person to any computer. The account is always the session's. A save
 * replaces the whole set with an Idempotency-Key and the version read (`version_conflict`: read again and rebase), and a
 * set the rules refuse is `invalid_preferences` with its `reasons`. The server keeps any well-formed key, so a newer web
 * can add layers without an API change and an older one writes back the keys it does not know untouched. The
 * validators are strict at every level.
 */
import type {
  OccMapLayerPreferencesResponse,
  OccMapLayerScreensDto,
  SaveOccMapLayerPreferencesRequest,
} from "../generated/elevant-api";

/** The screens with layers of their own, as the web and the API name them. */
export const OCC_MAP_LAYER_SCREENS = ["panorama", "monitoreo", "posiciones", "planificacion"] as const;
export type OccMapLayerScreen = (typeof OCC_MAP_LAYER_SCREENS)[number];
/** The most layer keys one scope (the general set or one screen) holds. */
export const OCC_MAP_LAYER_MAX_PER_SCOPE = 48;
/** The longest layer key. */
export const OCC_MAP_LAYER_KEY_MAX_LENGTH = 40;

/** Layer keys and whether each one is on. */
export type OccMapLayerChoices = Readonly<Record<string, boolean>>;
/** The layers of each screen; a screen left out (or null) keeps none of its own. */
export type OccMapLayerScreenChoices = Readonly<Partial<Record<OccMapLayerScreen, OccMapLayerChoices | null>>>;

/** The whole set to keep: it replaces the saved one. */
export interface SaveOccMapLayerPreferencesCommand {
  /** The version the screen read, or null when it read none (the account has saved nothing yet). */
  readonly expectedVersion: string | null;
  /** The layers for every screen; empty to clear them. */
  readonly general: OccMapLayerChoices;
  /** Each screen's layers; empty to clear them. */
  readonly screens: OccMapLayerScreenChoices;
}

const MAX_VERSION_LENGTH = 64;
/** Lowercase letters and digits starting with a letter, in up to four dot-separated parts (`traffic.labels`). */
const LAYER_KEY = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){0,3}$/;
/** Canonical base64, as the API writes a row version: padded, and without bits beyond the last byte. */
const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?(Z|[+-]\d{2}:\d{2})$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const hasOnlyKeys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every(key => allowed.includes(key));
const absent = (value: unknown): value is null | undefined => value === null || value === undefined;
const isInstant = (value: unknown): value is string => typeof value === "string" && ISO_INSTANT.test(value) &&
  !Number.isNaN(Date.parse(value.replace(/(\.\d{3})\d+/, "$1")));

/** A layer key the API keeps. */
export const isOccMapLayerKey = (value: unknown): value is string => typeof value === "string" &&
  value.length <= OCC_MAP_LAYER_KEY_MAX_LENGTH && LAYER_KEY.test(value);

/** A version of the saved set as the API writes it (canonical base64 of at most 64 characters). */
export const isOccMapLayerVersion = (value: unknown): value is string => typeof value === "string" &&
  value.length > 0 && value.length <= MAX_VERSION_LENGTH && CANONICAL_BASE64.test(value);

const isLayerScope = (value: unknown): value is Record<string, boolean> => isRecord(value) &&
  Object.keys(value).length <= OCC_MAP_LAYER_MAX_PER_SCOPE &&
  Object.entries(value).every(([key, on]) => isOccMapLayerKey(key) && typeof on === "boolean");
const isEmptyScope = (value: unknown) => absent(value) || (isRecord(value) && Object.keys(value).length === 0);

/**
 * The layers the account keeps. While it has saved nothing there is no version nor date and no choice; once saved,
 * the version and the date come together.
 */
export function isOccMapLayerPreferences(value: unknown): value is OccMapLayerPreferencesResponse {
  if (!isRecord(value) || !hasOnlyKeys(value, ["general", "screens", "version", "updatedAt"]) ||
      !isLayerScope(value.general) || !isRecord(value.screens) || !hasOnlyKeys(value.screens, OCC_MAP_LAYER_SCREENS))
    return false;
  const screens = value.screens;
  if (!OCC_MAP_LAYER_SCREENS.every(screen => absent(screens[screen]) || isLayerScope(screens[screen]))) return false;
  if (absent(value.version) || absent(value.updatedAt))
    return absent(value.version) && absent(value.updatedAt) && isEmptyScope(value.general) &&
      OCC_MAP_LAYER_SCREENS.every(screen => isEmptyScope(screens[screen]));
  return isOccMapLayerVersion(value.version) && isInstant(value.updatedAt);
}

/** One scope with its keys in ordinal order, as the API keeps it. */
function layerScope(value: unknown, label: string): Record<string, boolean> {
  if (!isRecord(value)) throw new TypeError(`${label} must map layer keys to true or false.`);
  const keys = Object.keys(value).sort();
  if (keys.length > OCC_MAP_LAYER_MAX_PER_SCOPE)
    throw new TypeError(`${label} holds more than ${OCC_MAP_LAYER_MAX_PER_SCOPE} layers.`);
  const scope: Record<string, boolean> = {};
  for (const key of keys) {
    if (!isOccMapLayerKey(key)) throw new TypeError(`${label} has an invalid layer key.`);
    const on = value[key];
    if (typeof on !== "boolean") throw new TypeError(`${label}.${key} must be true or false.`);
    scope[key] = on;
  }
  return scope;
}

/**
 * The body of a save: both scopes (empty ones clear them), only the four screens, keys in ordinal order and the screens
 * without choices left out, so the same choices always give the same body (a retry sends the same key and body).
 */
export function normalizedOccMapLayerPreferencesSave(
  command: SaveOccMapLayerPreferencesCommand,
): SaveOccMapLayerPreferencesRequest {
  if (!isRecord(command) || !hasOnlyKeys(command, ["expectedVersion", "general", "screens"]))
    throw new TypeError("The layer preferences have unknown or invalid fields.");
  const expectedVersion = command.expectedVersion ?? null;
  if (expectedVersion !== null && !isOccMapLayerVersion(expectedVersion))
    throw new TypeError("expectedVersion must be the version read, or null when none was read.");
  const general = layerScope(command.general, "general");
  const sent: unknown = command.screens;
  if (!isRecord(sent) || !hasOnlyKeys(sent, OCC_MAP_LAYER_SCREENS))
    throw new TypeError("screens must name only panorama, monitoreo, posiciones or planificacion.");
  const screens: OccMapLayerScreensDto = {};
  for (const screen of [...OCC_MAP_LAYER_SCREENS].sort()) {
    if (absent(sent[screen])) continue;
    const scope = layerScope(sent[screen], `screens.${screen}`);
    if (Object.keys(scope).length > 0) screens[screen] = scope;
  }
  return { expectedVersion, general, screens };
}
