// The measures of the aircraft drawn by code (Modelos 3D v2, PR 7; aircraft/codeAirframe.js): the Boeing 767-300ER, the
// Beechcraft 1900D and the Challenger 350, which have no model with a licence the app can use (docs/adr/0043). Metres
// and degrees; `s` is measured from the nose, x from the centre line, z from the ground with the gear down. Pure data.
//
// Lengths, spans, heights and fuselage widths are those of aircraft/types.js (the manufacturers' general dimensions).
// `published` lists the other figures taken from public specifications as recalled when this was written (no document
// was at hand); every other number (`estimated`) was drawn by eye from the types' public three-view proportions so that
// the published ones hold. No shape here comes from another model.

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/**
 * The aircraft drawn by code by ICAO designator:
 * - `body`: the fuselage's stations `[s, top, bottom, widest line, half width]` (codeShapes.js: createBody), `rows` how
 *   its skin is cut along (`[from, to, count]` of the hero); `fairing` the wing's, alike, `fairingPower` its squareness;
 * - `panes`: the cockpit's glass on the right side: `front` the windscreen, `[x, bottom, top]` of its edge beside the
 *   centre post (its outer edge meets the first side pane), `side` the panes' corners `[s, z]` seen from the side: lower
 *   ahead, upper ahead, upper behind, lower behind; `frameM` the posts' width;
 * - `wing`, `stab` (`stations` of codeShapes.js: createSurface), `fin` (its stations climb z), `camber`;
 * - `slats` `[fromX, toX]`, `flaps` `{ span, from, travelM, angleDeg }` (`from` the share of the chord), `aileron`,
 *   `spoilers` `{ span, count }`, `tracks` the x of the flap tracks' fairings;
 * - `turbofan` (`core` the core nozzle's radii ahead and behind and its length past the cowl, `pylon` its sections from the
 *   nacelle up or from the fuselage out) or `propeller`, `gear`, `lights` and the type's own extras.
 */
