import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DASHBOARD_POSITIONS } from '../../dashboard/dashboardPositions';
import { MDPC_LAYOUT } from '../airport/airportLayout';
import { GLOBE_BLEND_ZOOMS } from '../style/occStyle';
import {
  AIRPORT_FOLLOW_MAX_ZOOM, AIRPORT_LOCK_MARGIN_M, AIRPORT_LOCK_MIN_ZOOM, APPROACH_RADIUS_NM, CAMERA_3D, CAMERA_3D_WIDE,
  FALLBACK_AIRFIELD_RADIUS_NM, MAP_VIEWS, PUJ_ARP, RD_BOUNDS, RD_FRAMING, REGION_RADIUS_NM, TERMINALS, VIEW_NAMES,
  WORLD_CAMERA, WORLD_VIEW,
  TILT_FIT_MAX_DROP, airfieldBounds, airportFollowLimits, airportLockBounds, airportLockOptions, boundsCenter,
  cameraAngles, centerForPadding, centredBounds, defaultFlightView, destinationPoint, distanceNm, fitZooms, globeBlendFromFits,
  isInBounds, mercatorCameraForBounds, targetCenter, tiltedFitZoom,
  presetForZoom, presetTargets, ringBounds, sameFits, stableGlobeBlend, standBounds, standPolygonPresetBounds, targetFor,
  thresholdsFromFits, transitionFor, unionBounds, withFollowedZone, worldCameraZoom,
} from './cameraPresets';

const METRES_PER_DEGREE = 6371008.8 * (Math.PI / 180);
const toRadians = degrees => (degrees * Math.PI) / 180;

// Metres between two longitudes on a parallel, and between two latitudes on a meridian.
const eastWestMetres = (fromLng, toLng, lat) => (toLng - fromLng) * METRES_PER_DEGREE * Math.cos(toRadians(lat));
const northSouthMetres = (fromLat, toLat) => (toLat - fromLat) * METRES_PER_DEGREE;

// Synthetic stands beside the catalogue: one retired far to the east and one without a location.
const STANDS = [
  ...DASHBOARD_POSITIONS,
  { id: 'B33', terminal: 'B', lat: 18.6, lon: -68.2, retired: true },
  { id: 'X9', terminal: 'A', latitude: null, longitude: null },
];
const located = STANDS.filter(stand => stand.retired !== true && Number.isFinite(stand.lon ?? stand.longitude));