export const CODE_AIRCRAFT = deepFreeze({
  // Boeing 767-300ER, basic wing (47.57 m, no winglets), CF6-80C2 nacelles.
  B763: {
    name: 'Boeing 767-300ER',
    published: 'fuselaje de 53,67 × 5,03 × 5,41 m; estabilizador de 18,62 m; batalla de 22,76 m y vía de 9,30 m; motores a '
      + '7,92 m del eje; flecha de 31,5° a un cuarto de la cuerda; bogies de cuatro ruedas, slats, flaps, seis spoilers por '
      + 'ala y reversas de cascada',
    estimated: 'el perfil del morro y del cono de cola, la planta de alas y colas, espesores y diedros, las góndolas (2,84 m '
      + 'de diámetro), las patas y sus compuertas, los recorridos y las luces',
    body: [
      [0, 4.05, 4.05, 4.05, 0], [0.25, 4.5, 3.66, 4.05, 0.42], [0.7, 4.86, 3.36, 4.08, 0.74], [1.3, 5.2, 3.08, 4.15, 1.06],
      [2, 5.62, 2.84, 4.25, 1.38], [2.6, 6.15, 2.68, 4.36, 1.62], [3.2, 6.62, 2.55, 4.48, 1.83], [4, 7.02, 2.42, 4.63, 2.06],
      [5, 7.29, 2.31, 4.79, 2.26], [6.5, 7.48, 2.21, 4.95, 2.42], [8.5, 7.56, 2.15, 5.045, 2.515],
      [33.5, 7.56, 2.15, 5.045, 2.515], [37, 7.56, 2.45, 5.1, 2.5], [41, 7.53, 3.12, 5.32, 2.27], [45, 7.42, 3.98, 5.68, 1.8],
      [49, 7.1, 4.98, 6.02, 1.15], [52, 6.66, 5.72, 6.18, 0.56], [53.3, 6.36, 5.98, 6.17, 0.24], [53.67, 6.24, 6.06, 6.15, 0.1],
    ],
    rows: [[0, 8.5, 34], [8.5, 33.5, 16], [33.5, 53.67, 26]],
    fairing: [
      [16.8, 2.75, 2.3, 2.6, 0.5], [18.5, 3.3, 2.06, 2.8, 2.2], [20.5, 3.7, 1.93, 2.9, 2.75], [24, 3.9, 1.9, 2.95, 3.08],
      [30.5, 3.85, 1.9, 2.95, 3.08], [32.8, 3.45, 2.02, 2.9, 2.5], [35.2, 2.9, 2.3, 2.7, 0.6],
    ],
    fairingPower: 3.4,
    panes: {
      front: [0.05, 5.6, 6.3],
      side: [
        [[2.62, 5.52], [3, 6.24], [3.62, 6.3], [3.5, 5.47]],
        [[3.62, 5.47], [3.74, 6.3], [4.2, 6.16], [4.3, 5.52]],
      ],
      frameM: 0.055,
    },
    wing: [
      { x: 0, z: 2.8, s: 18.95, chord: 11.6, thick: 0.15, cantDeg: 6, twistDeg: 2.5 },
      { x: 2.5, z: 3.06, s: 20.61, chord: 10.1, thick: 0.142, cantDeg: 6, twistDeg: 2 },
      { x: 7.92, z: 3.63, s: 24.2, chord: 6.7, thick: 0.115, cantDeg: 6, twistDeg: 0.5 },
      { x: 15.8, z: 4.46, s: 29.42, chord: 4.5, thick: 0.105, cantDeg: 6.5, twistDeg: -0.8 },
      { x: 23.2, z: 5.38, s: 34.32, chord: 2.48, thick: 0.1, cantDeg: 8, twistDeg: -2 },
      { x: 23.6, z: 5.44, s: 34.72, chord: 2.02, thick: 0.09, cantDeg: 9, twistDeg: -2 },
      { x: 23.785, z: 5.47, s: 35.32, chord: 1.1, thick: 0.08, cantDeg: 10, twistDeg: -2 },
    ],
    camber: 0.012,
    slats: [[3.2, 6.6], [9.4, 22.6]],
    flaps: [
      { name: 'interior', span: [2.95, 7], from: 0.72, travelM: 0.95, angleDeg: 33 },
      { name: 'exterior', span: [9.1, 16.6], from: 0.73, travelM: 0.7, angleDeg: 32 },
    ],
    ailerons: [[7.15, 8.95], [17, 22.2]],
    spoilers: [{ name: 'interiores', span: [3.3, 6.7], count: 2 }, { name: 'exteriores', span: [9.3, 16.3], count: 4 }],
    tracks: [5.1, 11.4, 14.9],
    stab: [
      { x: 0, z: 5.92, s: 46.05, chord: 6.15, thick: 0.105, cantDeg: 7 },
      { x: 8.9, z: 7.01, s: 52.5, chord: 2.3, thick: 0.09, cantDeg: 7 },
      { x: 9.31, z: 7.06, s: 53.28, chord: 1.66, thick: 0.08, cantDeg: 7 },
    ],
    elevator: [1.7, 8.8],
    fin: [
      { z: 7.05, s: 40.1, chord: 10.4, thick: 0.1 }, { z: 7.75, s: 42.15, chord: 8.5, thick: 0.1 },
      { z: 15.3, s: 49.75, chord: 3.35, thick: 0.09 }, { z: 15.7, s: 50.35, chord: 2.75, thick: 0.085 },
      { z: 15.85, s: 51, chord: 1.9, thick: 0.08 },
    ],
    rudder: [8.1, 15.2],
    turbofan: {
      x: 7.92, z: 2.22, s: 19.7, radius: 1.42, cowlM: 4.55, sleeveM: 1.35, slideM: 0.62, core: [0.86, 0.6, 1.95], plugM: 0.8,
      blades: 38, bladesLow: 19, mount: 'wing', pylonM: 0.42,
      pylon: [[0.55, 21.5, 27.2], [1.2, 21.1, 28.2], [1.5, 22.8, 28.4]],
    },
    gear: {
      nose: { s: 5.95, pivotZ: 3.3, wheelM: 0.47, widthM: 0.34, across: [-0.3, 0.3], retractDeg: 91, strutM: 0.11,
        bay: [2.45, 6.35], bayHalf: 0.6, openFrom: 5.3 },
      main: { x: 4.65, s: 28.71, pivotZ: 3.24, wheelM: 0.585, widthM: 0.46, across: [-0.57, 0.57], along: [-0.71, 0.71],
        retractDeg: 82, strutM: 0.16, door: { s: [27.25, 30.15], x: [0.95, 2.5], angleDeg: 80 }, legDoor: { x: 0.21, z: [1.5, 3.1], half: 0.55 } },
    },
    lights: { landing: [2.95, 3.12], beaconS: [21.5, 24.5], logo: [5.6, 0.45], wingLight: [17.6, 5.1] },
    aerials: [[11.5, 'top'], [31, 'top'], [12.5, 'bottom'], [35, 'bottom']],
  },
  // Beechcraft 1900D: the stand-up cabin, the winglets, the tailplane's taillets, the stabilons and the ventral fins.
  B190: {
    name: 'Beechcraft 1900D',
    published: 'batalla de 7,25 m y vía de 5,23 m; estabilizador de 5,63 m; hélices Hartzell de cuatro palas y 2,78 m a 0,35 m '
      + 'del suelo; ruedas principales dobles que se recogen hacia delante en las góndolas y la de morro hacia atrás; '
      + 'winglets, taillets, estabilones y aletas ventrales',
    estimated: 'el perfil del fuselaje (1,60 × 2,08 m), la planta de alas y colas, las góndolas y los escapes, las patas y '
      + 'sus compuertas, los recorridos y las luces',
    body: [
      [0, 1.42, 1.42, 1.42, 0], [0.12, 1.57, 1.28, 1.42, 0.15], [0.5, 1.76, 1.12, 1.42, 0.32], [1, 1.9, 1.01, 1.43, 0.46],
      [1.7, 2.05, 0.92, 1.46, 0.6], [2.2, 2.16, 0.885, 1.49, 0.68], [2.7, 2.43, 0.86, 1.53, 0.735], [3.1, 2.65, 0.85, 1.56, 0.765],
      [3.7, 2.84, 0.84, 1.6, 0.79], [4.5, 2.92, 0.84, 1.64, 0.8], [12.2, 2.92, 0.84, 1.64, 0.8], [13.2, 2.9, 0.97, 1.7, 0.77],
      [14.4, 2.83, 1.27, 1.86, 0.64], [15.6, 2.72, 1.62, 2.07, 0.45], [16.5, 2.6, 1.9, 2.22, 0.27], [17.05, 2.48, 2.12, 2.28, 0.11],
      [17.2, 2.38, 2.2, 2.28, 0.05],
    ],
    rows: [[0, 4.5, 34], [4.5, 12.2, 10], [12.2, 17.2, 22]],
    fairing: [
      [7, 1.05, 0.86, 0.97, 0.3], [7.7, 1.2, 0.77, 1, 0.78], [8.6, 1.25, 0.75, 1, 0.86], [9.9, 1.2, 0.78, 1, 0.8],
      [11, 1.05, 0.88, 0.97, 0.25],
    ],
    fairingPower: 3,
    // Its titles over the windows: the measured place, clear of the propellers, falls on the cockpit.
    titles: { y0M: -0.7, lengthM: 3.4, z0M: 2.4, heightM: 0.28 },
    panes: {
      front: [0.035, 2.16, 2.5],
      side: [
        [[2.68, 2.13], [2.86, 2.46], [3.18, 2.46], [3.18, 2.04]],
      ],
      frameM: 0.035,
    },
    wing: [
      { x: 0, z: 1.04, s: 7.72, chord: 2.3, thick: 0.18, cantDeg: 6, twistDeg: 2 },
      { x: 2.61, z: 1.31, s: 7.86, chord: 2.18, thick: 0.17, cantDeg: 6, twistDeg: 1.5 },
      { x: 8.3, z: 1.91, s: 8.44, chord: 1.04, thick: 0.125, cantDeg: 6, twistDeg: -1 },
      { x: 8.56, z: 1.97, s: 8.58, chord: 0.88, thick: 0.11, cantDeg: 32, twistDeg: -1 },
      { x: 8.68, z: 2.1, s: 8.76, chord: 0.72, thick: 0.1, cantDeg: 66, twistDeg: 0 },
      { x: 8.815, z: 2.5, s: 9.12, chord: 0.38, thick: 0.09, cantDeg: 72, twistDeg: 0 },
      { x: 8.835, z: 2.56, s: 9.24, chord: 0.22, thick: 0.08, cantDeg: 72, twistDeg: 0 },
    ],
    camber: 0.02,
    slats: [],
    flaps: [
      { name: 'interior', span: [0.95, 2.05], from: 0.72, travelM: 0.22, angleDeg: 33 },
      { name: 'exterior', span: [3.2, 5.5], from: 0.73, travelM: 0.2, angleDeg: 33 },
    ],
    ailerons: [[5.7, 8.1]],
    spoilers: [],
    tracks: [],
    stab: [
      { x: 0, z: 4.57, s: 15.93, chord: 1.42, thick: 0.11, cantDeg: 0 },
      { x: 2.7, z: 4.57, s: 16.66, chord: 0.93, thick: 0.1, cantDeg: 0 },
      { x: 2.815, z: 4.57, s: 16.87, chord: 0.68, thick: 0.09, cantDeg: 0 },
    ],
    elevator: [0.2, 2.68],
    fin: [
      { z: 2.6, s: 11.7, chord: 4.95, thick: 0.045 }, { z: 2.98, s: 12.6, chord: 4.12, thick: 0.05 },
      { z: 3.16, s: 13.95, chord: 2.84, thick: 0.085 }, { z: 4.58, s: 15.68, chord: 1.62, thick: 0.1 },
    ],
    rudder: [2.95, 4.42],
    bullet: { z: 4.6, s: [15.25, 17.62], radius: 0.12 },
    propeller: {
      x: 2.615, z: 1.74, s: 5.36, radius: 1.39, blades: 4, chordM: 0.25, spinner: [4.98, 0.24],
      nacelle: [
        [5.48, 1.98, 1.46, 1.73, 0.26], [5.62, 2.05, 1.27, 1.7, 0.33], [6.1, 2.12, 1.16, 1.69, 0.42], [6.9, 2.15, 1.06, 1.67, 0.47],
        [7.8, 2.11, 0.99, 1.6, 0.48], [8.8, 1.93, 0.97, 1.5, 0.44], [9.7, 1.66, 1.02, 1.36, 0.32], [10.35, 1.42, 1.15, 1.29, 0.13],
        [10.55, 1.33, 1.24, 1.29, 0.04],
      ],
      exhaustS: 5.95, intake: { s: 5.44, z: 1.36, half: 0.2, tall: 0.09 },
    },
    gear: {
      nose: { s: 2.1, pivotZ: 1.42, wheelM: 0.25, widthM: 0.17, across: [0], retractDeg: -97, strutM: 0.045,
        bay: [1.85, 3.6], bayHalf: 0.17, openFrom: 1.85 },
      main: { x: 2.615, s: 9.35, pivotZ: 1.42, wheelM: 0.28, widthM: 0.17, across: [-0.16, 0.16], along: [0],
        retractDeg: 90, strutM: 0.06, forward: true, door: { s: [7.95, 9.6], half: 0.27, underZ: 1 } },
    },
    lights: { landing: [5.75, 6], beaconS: [6.4, 9.2], logo: null, wingLight: null, tailTop: true },
    aerials: [[6.8, 'top'], [9.8, 'top'], [6, 'bottom']],
    // Small fins: the taillets under the tailplane, the stabilons on the aft fuselage and the ventral pair.
    finlets: [
      { name: 'taillet', zone: 'stabiliser', stations: [{ x: 2.05, z: 4.55, s: 16.62, chord: 0.72, thick: 0.08, cantDeg: 90 },
        { x: 2.05, z: 3.98, s: 16.86, chord: 0.42, thick: 0.08, cantDeg: 90 }] },
      { name: 'estabilón', zone: 'stabiliser', stations: [{ x: 0.3, z: 1.9, s: 14.1, chord: 1.15, thick: 0.08, cantDeg: 0 },
        { x: 1.22, z: 1.9, s: 14.72, chord: 0.5, thick: 0.08, cantDeg: 0 }] },
      { name: 'ventral', zone: 'belly', stations: [{ x: 0.2, z: 1.75, s: 14.5, chord: 1.9, thick: 0.03, cantDeg: 55 },
        { x: 0.48, z: 1.33, s: 15.05, chord: 1.1, thick: 0.03, cantDeg: 55 }] },
    ],
  },
  // Bombardier Challenger 350: canted winglets, HTF7350 pods on the aft fuselage, a T-tail.
  CL35: {
    name: 'Bombardier Challenger 350',
    published: 'flecha de 27° a un cuarto de la cuerda, winglets inclinados, cola en T, dos HTF7350 en el fuselaje trasero con '
      + 'reversas, spoilers, ruedas dobles en las tres patas, tren principal de brazo tirado que se recoge hacia dentro; sin slats',
    estimated: 'el perfil del fuselaje (2,36 × 2,38 m), la planta de alas y colas, las góndolas, la batalla y la vía, las patas y '
      + 'sus compuertas, los recorridos y las luces',
    body: [
      [0, 1.62, 1.62, 1.62, 0], [0.12, 1.8, 1.45, 1.62, 0.18], [0.5, 2.02, 1.27, 1.62, 0.39], [1, 2.2, 1.13, 1.64, 0.59],
      [1.6, 2.41, 1.03, 1.68, 0.78], [2.1, 2.68, 0.97, 1.74, 0.91], [2.6, 2.94, 0.94, 1.82, 1.01], [3.1, 3.11, 0.92, 1.91, 1.09],
      [3.9, 3.24, 0.9, 2.02, 1.16], [4.8, 3.28, 0.9, 2.08, 1.18], [12.6, 3.28, 0.9, 2.08, 1.18], [14, 3.26, 1.02, 2.12, 1.13],
      [15.5, 3.18, 1.32, 2.25, 0.98], [17, 3.02, 1.72, 2.38, 0.72], [18.3, 2.83, 2.1, 2.47, 0.42], [19.3, 2.66, 2.34, 2.5, 0.16],
      [19.55, 2.58, 2.43, 2.5, 0.07],
    ],
    rows: [[0, 4.8, 34], [4.8, 12.6, 10], [12.6, 19.55, 22]],
    fairing: [
      [7.9, 1.05, 0.88, 0.98, 0.25], [8.9, 1.36, 0.7, 1, 1], [10, 1.6, 0.62, 1.06, 1.3], [13.2, 1.6, 0.62, 1.06, 1.3],
      [14.6, 1.3, 0.76, 1.02, 0.95], [15.7, 1.2, 1.02, 1.1, 0.25],
    ],
    fairingPower: 3.2,
    panes: {
      front: [0.035, 2.4, 2.84],
      side: [
        [[2.02, 2.36], [2.32, 2.8], [2.62, 2.79], [2.62, 2.26]],
      ],
      frameM: 0.04,
    },
    wing: [
      { x: 0, z: 0.97, s: 9.1, chord: 4.55, thick: 0.13, cantDeg: 2.5, twistDeg: 2 },
      { x: 1.2, z: 1.02, s: 9.78, chord: 3.9, thick: 0.125, cantDeg: 2.5, twistDeg: 1.5 },
      { x: 3.7, z: 1.13, s: 11.2, chord: 2.72, thick: 0.11, cantDeg: 2.5, twistDeg: 0.5 },
      { x: 9.85, z: 1.42, s: 14.72, chord: 1.32, thick: 0.1, cantDeg: 3, twistDeg: -1.5 },
      { x: 10.07, z: 1.46, s: 14.9, chord: 1.17, thick: 0.09, cantDeg: 30, twistDeg: -1 },
      { x: 10.2, z: 1.6, s: 15.12, chord: 1, thick: 0.085, cantDeg: 62, twistDeg: 0 },
      { x: 10.47, z: 2.32, s: 15.86, chord: 0.52, thick: 0.08, cantDeg: 70, twistDeg: 0 },
      { x: 10.5, z: 2.41, s: 16.05, chord: 0.33, thick: 0.07, cantDeg: 70, twistDeg: 0 },
    ],
    camber: 0.012,
    slats: [],
    flaps: [
      { name: 'interior', span: [1.32, 3.6], from: 0.74, travelM: 0.36, angleDeg: 30 },
      { name: 'exterior', span: [3.7, 6.9], from: 0.73, travelM: 0.3, angleDeg: 30 },
    ],
    ailerons: [[7.05, 9.6]],
    spoilers: [{ name: 'interior', span: [2, 3.5], count: 1 }, { name: 'exteriores', span: [3.8, 6.8], count: 3 }],
    tracks: [2.6, 4.6, 6.6],
    stab: [
      { x: 0, z: 5.98, s: 17.42, chord: 1.85, thick: 0.1, cantDeg: -1 },
      { x: 3.55, z: 5.92, s: 19.79, chord: 1.08, thick: 0.09, cantDeg: -1 },
      { x: 3.65, z: 5.918, s: 20.03, chord: 0.8, thick: 0.08, cantDeg: -1 },
    ],
    elevator: [0.25, 3.5],
    fin: [
      { z: 2.85, s: 13.2, chord: 5.65, thick: 0.06 }, { z: 3.32, s: 14.45, chord: 4.55, thick: 0.085 },
      { z: 5.97, s: 17.2, chord: 2.2, thick: 0.095 },
    ],
    rudder: [3.35, 5.8],
    bullet: { z: 5.99, s: [16.85, 19.65], radius: 0.13 },
    turbofan: {
      x: 1.92, z: 2.5, s: 13.55, radius: 0.63, cowlM: 3.15, sleeveM: 0.85, slideM: 0.34, core: [0.42, 0.34, 0.42], plugM: 0.3,
      blades: 22, bladesLow: 22, mount: 'body', pylonM: 0.2,
      pylon: [[0.75, 14.3, 17.2], [1.5, 14.45, 16.6]],
    },
    gear: {
      nose: { s: 2.95, pivotZ: 1.4, wheelM: 0.22, widthM: 0.13, across: [-0.13, 0.13], retractDeg: 93, strutM: 0.05,
        bay: [1.4, 3.25], bayHalf: 0.25, openFrom: 2.55 },
      main: { x: 1.62, s: 12.15, pivotZ: 1.05, wheelM: 0.33, widthM: 0.19, across: [-0.17, 0.17], along: [0.0],
        retractDeg: 90, strutM: 0.07, trailingM: 0.26, door: { s: [11.95, 12.85], x: [0.48, 1.02], angleDeg: 62 },
        legDoor: { x: 0.2, z: [0.69, 1], half: 0.24 } },
    },
    lights: { landing: [1.4, 1.62], beaconS: [6.8, 9.4], logo: null, wingLight: [8.2, 2], tailTop: true },
    aerials: [[6, 'top'], [8.8, 'top'], [7.2, 'bottom']],
  },
});

/** The types drawn by code with their own geometry, in the order of the laboratory's gallery. */
export const CODE_TYPES = Object.freeze(Object.keys(CODE_AIRCRAFT));

/** Whether a type is drawn by code with its own geometry. */
export const isCodeType = code => typeof code === 'string' && Object.hasOwn(CODE_AIRCRAFT, code);