function envelope(stands) {
  const lngs = stands.map(stand => stand.lon);
  const lats = stands.map(stand => stand.lat);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

// The box around `[lng, lat]` points.
function envelopeOf(points) {
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

// A stand-in for map.cameraForBounds: the zoom at which the width of the bounds fills `width` pixels.
const cameraForWidth = width => bounds => ({ zoom: Math.log2((width * 360) / (512 * (bounds[1][0] - bounds[0][0]))) });

describe('camera presets', () => {
  it('region and approach are 250 NM and 40 NM rings around the ARP (every corner within 0.5 % of the radius)', () => {
    const targets = presetTargets({ stands: STANDS });
    expect(VIEW_NAMES).toEqual(['region', 'approach', 'airfield', 'ramp']);
    expect(PUJ_ARP).toEqual([-68.3634, 18.5674]);
    for (const [view, radius] of [['region', REGION_RADIUS_NM], ['approach', APPROACH_RADIUS_NM]]) {
      const { bounds, pitch, bearing } = targets[view];
      expect({ pitch, bearing }).toEqual({ pitch: 0, bearing: 0 });
      const [[west, south], [east, north]] = bounds;
      // Where the ring touches the box: on the ARP meridian to the north and south, and on the outer meridians at the
      // latitude where a circle on the sphere reaches its widest longitude.
      const widest = Math.asin(Math.sin(toRadians(PUJ_ARP[1])) / Math.cos((radius * 1852) / 6371008.8)) * (180 / Math.PI);
      const corners = [[PUJ_ARP[0], north], [PUJ_ARP[0], south], [east, widest], [west, widest]];
      for (const corner of corners) {
        expect(Math.abs(distanceNm(PUJ_ARP, corner) - radius) / radius, `${view} ${corner}`).toBeLessThan(0.005);
      }
      // The whole ring stays inside the box and reaches each side.
      const ring = Array.from({ length: 360 }, (_, bearingDegrees) => destinationPoint(PUJ_ARP, bearingDegrees, radius));
      const grown = [[west - 1e-9, south - 1e-9], [east + 1e-9, north + 1e-9]];
      expect(ring.every(point => isInBounds(point, grown))).toBe(true);
      expect(Math.max(...ring.map(([lng]) => lng))).toBeCloseTo(east, 3);
      expect(Math.min(...ring.map(([, lat]) => lat))).toBeCloseTo(south, 6);
    }
    expect(ringBounds(PUJ_ARP, 40)).toEqual(targets.approach.bounds);
  });

  it('airfield is the dataset bbox plus 300 m; ramp the active stand polygons plus 120 m; each terminal its own polygons; without a layout the point fallback stays', () => {
    const targets = presetTargets({ stands: STANDS, layout: MDPC_LAYOUT });
    const active = MDPC_LAYOUT.stands.filter(stand => !stand.retired);
    const polygonBox = stands => envelopeOf(stands.flatMap(stand => stand.polygon));

    // Aeródromo: the box of the whole dataset, 300 m to spare on every side.
    const [west, south, east, north] = MDPC_LAYOUT.meta.bbox;
    const airfield = targets.airfield.bounds;
    expect(airfield).toEqual(airfieldBounds({ layout: MDPC_LAYOUT }));
    expect(northSouthMetres(airfield[0][1], south)).toBeCloseTo(300, 6);
    expect(northSouthMetres(north, airfield[1][1])).toBeCloseTo(300, 6);
    expect(eastWestMetres(airfield[0][0], west, south)).toBeGreaterThanOrEqual(299.99);
    expect(eastWestMetres(airfield[0][0], west, south)).toBeLessThan(301);
    expect(eastWestMetres(east, airfield[1][0], north)).toBeCloseTo(300, 0);
    // Every runway end and every point of the pavement, buildings and stands is inside it.
    const everything = [
      ...MDPC_LAYOUT.runways.flatMap(runway => [...runway.polygon, ...runway.ends.map(end => end.threshold)]),
      ...MDPC_LAYOUT.taxiways.flatMap(taxiway => taxiway.line), ...MDPC_LAYOUT.aprons.flatMap(apron => apron.polygon),
      ...MDPC_LAYOUT.terminals.flatMap(terminal => terminal.polygon), ...active.flatMap(stand => stand.polygon),
    ];
    expect(everything.every(point => isInBounds(point, airfield))).toBe(true);

    // Rampa: the active stand polygons (B33 is retired), 120 m to spare.
    const [[pWest, pSouth], [pEast, pNorth]] = polygonBox(active);
    const ramp = targets.ramp.bounds;
    expect(northSouthMetres(ramp[0][1], pSouth)).toBeCloseTo(120, 6);
    expect(northSouthMetres(pNorth, ramp[1][1])).toBeCloseTo(120, 6);
    expect(eastWestMetres(ramp[0][0], pWest, pSouth)).toBeGreaterThanOrEqual(119.99);
    expect(eastWestMetres(pEast, ramp[1][0], pNorth)).toBeCloseTo(120, 0);
    expect(active.flatMap(stand => stand.polygon).every(point => isInBounds(point, ramp))).toBe(true);
    expect(standPolygonPresetBounds(MDPC_LAYOUT)).toEqual(ramp);

    // One view per terminal, from its own polygons only.
    for (const terminal of TERMINALS) {
      const own = active.filter(stand => stand.terminal === terminal);
      const [[tWest, tSouth], [tEast, tNorth]] = polygonBox(own);
      const bounds = targets.terminals[terminal].bounds;
      expect(northSouthMetres(bounds[0][1], tSouth), terminal).toBeCloseTo(120, 6);
      expect(northSouthMetres(tNorth, bounds[1][1]), terminal).toBeCloseTo(120, 6);
      expect(eastWestMetres(bounds[0][0], tWest, tSouth), terminal).toBeGreaterThanOrEqual(119.99);
      expect(eastWestMetres(tEast, bounds[1][0], tNorth), terminal).toBeGreaterThanOrEqual(119.99);
      expect(own.flatMap(stand => stand.polygon).every(point => isInBounds(point, bounds)), terminal).toBe(true);
      // No stand of another terminal has its centre in this terminal's view.
      const others = active.filter(stand => stand.terminal !== terminal && isInBounds(stand.center, bounds));
      expect(others.map(stand => stand.code), terminal).toEqual([]);
    }
    // The stand points of a screen change nothing once the dataset frames the views.
    expect(presetTargets({ stands: [], layout: MDPC_LAYOUT })).toEqual(targets);
    // A terminal the layout has no polygon for falls back to the whole ramp.
    const withoutFbo = { ...MDPC_LAYOUT, stands: MDPC_LAYOUT.stands.filter(stand => stand.terminal !== 'FBO') };
    const noFboTargets = presetTargets({ layout: withoutFbo });
    expect(noFboTargets.terminals.FBO).toBeNull();
    expect(targetFor(noFboTargets, 'ramp', 'FBO')).toBe(noFboTargets.ramp);
    // Each view frames the next one.
    for (const [outer, inner] of [['region', 'approach'], ['approach', 'airfield'], ['airfield', 'ramp']]) {
      const [[iw, is], [ie, iN]] = targets[inner].bounds;
      expect(isInBounds([iw, is], targets[outer].bounds) && isInBounds([ie, iN], targets[outer].bounds), outer).toBe(true);
    }

    // Without a layout (a station the dataset does not cover) the stand points frame the views, as before.
    const fallback = presetTargets({ stands: STANDS });
    expect(presetTargets({ stands: STANDS, layout: null })).toEqual(fallback);
    expect(fallback.ramp.bounds).toEqual(standBounds(STANDS));
    expect(fallback.airfield.bounds).toEqual(airfieldBounds({ stands: STANDS }));
    expect(fallback.airfield.bounds).not.toEqual(airfield);
    // The layout reaches this module as a parameter: it never imports the dataset (mapSelection.js imports it).
    expect(readFileSync('src/features/maps/core/cameraPresets.js', 'utf8')).not.toMatch(/airportLayout|\.json['"]/);
  });

  it('without a layout, ramp and terminal presets fit the non-retired stand points plus 120 m; airfield is the ARP ring with the stands plus 300 m', () => {
    const targets = presetTargets({ stands: STANDS });
    const [[stWest, stSouth], [stEast, stNorth]] = envelope(located);
    const [[west, south], [east, north]] = targets.ramp.bounds;
    // 120 m on every side (the longitude margin is held at the box's farthest latitude, so it is never short).
    expect(eastWestMetres(west, stWest, stSouth)).toBeGreaterThanOrEqual(119.99);
    expect(eastWestMetres(west, stWest, stSouth)).toBeLessThan(121);
    expect(eastWestMetres(stEast, east, stNorth)).toBeCloseTo(120, 0);
    expect(northSouthMetres(south, stSouth)).toBeCloseTo(120, 6);
    expect(northSouthMetres(stNorth, north)).toBeCloseTo(120, 6);
    // The retired B33 far to the east and the stand without a location change nothing.
    expect(standBounds(STANDS)).toEqual(standBounds(DASHBOARD_POSITIONS));
    expect(east).toBeLessThan(-68.35);

    expect(TERMINALS).toEqual(['A', 'B', 'FBO']);
    for (const terminal of TERMINALS) {
      const own = located.filter(stand => stand.terminal === terminal);
      const [[tWest, tSouth], [tEast, tNorth]] = envelope(own);
      const bounds = targets.terminals[terminal].bounds;
      expect(northSouthMetres(bounds[0][1], tSouth), terminal).toBeCloseTo(120, 6);
      expect(northSouthMetres(tNorth, bounds[1][1]), terminal).toBeCloseTo(120, 6);
      expect(eastWestMetres(bounds[0][0], tWest, tSouth), terminal).toBeGreaterThanOrEqual(119.99);
      expect(eastWestMetres(tEast, bounds[1][0], tNorth), terminal).toBeGreaterThanOrEqual(119.99);
      expect(targets.terminals[terminal]).toMatchObject({ pitch: 0, bearing: 0 });
      // Every stand of the terminal is inside its view, and no stand of another terminal set its edges.
      expect(own.every(stand => isInBounds([stand.lon, stand.lat], bounds)), terminal).toBe(true);
    }
    expect(targetFor(targets, 'ramp', 'B')).toBe(targets.terminals.B);
    // A terminal without a located stand falls back to the whole ramp.
    expect(presetTargets({ stands: DASHBOARD_POSITIONS.filter(stand => stand.terminal !== 'FBO') }).terminals.FBO).toBeNull();
    const noFbo = presetTargets({ stands: DASHBOARD_POSITIONS.filter(stand => stand.terminal !== 'FBO') });
    expect(targetFor(noFbo, 'ramp', 'FBO')).toBe(noFbo.ramp);
    expect(targetFor(targets, 'airfield', 'A')).toBe(targets.airfield);
    expect(targetFor(targets, 'moon')).toBeNull();

    // The airfield: a 1.5 NM ring around the ARP joined with the stand bounds, plus 300 m.
    const box = unionBounds(ringBounds(PUJ_ARP, FALLBACK_AIRFIELD_RADIUS_NM), standBounds(STANDS));
    const airfield = targets.airfield.bounds;
    expect(airfield).toEqual(airfieldBounds({ stands: STANDS }));
    expect(northSouthMetres(airfield[0][1], box[0][1])).toBeCloseTo(300, 6);
    expect(northSouthMetres(box[1][1], airfield[1][1])).toBeCloseTo(300, 6);
    expect(eastWestMetres(airfield[0][0], box[0][0], box[0][1])).toBeGreaterThanOrEqual(299.99);
    expect(eastWestMetres(box[1][0], airfield[1][0], box[1][1])).toBeGreaterThanOrEqual(299.99);
    // Each view frames the next one.
    for (const [outer, inner] of [['region', 'approach'], ['approach', 'airfield'], ['airfield', 'ramp']]) {
      const [[iw, is], [ie, iN]] = targets[inner].bounds;
      expect(isInBounds([iw, is], targets[outer].bounds) && isInBounds([ie, iN], targets[outer].bounds), outer).toBe(true);
    }

    // A station without one located stand still has a ramp view around the ARP.
    const empty = presetTargets({ stands: [] });
    expect(isInBounds(PUJ_ARP, empty.ramp.bounds)).toBe(true);
    expect(empty.terminals).toEqual({ A: null, B: null, FBO: null });
    const [centreLng, centreLat] = boundsCenter(empty.ramp.bounds);
    expect(centreLng).toBeCloseTo(PUJ_ARP[0], 9);
    expect(centreLat).toBeCloseTo(PUJ_ARP[1], 9);
    expect(boundsCenter(null)).toBeNull();
  });

  it('thresholds derive from the fitted zooms: polygons airfield−0.3, codes ramp−0.3, three-line ramp+0.8', () => {
    const targets = presetTargets({ stands: STANDS });
    const wide = fitZooms(cameraForWidth(1440), targets);
    expect(Object.keys(wide)).toEqual(VIEW_NAMES);
    expect(wide.region).toBeLessThan(wide.approach);
    expect(wide.approach).toBeLessThan(wide.airfield);
    expect(wide.airfield).toBeLessThan(wide.ramp);
    const thresholds = thresholdsFromFits(wide);
    expect(thresholds.polygons).toBeCloseTo(wide.airfield - 0.3, 9);
    expect(thresholds.codes).toBeCloseTo(wide.ramp - 0.3, 9);
    expect(thresholds.threeLine).toBeCloseTo(wide.ramp + 0.8, 9);

    // Panels that cover part of the screen lower every fit and every threshold with it: nothing is a fixed number.
    const narrow = fitZooms(cameraForWidth(800), targets);
    expect(narrow.ramp).toBeCloseTo(wide.ramp - Math.log2(1440 / 800), 9);
    expect(thresholdsFromFits(narrow).codes).toBeCloseTo(narrow.ramp - 0.3, 9);
    expect(thresholdsFromFits(narrow).codes).toBeLessThan(thresholds.codes);
    expect(sameFits(wide, fitZooms(cameraForWidth(1440), targets))).toBe(true);
    expect(sameFits(wide, narrow)).toBe(false);

    // The bearing of the target reaches the camera; any view that cannot be fitted leaves no fits at all.
    const asked = [];
    fitZooms((bounds, options) => {
      asked.push(options);
      return { zoom: 10 };
    }, targets);
    expect(asked).toEqual(VIEW_NAMES.map(() => ({ bearing: 0 })));
    expect(fitZooms(bounds => (bounds === targets.ramp.bounds ? undefined : { zoom: 9 }), targets)).toBeNull();
    expect(fitZooms(() => ({ zoom: Number.NaN }), targets)).toBeNull();
    expect(fitZooms(null, targets)).toBeNull();
    expect(thresholdsFromFits(null)).toBeNull();
    expect(thresholdsFromFits({ airfield: 14 })).toBeNull();
    expect(thresholdsFromFits({ airfield: 14, ramp: 15.5 })).toBeNull();
  });

  it('the airfield threshold is the approach/airfield boundary of presetForZoom', () => {
    // With the views the dataset frames, on a wide and on a narrow screen.
    const targets = presetTargets({ layout: MDPC_LAYOUT });
    for (const width of [1440, 800]) {
      const fits = fitZooms(cameraForWidth(width), targets);
      const { airfield } = thresholdsFromFits(fits);
      expect(airfield, String(width)).toBeCloseTo((fits.approach + fits.airfield) / 2, 12);
      expect(airfield, String(width)).toBeGreaterThan(fits.approach);
      expect(airfield, String(width)).toBeLessThan(fits.airfield);
      // From that zoom the selector says Aeródromo, and just below it Aproximación: the own airfield is drawn exactly
      // while the selector names the airfield or the ramp.
      expect(presetForZoom(airfield, fits), String(width)).toBe('airfield');
      expect(presetForZoom(airfield - 1e-9, fits), String(width)).toBe('approach');
    }
    // Panels that cover part of the screen move the threshold with the fits.
    const wide = thresholdsFromFits(fitZooms(cameraForWidth(1440), targets)).airfield;
    const narrow = thresholdsFromFits(fitZooms(cameraForWidth(800), targets)).airfield;
    expect(narrow).toBeCloseTo(wide - Math.log2(1440 / 800), 9);
    const fits = { region: 6, approach: 9, airfield: 14, ramp: 15.5 };
    expect(thresholdsFromFits(fits)).toEqual({ polygons: 13.7, codes: 15.2, threeLine: 16.3, airfield: 11.5, approach: 7.5 });
  });

  it('the approach threshold is the region/approach boundary of presetForZoom, and absent without a region fit', () => {
    // Where the range rings of Región give way to those of Aproximación (PR M8): the boundary the selector draws.
    const targets = presetTargets({ layout: MDPC_LAYOUT });
    for (const width of [1440, 800]) {
      const fits = fitZooms(cameraForWidth(width), targets);
      const { approach } = thresholdsFromFits(fits);
      expect(approach, String(width)).toBeCloseTo((fits.region + fits.approach) / 2, 12);
      expect(presetForZoom(approach, fits), String(width)).toBe('approach');
      expect(presetForZoom(approach - 1e-9, fits), String(width)).toBe('region');
    }
    // Fits without the region (the 3D instance plan passes only the airport views) give no approach threshold.
    expect(thresholdsFromFits({ approach: 9.5, airfield: 14.4, ramp: 15.6 })).not.toHaveProperty('approach');
    expect(thresholdsFromFits({ region: Number.NaN, approach: 9.5, airfield: 14.4, ramp: 15.6 })).not.toHaveProperty('approach');
  });

  it('presetForZoom keeps the selector truthful between fitted zooms and returns null before the fit', () => {
    const fits = { region: 6, approach: 9, airfield: 14, ramp: 15.5 };
    // Each boundary is half way between two consecutive fitted zooms: 7.5, 11.5 and 14.75.
    const cases = [
      [3, 'region'], [6, 'region'], [7.49, 'region'], [7.5, 'approach'], [9, 'approach'], [11.49, 'approach'],
      [11.5, 'airfield'], [14, 'airfield'], [14.74, 'airfield'], [14.75, 'ramp'], [15.5, 'ramp'], [19.5, 'ramp'],
    ];
    for (const [zoom, view] of cases) expect(presetForZoom(zoom, fits), String(zoom)).toBe(view);
    // A screen with less room moves every boundary with its fits.
    const smaller = { region: 5.2, approach: 8.2, airfield: 13.2, ramp: 14.7 };
    expect(presetForZoom(14.5, fits)).toBe('airfield');
    expect(presetForZoom(14.5, smaller)).toBe('ramp');

    expect(presetForZoom(15, null)).toBeNull();
    expect(presetForZoom(Number.NaN, fits)).toBeNull();
    expect(presetForZoom(undefined, fits)).toBeNull();
    expect(presetForZoom(12, { region: 6, approach: 9, airfield: 14 })).toBeNull();
  });

  it('transitionFor picks flyTo above 2.5 zoom steps, easeTo below, with explicit clamped durations', () => {
    expect(transitionFor(15, 16)).toEqual({ method: 'easeTo', duration: 820, essential: false });
    expect(transitionFor(16, 15)).toEqual({ method: 'easeTo', duration: 820, essential: false });
    expect(transitionFor(15, 17.5)).toEqual({ method: 'easeTo', duration: 1150, essential: false });
    expect(transitionFor(15, 17.6)).toEqual({ method: 'flyTo', duration: 1172, curve: 1.42, essential: false });
    expect(transitionFor(15.5, 6)).toEqual({ method: 'flyTo', duration: 2600, curve: 1.42, essential: false });
    expect(transitionFor(10, 10)).toEqual({ method: 'easeTo', duration: 600, essential: false });
    // Without a starting zoom the camera eases for the shortest duration.
    expect(transitionFor(undefined, 12)).toEqual({ method: 'easeTo', duration: 600, essential: false });
    for (const [from, to] of [[6, 16], [9, 14], [14, 15.5], [15.5, 9]]) {
      const transition = transitionFor(from, to);
      expect(transition).not.toHaveProperty('maxDuration');
      expect(transition.duration).toBeGreaterThanOrEqual(600);
      expect(transition.duration).toBeLessThanOrEqual(2600);
    }
  });

  it('a linked flight within 40 NM opens on approach, otherwise on region', () => {
    const at = (bearing, distance) => {
      const [longitude, latitude] = destinationPoint(PUJ_ARP, bearing, distance);
      return { latitude, longitude };
    };
    expect(defaultFlightView(at(70, 30))).toBe('approach');
    expect(defaultFlightView({ id: 'leg-1', position: at(250, 12) })).toBe('approach');
    expect(defaultFlightView({ id: 'leg-1', position: { lat: at(10, 39.9).latitude, lon: at(10, 39.9).longitude } }))
      .toBe('approach');
    expect(defaultFlightView(at(70, 45))).toBe('region');
    expect(defaultFlightView({ id: 'leg-2', latitude: null, longitude: null })).toBe('region');
    expect(defaultFlightView(null)).toBe('region');
    expect(distanceNm(PUJ_ARP, destinationPoint(PUJ_ARP, 123, 40))).toBeCloseTo(40, 6);
  });

  it('3D tilts only the airfield (pitch 40) and ramp (pitch 55) views, both at bearing −17', () => {
    expect(CAMERA_3D).toEqual({ airfield: { pitch: 40, bearing: -17 }, ramp: { pitch: 55, bearing: -17 } });
    expect(cameraAngles('ramp', '3d')).toEqual({ pitch: 55, bearing: -17 });
    expect(cameraAngles('airfield', '3d')).toEqual({ pitch: 40, bearing: -17 });
    expect(cameraAngles('region', '3d')).toEqual({ pitch: 0, bearing: 0 });
    expect(cameraAngles('approach', '3d')).toEqual({ pitch: 0, bearing: 0 });
    expect(cameraAngles('ramp', '2d')).toEqual({ pitch: 0, bearing: 0 });
    expect(cameraAngles('toString', '3d')).toEqual({ pitch: 0, bearing: 0 });
    // The answer is a copy: a caller that changes it changes no preset.
    cameraAngles('ramp', '3d').pitch = 10;
    expect(cameraAngles('ramp', '3d').pitch).toBe(55);
  });

  it('a screen that opts in (lane M7, Panorama) tilts Región and Aproximación too in 3D, and only in 3D', () => {
    expect(CAMERA_3D_WIDE).toEqual({ region: { pitch: 35, bearing: 0 }, approach: { pitch: 45, bearing: -17 } });
    expect(cameraAngles('region', '3d', { wide: true })).toEqual({ pitch: 35, bearing: 0 });
    expect(cameraAngles('approach', '3d', { wide: true })).toEqual({ pitch: 45, bearing: -17 });
    // The airport views keep their own tilt, and 2D stays flat everywhere.
    expect(cameraAngles('airfield', '3d', { wide: true })).toEqual({ pitch: 40, bearing: -17 });
    expect(cameraAngles('ramp', '3d', { wide: true })).toEqual({ pitch: 55, bearing: -17 });
    expect(cameraAngles('region', '2d', { wide: true })).toEqual({ pitch: 0, bearing: 0 });
    expect(cameraAngles('toString', '3d', { wide: true })).toEqual({ pitch: 0, bearing: 0 });
    // Without the option, or with anything but true, region and approach stay flat.
    expect(cameraAngles('region', '3d', { wide: 'yes' })).toEqual({ pitch: 0, bearing: 0 });
    expect(cameraAngles('approach', '3d', {})).toEqual({ pitch: 0, bearing: 0 });
    expect(Math.max(...Object.values(CAMERA_3D_WIDE).map(tilt => tilt.pitch))).toBeLessThan(65);
  });

  it('the globe blends into Mercator between «Mundo» and Región: all Mercator in Región and closer (perf lane, 2026-11-28)', () => {
    const targets = presetTargets({ stands: STANDS });
    const five = fitZooms(cameraForWidth(1440), targets, { world: true });
    const blend = globeBlendFromFits(five);
    // All globe up to the selector's boundary between the world and Región, all Mercator just under the region fit.
    expect(blend.globe).toBeCloseTo(Math.min((five.world + five.region) / 2, five.region - 0.75), 9);
    expect(blend.mercator).toBeCloseTo(five.region - 0.25, 9);
    expect(blend.globe).toBeGreaterThan(five.world);
    for (const view of VIEW_NAMES) expect(five[view]).toBeGreaterThanOrEqual(blend.mercator);
    // A Región fitted at 6.1 (Monitoreo at 1920 × 1000): globe to 3.9, Mercator from 5.85.
    expect(globeBlendFromFits({ world: 1.7, region: 6.1, approach: 9.3, airfield: 14, ramp: 15.5 }))
      .toEqual({ globe: 3.9, mercator: expect.closeTo(5.85, 9) });
    // A small screen whose Región comes close to the world: the blend is at least half a zoom and the world all globe.
    const narrow = globeBlendFromFits({ world: 1.7, region: 2.6, approach: 6, airfield: 11, ramp: 12 });
    expect(narrow.globe).toBeGreaterThanOrEqual(1.7);
    expect(narrow.mercator - narrow.globe).toBeGreaterThanOrEqual(0.5 - 1e-9);
    // Without the world's fit (a Mercator map) or before the fits, no blend.
    expect(globeBlendFromFits(fitZooms(cameraForWidth(1440), targets))).toBeNull();
    expect(globeBlendFromFits(null)).toBeNull();
  });

  it('the globe blend stays while it serves the fits, so an inset or a resize does not reload the map (perf lane, 2026-11-28)', () => {
    // Monitoreo at 1920 × 1000: a new blend goes flat half a zoom earlier than the fits' (3.9 / 5.85), globe to 3.65.
    const fits = { world: 1.7, region: 6.1, approach: 9.3, airfield: 14, ramp: 15.5 };
    const blend = stableGlobeBlend(null, fits);
    expect(blend).toEqual({ globe: expect.closeTo(3.65, 9), mercator: expect.closeTo(5.35, 9) });
    expect(blend.globe).toBeGreaterThan(fits.world);
    // The inspector or the board take up to half a zoom from the fits, a resize gives some back: the same object.
    expect(stableGlobeBlend(blend, { ...fits, world: 1.4, region: 5.65 })).toBe(blend);
    expect(stableGlobeBlend(blend, { ...fits, world: 2.2, region: 6.5 })).toBe(blend);
    expect(stableGlobeBlend(blend, fits)).toBe(blend);
    // The style's fallback serves that Monitoreo: its first fits set nothing.
    expect(stableGlobeBlend(GLOBE_BLEND_ZOOMS, fits)).toBe(GLOBE_BLEND_ZOOMS);
    // Región no longer all Mercator, the world no longer all globe, or too far from the fits: a new blend that serves.
    for (const moved of [{ ...fits, region: 5.5 }, { ...fits, world: 4 }, { ...fits, region: 7.5 }]) {
      const next = stableGlobeBlend(blend, moved);
      expect(next).not.toEqual(blend);
      expect(next.globe).toBeGreaterThanOrEqual(moved.world);
      expect(next.mercator).toBeLessThanOrEqual(moved.region - 0.25);
      expect(stableGlobeBlend(next, moved)).toBe(next);
    }
    // A blend that is not two finite zooms in order is replaced; without the fits the current one stays.
    expect(stableGlobeBlend({ globe: 5, mercator: 4 }, fits)).toEqual(blend);
    expect(stableGlobeBlend(blend, null)).toBe(blend);
    expect(stableGlobeBlend(null, null)).toBeNull();
  });

  // MapLibre 6.16's Mercator constrain (mercator_transform.ts: defaultConstrain) on a map without world copies and the
  // default latitude range: the room the padding leaves may not reach past the world's square.
  const mercatorConstrain = ([lng, lat], zoom, { width, height, padding }) => {
    const world = 512 * 2 ** zoom;
    const roomWidth = width - padding.left - padding.right;
    const roomHeight = height - padding.top - padding.bottom;
    const max = 85.051129;
    const yOf = latitude => (1 - Math.log(Math.tan(Math.PI / 4 + toRadians(latitude) / 2)) / Math.PI) / 2 * world;
    const [minY, maxY] = [yOf(max), yOf(-max)];
    const minX = 0;
    const maxX = world;
    if (maxX - minX < roomWidth || maxY - minY < roomHeight) return { moved: true };
    let x = ((lng + 180) / 360) * world;
    let y = yOf(lat);
    if (x - roomWidth / 2 < minX) x = minX + roomWidth / 2;
    if (x + roomWidth / 2 > maxX) x = maxX - roomWidth / 2;
    if (y - roomHeight / 2 < minY) y = minY + roomHeight / 2;
    if (y + roomHeight / 2 > maxY) y = maxY - roomHeight / 2;
    return { lng: (x / world) * 360 - 180, y, expectedY: yOf(lat) };
  };

  // QA of 29 November 2026 (MON, «0 Mundo»): at 1920 × 1080 the globe opened on 54.9° W, the clamp of the Mercator the
  // globe blends from moving the centre of zoom 1.7 in a room wider than the world.
  it('the world camera keeps its centre at 1366, 1440 and 1920 (worldCameraZoom)', () => {
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    // Monitoreo's board on the left and the control column on the right, and the map without panels.
    const rooms = [
      { width: 1366, height: 768, padding: { top: 0, right: 64, bottom: 0, left: 360 } },
      { width: 1440, height: 900, padding: { top: 0, right: 64, bottom: 0, left: 380 } },
      { width: 1920, height: 1080, padding: { top: 0, right: 64, bottom: 0, left: 420 } },
      { width: 1920, height: 1080, padding: none },
      { width: 1366, height: 768, padding: none },
    ];
    // The report: the camera's own zoom at 1920 moves the centre to about 55° W.
    expect(mercatorConstrain(WORLD_CAMERA.center, WORLD_CAMERA.zoom, rooms[2]).lng).toBeGreaterThan(-60);
    for (const room of rooms) {
      const label = `${room.width} ${JSON.stringify(room.padding)}`;
      const zoom = worldCameraZoom(WORLD_CAMERA.zoom, { center: WORLD_CAMERA.center, viewport: room, padding: room.padding });
      expect(zoom, label).toBeGreaterThanOrEqual(WORLD_CAMERA.zoom);
      // Still a world: far from Región and inside the globe of the blend.
      expect(zoom, label).toBeLessThan(GLOBE_BLEND_ZOOMS.globe);
      const kept = mercatorConstrain(WORLD_CAMERA.center, zoom, room);
      expect(kept.lng, label).toBeCloseTo(WORLD_CAMERA.center[0], 9);
      expect(kept.y, label).toBeCloseTo(kept.expectedY, 9);
    }
    // A room the camera's zoom already serves keeps it.
    const small = { width: 900, height: 700 };
    expect(worldCameraZoom(WORLD_CAMERA.zoom, { viewport: small, padding: none })).toBe(WORLD_CAMERA.zoom);
    // No size (or no room) leaves the camera's zoom; fitZooms carries the zoom of the room.
    expect(worldCameraZoom(1.7, { viewport: null })).toBe(1.7);
    expect(worldCameraZoom(1.7, { viewport: { width: 400, height: 300 }, padding: { left: 400 } })).toBe(1.7);
    expect(worldCameraZoom(Number.NaN, { viewport: small })).toBeNaN();
    const targets = presetTargets({ stands: STANDS });
    const room = rooms[2];
    const fits = fitZooms(cameraForWidth(1440), targets, { world: true, viewport: room, padding: room.padding });
    expect(fits.world).toBeCloseTo(worldCameraZoom(WORLD_CAMERA.zoom, { viewport: room, padding: room.padding }), 12);
    expect(fits.world).toBeGreaterThan(WORLD_CAMERA.zoom);
    expect(fitZooms(cameraForWidth(1440), targets, { world: true }).world).toBe(WORLD_CAMERA.zoom);
  });

  it('M8: the world view and the RD framing sit outside the four views, whose fits and thresholds stay the same', () => {
    expect(WORLD_VIEW).toBe('world');
    expect(MAP_VIEWS).toEqual(['world', 'region', 'approach', 'airfield', 'ramp']);
    expect(VIEW_NAMES).toEqual(['region', 'approach', 'airfield', 'ramp']);
    expect(RD_FRAMING).toBe('rd');
    // The Dominican Republic and Puerto Rico; Punta Cana is inside.
    expect(RD_BOUNDS).toEqual([[-72.1, 17.3], [-65.2, 20.1]]);
    expect(isInBounds(PUJ_ARP, RD_BOUNDS)).toBe(true);
    expect(isInBounds([-66.0018, 18.4394], RD_BOUNDS)).toBe(true);
    // The world camera looks at the globe from afar, centred near the Dominican Republic.
    expect(WORLD_CAMERA.zoom).toBeGreaterThanOrEqual(1.5);
    expect(WORLD_CAMERA.zoom).toBeLessThanOrEqual(2);
    expect(distanceNm(WORLD_CAMERA.center, PUJ_ARP)).toBeLessThan(150);

    const targets = presetTargets({ stands: STANDS });
    expect(targets.world).toEqual({ center: [...WORLD_CAMERA.center], zoom: WORLD_CAMERA.zoom, pitch: 0, bearing: 0 });
    expect(targets.rd).toEqual({ bounds: [[-72.1, 17.3], [-65.2, 20.1]], pitch: 0, bearing: 0 });
    expect(targetFor(targets, 'world')).toBe(targets.world);
    expect(targetFor(targets, 'rd')).toBe(targets.rd);
    expect(targetFor(targets, 'mars')).toBeNull();
    expect(targetCenter(targets.world)).toEqual([...WORLD_CAMERA.center]);
    expect(targetCenter(targets.rd)).toEqual(boundsCenter(RD_BOUNDS));
    expect(targetCenter(null)).toBeNull();

    // Without `world` the fits are the four, as before; with it they carry the world's fixed zoom too.
    const four = fitZooms(cameraForWidth(1440), targets);
    expect(Object.keys(four)).toEqual(VIEW_NAMES);
    const five = fitZooms(cameraForWidth(1440), targets, { world: true });
    expect(five).toEqual({ ...four, world: WORLD_CAMERA.zoom });
    expect(thresholdsFromFits(five)).toEqual(thresholdsFromFits(four));
    expect(sameFits(four, five)).toBe(false);
    expect(sameFits(five, { ...five })).toBe(true);
    expect(fitZooms(cameraForWidth(1440), { ...targets, world: null }, { world: true })).toBeNull();

    // The selector: the world below half way between its zoom and the region fit; the four as before elsewhere.
    const boundary = (five.world + five.region) / 2;
    expect(presetForZoom(five.world, five)).toBe('world');
    expect(presetForZoom(boundary - 0.01, five)).toBe('world');
    expect(presetForZoom(boundary + 0.01, five)).toBe('region');
    expect(presetForZoom(boundary - 0.01, four)).toBe('region');
    for (const zoom of [five.region, five.approach, five.airfield, five.ramp, 22]) {
      expect(presetForZoom(zoom, five)).toBe(presetForZoom(zoom, four));
    }
    // The RD framing reads as Región on the selector.
    const rdZoom = cameraForWidth(1440)(targets.rd.bounds, { bearing: 0 }).zoom;
    expect(presetForZoom(rdZoom, five)).toBe('region');
    // Flat and north-up, also in 3D.
    expect(cameraAngles('world', '3d')).toEqual({ pitch: 0, bearing: 0 });
    expect(cameraAngles('rd', '3d')).toEqual({ pitch: 0, bearing: 0 });
  });

  it('M8: Monitoreo opens on the RD framing unless its flight is on approach', () => {
    expect(defaultFlightView(null, { wide: 'rd' })).toBe('rd');
    expect(defaultFlightView({ latitude: 18.6, longitude: -68.4 }, { wide: 'rd' })).toBe('approach');
    expect(defaultFlightView(null)).toBe('region');
  });
});

// QA of 2026-11-28 (MON-02, MON-03, MON-14): the fit the engine uses while the globe of Monitoreo is drawn.
describe('mercatorCameraForBounds', () => {
  const mercatorY = lat => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  // Where `[lng, lat]` falls on a `width` px map whose camera is `camera`, with its padding (the centre sits in the
  // middle of the padded area, as MapLibre puts it).
  const pixelOf = ([lng, lat], camera, { width, height }) => {
    const world = 512 * 2 ** camera.zoom;
    const middleX = camera.padding.left + (width - camera.padding.left - camera.padding.right) / 2;
    const middleY = camera.padding.top + (height - camera.padding.top - camera.padding.bottom) / 2;
    return {
      x: middleX + ((lng - camera.center[0]) / 360) * world,
      y: middleY + (mercatorY(lat) - mercatorY(camera.center[1])) * world,
    };
  };

  it('frames the RD box inside the room the board and the control column leave, at 1366, 1440 and 1920', () => {
    for (const [width, height] of [[1366, 768], [1440, 900], [1920, 1080]]) {
      const padding = { top: 0, right: 112, bottom: 0, left: 404 };
      const camera = mercatorCameraForBounds(RD_BOUNDS, { width, height, padding });
      expect(camera.bearing).toBe(0);
      expect(camera.padding).toEqual(padding);
      const west = pixelOf(RD_BOUNDS[0], camera, { width, height });
      const east = pixelOf(RD_BOUNDS[1], camera, { width, height });
      // Barahona and Cabo Rojo (the west of the box) right of the board, San Juan (its east) left of the column.
      expect(west.x, `${width}`).toBeGreaterThanOrEqual(404 - 1e-6);
      expect(east.x, `${width}`).toBeLessThanOrEqual(width - 112 + 1e-6);
      expect(west.y, `${width}`).toBeLessThanOrEqual(height + 1e-6);
      expect(east.y, `${width}`).toBeGreaterThanOrEqual(-1e-6);
      // It fills the room across, the box being wider than tall.
      expect(east.x - west.x).toBeCloseTo(width - 404 - 112, 6);
    }
  });

  it('fills the tighter side, caps the zoom and answers null without room or a box', () => {
    const tall = [[-68.5, 18], [-68.4, 19]];
    const camera = mercatorCameraForBounds(tall, { width: 1440, height: 900, padding: { top: 60, bottom: 160 } });
    const top = pixelOf(tall[1], camera, { width: 1440, height: 900 });
    const bottom = pixelOf(tall[0], camera, { width: 1440, height: 900 });
    expect(top.y).toBeCloseTo(60, 6);
    expect(bottom.y).toBeCloseTo(900 - 160, 6);
    expect(camera.center[0]).toBeCloseTo(-68.45, 9);
    expect(mercatorCameraForBounds(tall, { width: 1440, height: 900, maxZoom: 5 }).zoom).toBe(5);
    expect(mercatorCameraForBounds(tall, { width: 1440, height: 900, padding: { left: 800, right: 700 } })).toBeNull();
    expect(mercatorCameraForBounds(null, { width: 1440, height: 900 })).toBeNull();
    expect(mercatorCameraForBounds(tall, { width: 0, height: 900 })).toBeNull();
  });
});

describe('a map fixed on the airport (M9)', () => {
  it('centres a box on a point by growing it to the smallest box centred there that holds it', () => {
    const box = [[-68.4, 18.5], [-68.3, 18.6]];
    const centred = centredBounds(box, [-68.38, 18.55]);
    // 0.08° to the east edge is the farther side, so the west edge moves out to 0.08° as well.
    expect(centred[0][0]).toBeCloseTo(-68.46, 12);
    expect(centred[0][1]).toBeCloseTo(18.5, 12);
    expect(centred[1][0]).toBeCloseTo(-68.3, 12);
    expect(centred[1][1]).toBeCloseTo(18.6, 12);
    expect(centredBounds(box, null)).toBe(box);
    expect(centredBounds(box, [Number.NaN, 18.5])).toBe(box);
    const airfield = presetTargets({ layout: MDPC_LAYOUT, airfieldCentre: PUJ_ARP }).airfield.bounds;
    expect(boundsCenter(airfield)[0]).toBeCloseTo(PUJ_ARP[0], 12);
    expect(boundsCenter(airfield)[1]).toBeCloseTo(PUJ_ARP[1], 12);
    // Without a centre the airfield is the layout box plus 300 m, as before.
    expect(presetTargets({ layout: MDPC_LAYOUT }).airfield.bounds).toEqual(airfieldBounds({ layout: MDPC_LAYOUT }));
  });

  it('holds the camera in the airfield box plus 3 km and never under zoom 13', () => {
    const lock = airportLockBounds({ layout: MDPC_LAYOUT });
    const [west, south, east, north] = MDPC_LAYOUT.meta.bbox;
    expect(northSouthMetres(lock[0][1], south)).toBeCloseTo(AIRPORT_LOCK_MARGIN_M, 0);
    expect(northSouthMetres(north, lock[1][1])).toBeCloseTo(AIRPORT_LOCK_MARGIN_M, 0);
    expect(eastWestMetres(lock[0][0], west, north)).toBeGreaterThanOrEqual(AIRPORT_LOCK_MARGIN_M - 1);
    expect(eastWestMetres(east, lock[1][0], north)).toBeGreaterThanOrEqual(AIRPORT_LOCK_MARGIN_M - 1);
    expect(airportLockOptions({ layout: MDPC_LAYOUT })).toEqual({ maxBounds: lock, minZoom: AIRPORT_LOCK_MIN_ZOOM });
    expect(AIRPORT_LOCK_MIN_ZOOM).toBe(13);
    // While it follows an aircraft the lock lets go, and the zoom reaches 22 (review of 2026-11-28).
    expect(airportFollowLimits()).toEqual({ maxBounds: null, minZoom: null, maxZoom: AIRPORT_FOLLOW_MAX_ZOOM });
    expect(AIRPORT_FOLLOW_MAX_ZOOM).toBe(22);
    // Without a layout the 1.5 NM ring around the ARP stands in for the airfield box.
    expect(isInBounds(PUJ_ARP, airportLockBounds())).toBe(true);
  });

  it('tiltedFitZoom lowers a tilted view just enough for its near corners to fit the room (PAN-08)', () => {
    // A box wider than the room: the width binds, as Rampa's terminals do on a laptop.
    const bounds = [[-68.40, 18.564], [-68.33, 18.572]];
    const viewport = { width: 1366, height: 768 };
    const padding = { top: 56, right: 112, bottom: 48, left: 0 };
    // Flat, or without a size or a box, the fit stays.
    expect(tiltedFitZoom(16, { bounds, pitch: 0, viewport, padding })).toBe(16);
    expect(tiltedFitZoom(16, { bounds, pitch: 55, viewport: null, padding })).toBe(16);
    expect(tiltedFitZoom(16, { pitch: 55, viewport, padding })).toBe(16);
    expect(tiltedFitZoom(Number.NaN, { bounds, pitch: 55, viewport, padding })).toBeNaN();
    // The zoom at which the box, at the bearing of the airport views, fills the free room flat.
    const turn = (-CAMERA_3D.ramp.bearing * Math.PI) / 180;
    const x = lng => (lng + 180) / 360;
    const y = lat => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
    const corners = [[-68.40, 18.572], [-68.33, 18.572], [-68.33, 18.564], [-68.40, 18.564]]
      .map(([lng, lat]) => [x(lng), y(lat)])
      .map(([px, py]) => [px * Math.cos(turn) - py * Math.sin(turn), px * Math.sin(turn) + py * Math.cos(turn)]);
    const span = values => Math.max(...values) - Math.min(...values);
    const free = { width: 1366 - 112, height: 768 - 56 - 48 };
    const flat = Math.log2(Math.min(free.width / span(corners.map(([cx]) => cx)), free.height / span(corners.map(([, cy]) => cy))) / 512);
    const airfield = tiltedFitZoom(flat, { bounds, bearing: CAMERA_3D.ramp.bearing, pitch: CAMERA_3D.airfield.pitch, viewport, padding });
    const ramp = tiltedFitZoom(flat, { bounds, bearing: CAMERA_3D.ramp.bearing, pitch: CAMERA_3D.ramp.pitch, viewport, padding });
    // A steeper tilt asks for more room, and never as much as the 0.75 zoom between two views' fits.
    expect(airfield).toBeLessThan(flat);
    expect(ramp).toBeLessThan(airfield);
    expect(flat - ramp).toBeLessThan(0.6);
    expect([flat - airfield, flat - ramp].map(step => Number(step.toFixed(2)))).toEqual([0.19, 0.24]);
    // Never more than 0.25 below: the stand polygons and codes start 0.3 below the airfield and ramp fits.
    expect(TILT_FIT_MAX_DROP).toBe(0.25);
    const wide = [[-68.45, 18.566], [-68.28, 18.57]];
    expect(tiltedFitZoom(flat - 1, { bounds: wide, bearing: -17, pitch: 55, viewport, padding }))
      .toBeGreaterThanOrEqual(flat - 1 - TILT_FIT_MAX_DROP);
    // A box with room to spare keeps its zoom: the tilt shortens it on screen more than it widens its near edge.
    const tall = [[-68.37, 18.55], [-68.36, 18.59]];
    expect(tiltedFitZoom(12, { bounds: tall, bearing: -17, pitch: 55, viewport, padding })).toBe(12);
    // At that zoom the near corners of the tilted box, magnified by D / (D − d·sin pitch), are inside the free room.
    const distance = 384 / Math.tan((36.87 * Math.PI) / 360);
    const worldSize = 512 * 2 ** ramp;
    const [halfWidth, halfHeight] = [span(corners.map(([cx]) => cx)), span(corners.map(([, cy]) => cy))]
      .map(size => (size * worldSize) / 2);
    const sin = Math.sin((55 * Math.PI) / 180);
    const cos = Math.cos((55 * Math.PI) / 180);
    expect((distance * halfWidth) / (distance - halfHeight * sin)).toBeLessThanOrEqual(free.width / 2 + 1e-6);
    expect((distance * halfHeight * cos) / (distance - halfHeight * sin)).toBeLessThanOrEqual(free.height / 2 + 1e-6);
  });

  it('keeps Aeródromo and Rampa in 3D above the stand polygon and code thresholds of the PUJ layout (PAN-08)', () => {
    // MapLibre's fit of a turned box in Mercator: the box's corners turned by the bearing, their envelope in the room.
    const x = lng => (lng + 180) / 360;
    const y = lat => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
    const span = values => Math.max(...values) - Math.min(...values);
    const fitter = (viewport, padding) => (bounds, { bearing = 0 } = {}) => {
      const [[west, south], [east, north]] = bounds;
      const turn = (-bearing * Math.PI) / 180;
      const corners = [[west, north], [east, north], [east, south], [west, south]]
        .map(([lng, lat]) => [x(lng), y(lat)])
        .map(([px, py]) => [px * Math.cos(turn) - py * Math.sin(turn), px * Math.sin(turn) + py * Math.cos(turn)]);
      const free = { width: viewport.width - padding.left - padding.right, height: viewport.height - padding.top - padding.bottom };
      const scale = Math.min(free.width / span(corners.map(([cx]) => cx)), free.height / span(corners.map(([, cy]) => cy)));
      return { zoom: Math.log2(scale / 512) };
    };
    const targets = presetTargets({ layout: MDPC_LAYOUT });
    const screens = [
      { viewport: { width: 1366, height: 768 }, padding: { top: 56, right: 112, bottom: 48, left: 0 } },
      { viewport: { width: 1440, height: 900 }, padding: { top: 56, right: 112, bottom: 48, left: 360 } },
      { viewport: { width: 1920, height: 1080 }, padding: { top: 56, right: 112, bottom: 48, left: 360 } },
    ];
    for (const { viewport, padding } of screens) {
      const label = `${viewport.width} × ${viewport.height}`;
      const fit = fitter(viewport, padding);
      const fits = fitZooms(fit, targets);
      const thresholds = thresholdsFromFits(fits);
      for (const [view, threshold] of [['airfield', 'polygons'], ['ramp', 'codes']]) {
        const { bounds } = targets[view];
        const { bearing, pitch } = CAMERA_3D[view];
        const turned = fit(bounds, { bearing }).zoom;
        const zoom = tiltedFitZoom(turned, { bounds, bearing, pitch, viewport, padding, flatZoom: fits[view] });
        expect(zoom, `${label} ${view}`).toBeGreaterThanOrEqual(fits[view] - TILT_FIT_MAX_DROP - 1e-9);
        expect(zoom, `${label} ${view}`).toBeGreaterThan(thresholds[threshold]);
        expect(zoom, `${label} ${view}`).toBeLessThanOrEqual(fits[view]);
      }
    }
    // Measured from the turned fit alone, Aeródromo at 1366 × 768 fell under its polygon threshold: the turn costs zoom.
    const [{ viewport, padding }] = screens;
    const fit = fitter(viewport, padding);
    const { bounds } = targets.airfield;
    const turned = fit(bounds, { bearing: CAMERA_3D.airfield.bearing }).zoom;
    const unclamped = tiltedFitZoom(turned, { bounds, ...CAMERA_3D.airfield, viewport, padding });
    expect(unclamped).toBeLessThan(thresholdsFromFits(fitZooms(fit, targets)).polygons);
  });
});

describe('the traffic in sight round the aircraft followed in 3D (SEG-02)', () => {
  // At cruise, pitch 72 and the pivot 11.6 km up, the QA read a box of 0.001° under the camera (2026-11-28).
  const speck = [[-70.156, 17.462], [-70.155, 17.463]];
  const aircraft = [-70.141, 17.5];

  it('takes in the box round the followed aircraft, beside the area in sight', () => {
    expect(isInBounds(aircraft, speck)).toBe(false);
    const zone = withFollowedZone(speck, aircraft, 10_000);
    expect(isInBounds(aircraft, zone)).toBe(true);
    expect(isInBounds(speck[0], zone) && isInBounds(speck[1], zone)).toBe(true);
    // 10 km every way (destinationPoint takes NM): a neighbour 9 km east and one 9 km south are in; one 12 km north is not.
    expect(isInBounds(destinationPoint(aircraft, 90, 9 / 1.852), zone)).toBe(true);
    expect(isInBounds(destinationPoint(aircraft, 180, 9 / 1.852), zone)).toBe(true);
    expect(isInBounds(destinationPoint(aircraft, 0, 12 / 1.852), zone)).toBe(false);
  });

  it('keeps the zone as it is without an aircraft, and null (everything) as null', () => {
    expect(withFollowedZone(speck, null, 10_000)).toBe(speck);
    expect(withFollowedZone(speck, [Number.NaN, 17.5], 10_000)).toBe(speck);
    expect(withFollowedZone(null, aircraft, 10_000)).toBeNull();
  });
});

describe('the centre of a camera framed in a padding the map does not have (R4-SEGUIR)', () => {
  const mapPadding = { top: 12, right: 72, bottom: 40, left: 652 };
  it('is the centre itself when the paddings match, and moves away from the room a wider padding takes', () => {
    expect(centerForPadding([-68.36, 18.57], { zoom: 9, padding: mapPadding, mapPadding })).toEqual([-68.36, 18.57]);
    // 372 px more at the top (the docked data block): the point is drawn 186 px lower, so the camera looks 186 px north.
    const top = centerForPadding([-68.36, 18.57], { zoom: 9, padding: { ...mapPadding, top: 384 }, mapPadding });
    expect(top[0]).toBeCloseTo(-68.36, 9);
    expect(top[1]).toBeGreaterThan(18.57);
    const pxPerDegLat = (512 * 2 ** 9) / 360 / Math.cos(toRadians(18.57));
    expect((top[1] - 18.57) * pxPerDegLat).toBeCloseTo(186, 0);
    // 344 px more at the left: the camera looks 172 px west.
    const left = centerForPadding([-68.36, 18.57], { zoom: 9, padding: { ...mapPadding, left: 996 }, mapPadding });
    expect(left[1]).toBeCloseTo(18.57, 9);
    expect((-68.36 - left[0]) * ((512 * 2 ** 9) / 360)).toBeCloseTo(172, 6);
  });

  it('turns the shift with the bearing, as MapLibre turns a padding offset', () => {
    // Bearing 90 (east up): 186 px down on screen is 186 px west on the ground, so the camera looks east.
    const turned = centerForPadding([-68.36, 18.57], { zoom: 9, bearing: 90, padding: { ...mapPadding, top: 384 },
      mapPadding });
    expect(turned[1]).toBeCloseTo(18.57, 6);
    expect((-68.36 - turned[0]) * ((512 * 2 ** 9) / 360)).toBeCloseTo(-186, 4);
  });
});
