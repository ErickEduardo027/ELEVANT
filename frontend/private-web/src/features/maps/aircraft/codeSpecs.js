// The measures of the aircraft drawn by code (Modelos 3D v2, PR 7; aircraft/codeAirframe.js): the Boeing 767-300ER, the
// Beechcraft 1900D and the Challenger 350, which have no model with a licence the app can use (docs/adr/0043). Metres
// and degrees; `s` is measured from the nose, x from the centre line, z from the ground with the gear down. Pure data.
//
// Lengths, spans, heights and fuselage widths are those of aircraft/types.js. Each type names the public documents it was
// checked against (`sources`), and tells apart the figures they print (`published`), the ones read off their drawings to
// scale (`scaled`, good to about ±0.1 m: a measure of a printed drawing, no figure of the manufacturer's) and the rest,
// drawn by eye (`estimated`). No shape here comes from another model.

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
    sources: 'Boeing, 767 Airplane Characteristics for Airport Planning (D6-58328 rev. I, jul. 2021), 2.2.2, 2.3.2 '
      + 'y 2.7',
    published: 'fuselaje de 5,03 × 5,41 m; estabilizador de 18,62 m; tren de morro a 4,55 m, batalla de 22,76 m y '
      + 'vía de 9,30 m; motores a 7,92 m del eje, su boca a 18,54 m del morro y góndola de unos 2,79 m; la '
      + 'punta de la deriva marca el largo; techo y panza dentro de los intervalos de 2.3.2 (7,19 a 7,49 m y '
      + '1,78 a 2,08 m); bogies de cuatro ruedas',
    scaled: 'el perfil del morro y del cono de cola, el largo del fuselaje (53,67 m), la planta del ala, la '
      + 'deriva y el estabilizador. La cota de la punta del ala (107 ft 10 in) no cuadra con el dibujo ni con '
      + 'la del 767-200, 99 ft 9 in, más el tramo de 10 ft 1 in: se usan 109 ft 10 in',
    estimated: 'la flecha de 31,5° (solo en fuentes no oficiales; el ala exterior da unos 31°), slats, seis spoilers '
      + 'por ala y reversas de cascada (de material de formación y de un informe de accidente), espesores, '
      + 'diedros, pilones, patas y compuertas, recorridos y luces',
    body: [
      [0, 4.2, 4.2, 4.2, 0], [0.25, 4.7, 3.8, 4.2, 0.45], [0.7, 5.12, 3.48, 4.22, 0.86], [1.3, 5.5, 3.2, 4.27, 1.18],
      [1.8, 5.98, 3.02, 4.33, 1.4], [2.4, 6.47, 2.84, 4.41, 1.62], [3.2, 6.86, 2.6, 4.52, 1.9], [4.2, 7.16, 2.34, 4.63, 2.16],
      [5.3, 7.34, 2.16, 4.72, 2.37], [6.7, 7.42, 2.05, 4.79, 2.49], [8.5, 7.42, 2.01, 4.8, 2.515],
      [39.3, 7.42, 2.01, 4.8, 2.515], [42.4, 7.41, 2.57, 5, 2.38], [45, 7.24, 3.13, 5.24, 2.05], [47, 7.04, 3.55, 5.38, 1.71],
      [49.5, 6.74, 4.09, 5.5, 1.17], [52, 6.36, 4.63, 5.54, 0.64], [53.2, 6.12, 4.92, 5.52, 0.4], [53.67, 5.92, 5.12, 5.52, 0.26],
    ],
    rows: [[0, 8.5, 34], [8.5, 39.3, 18], [39.3, 53.67, 24]],
    fairing: [
      [16.9, 2.75, 2.2, 2.55, 0.5], [18, 3.3, 1.96, 2.7, 2.2], [19.6, 3.75, 1.84, 2.8, 2.75], [22.6, 3.96, 1.82, 2.85, 3.08],
      [29, 3.96, 1.82, 2.85, 3.08], [30.9, 3.35, 1.92, 2.8, 2.5], [32.7, 2.9, 2.2, 2.6, 0.6],
    ],
    fairingPower: 3.4,
    panes: {
      front: [0.05, 5.62, 6.06],
      side: [
        [[2.02, 5.46], [2.3, 5.96], [2.7, 5.98], [2.6, 5.38]],
        [[2.72, 5.38], [2.82, 5.98], [3.26, 5.9], [3.3, 5.48]],
      ],
      frameM: 0.05,
    },
    wing: [
      { x: 0, z: 2.8, s: 17.3, chord: 11.7, thick: 0.14, cantDeg: 6, twistDeg: 2.5 },
      { x: 2.5, z: 3.06, s: 18.6, chord: 10.65, thick: 0.138, cantDeg: 6, twistDeg: 2 },
      { x: 3.7, z: 3.19, s: 19.8, chord: 9.6, thick: 0.135, cantDeg: 6, twistDeg: 1.6 },
      { x: 7.92, z: 3.62, s: 22.67, chord: 7.35, thick: 0.115, cantDeg: 6, twistDeg: 0.5 },
      { x: 9.4, z: 3.77, s: 23.68, chord: 6.75, thick: 0.112, cantDeg: 6, twistDeg: 0.2 },
      { x: 18.27, z: 4.64, s: 29.74, chord: 3.76, thick: 0.103, cantDeg: 6, twistDeg: -1.1 },
      { x: 23.2, z: 5.15, s: 33.1, chord: 2.44, thick: 0.1, cantDeg: 6.5, twistDeg: -2 },
      { x: 23.6, z: 5.2, s: 33.5, chord: 2.19, thick: 0.09, cantDeg: 7, twistDeg: -2 },
      { x: 23.785, z: 5.22, s: 34.2, chord: 1.57, thick: 0.08, cantDeg: 7, twistDeg: -2 },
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
      { x: 0, z: 5.2, s: 45.48, chord: 6.46, thick: 0.1, cantDeg: 8 },
      { x: 8.85, z: 6.42, s: 52.14, chord: 2.01, thick: 0.09, cantDeg: 8 },
      { x: 9.31, z: 6.48, s: 53, chord: 1.27, thick: 0.08, cantDeg: 8 },
    ],
    elevator: [1.7, 8.8],
    fin: [
      { z: 6.95, s: 42, chord: 9.4, thick: 0.05 }, { z: 7.55, s: 43.4, chord: 8.3, thick: 0.065 },
      { z: 8.38, s: 45.1, chord: 6.9, thick: 0.085 }, { z: 9.7, s: 46.5, chord: 6, thick: 0.095 },
      { z: 15.45, s: 52.05, chord: 2.77, thick: 0.09 }, { z: 15.72, s: 52.45, chord: 2.45, thick: 0.085 },
      { z: 15.85, s: 53, chord: 1.94, thick: 0.08 },
    ],
    rudder: [7.4, 15.2],
    turbofan: {
      x: 7.92, z: 2.2, s: 18.54, radius: 1.395, cowlM: 4.2, sleeveM: 1.3, slideM: 0.62, core: [0.86, 0.6, 1.7], plugM: 0.8,
      blades: 38, bladesLow: 19, mount: 'wing', pylonM: 0.42,
      pylon: [[0.55, 20.3, 25.6], [1.2, 19.9, 26.6], [1.5, 21.4, 27]],
    },
    gear: {
      nose: { s: 4.55, pivotZ: 3, wheelM: 0.47, widthM: 0.34, across: [-0.3, 0.3], retractDeg: 101, strutM: 0.11,
        bay: [1.35, 4.95], bayHalf: 0.6, openFrom: 3.9 },
      main: { x: 4.65, s: 27.31, pivotZ: 3.24, wheelM: 0.585, widthM: 0.46, across: [-0.57, 0.57], along: [-0.71, 0.71],
        retractDeg: 82, strutM: 0.16, door: { s: [25.85, 28.75], x: [0.95, 2.5], angleDeg: 80 }, legDoor: { x: 0.21, z: [1.5, 3.1], half: 0.55 } },
    },
    lights: { landing: [2.95, 3.12], beaconS: [20.5, 23], logo: [5.6, 0.45], wingLight: [16.2, 5] },
    aerials: [[11.5, 'top'], [31, 'top'], [12.5, 'bottom'], [35, 'bottom']],
  },
  // Beechcraft 1900D: the stand-up cabin, the winglets, the tailplane's taillets, the stabilons and the ventral fins.
  B190: {
    name: 'Beechcraft 1900D',
    sources: 'CAA de Nueva Zelanda, Type Acceptance Report TAR 98/07 rev. 1 (mar. 2022), p. 13: plano de tres '
      + 'vistas del 1900D',
    published: 'batalla de 7,248 m y vía de 5,232 m; motores a 2,616 m del eje; estabilizador de 5,634 m; hélices de '
      + '2,794 m a 0,351 m del suelo; fuselaje de 2,16 m de alto (líneas de agua 75,00 y 160,08) y 1,574 m de '
      + 'ancho (sale de restar sus cotas); taillets de 0,679 m; ruedas principales dobles a 0,311 m; '
      + 'winglets, estabilones y aletas ventrales',
    scaled: 'las estaciones del ala, la hélice, las góndolas, el tren, la cola y las aletas, y los perfiles del '
      + 'fuselaje y del parabrisas',
    estimated: 'el alto de 4,72 m (el plano da 4,542 m con el avión inclinado 3°; aquí va nivelado, con la deriva un '
      + '5 % más corta y el motor 9 cm más alto respecto al fuselaje para guardar la hélice al suelo), cuatro '
      + 'palas Hartzell, espesores, escapes, patas y compuertas, recorridos y luces',
    body: [
      [0, 1.37, 1.37, 1.37, 0], [0.12, 1.53, 1.21, 1.37, 0.16], [0.4, 1.73, 1.07, 1.38, 0.31], [1, 1.93, 0.95, 1.41, 0.5],
      [1.5, 2.03, 0.91, 1.46, 0.61], [1.95, 2.13, 0.89, 1.51, 0.69], [2.3, 2.4, 0.885, 1.56, 0.72], [2.7, 2.7, 0.88, 1.61, 0.75],
      [3.2, 2.9, 0.88, 1.66, 0.77], [3.9, 3.01, 0.88, 1.7, 0.785], [4.6, 3.04, 0.88, 1.72, 0.79], [11, 3.04, 0.88, 1.72, 0.79],
      [12.1, 2.96, 1, 1.82, 0.785], [13.1, 2.82, 1.31, 2, 0.69], [14.1, 2.69, 1.6, 2.12, 0.49], [15.1, 2.57, 1.87, 2.2, 0.29],
      [15.8, 2.48, 2.05, 2.25, 0.16], [16.42, 2.4, 2.16, 2.28, 0.07],
    ],
    rows: [[0, 4.6, 34], [4.6, 11, 10], [11, 16.42, 22]],
    fairing: [
      [5.4, 1.09, 0.9, 1.01, 0.3], [6.1, 1.22, 0.81, 1.03, 0.78], [7, 1.27, 0.79, 1.03, 0.86], [8.3, 1.22, 0.82, 1.03, 0.82],
      [9.4, 1.09, 0.92, 1.01, 0.25],
    ],
    fairingPower: 3,
    // Its titles over the windows: the measured place, clear of the propellers, falls on the cockpit.
    titles: { y0M: -2.1, lengthM: 5.04, z0M: 2.41, heightM: 0.42 },
    panes: {
      front: [0.035, 2.18, 2.52],
      side: [
        [[2.34, 2.1], [2.62, 2.44], [2.76, 2.44], [2.76, 2.08]],
        [[2.84, 2.08], [2.84, 2.46], [3.18, 2.46], [3.22, 2.1]],
      ],
      frameM: 0.035,
    },
    wing: [
      { x: 0, z: 1.08, s: 6.14, chord: 2.41, thick: 0.17, cantDeg: 6, twistDeg: 2 },
      { x: 2.93, z: 1.38, s: 6.33, chord: 2.22, thick: 0.16, cantDeg: 6, twistDeg: 1.4 },
      { x: 3.68, z: 1.46, s: 6.56, chord: 1.9, thick: 0.155, cantDeg: 6, twistDeg: 1 },
      { x: 8.3, z: 1.95, s: 6.82, chord: 0.89, thick: 0.13, cantDeg: 6, twistDeg: -1 },
      { x: 8.56, z: 2.01, s: 6.95, chord: 0.78, thick: 0.11, cantDeg: 32, twistDeg: -1 },
      { x: 8.68, z: 2.13, s: 7.12, chord: 0.64, thick: 0.1, cantDeg: 66, twistDeg: 0 },
      { x: 8.815, z: 2.52, s: 7.56, chord: 0.28, thick: 0.09, cantDeg: 72, twistDeg: 0 },
      { x: 8.835, z: 2.58, s: 7.65, chord: 0.19, thick: 0.08, cantDeg: 72, twistDeg: 0 },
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
      { x: 0, z: 4.57, s: 15.63, chord: 1.52, thick: 0.1, cantDeg: 0 },
      { x: 2.7, z: 4.57, s: 16.67, chord: 0.74, thick: 0.1, cantDeg: 0 },
      { x: 2.815, z: 4.57, s: 16.85, chord: 0.57, thick: 0.09, cantDeg: 0 },
    ],
    elevator: [0.2, 2.68],
    fin: [
      { z: 2.6, s: 12.5, chord: 3.88, thick: 0.045 }, { z: 3.04, s: 13.2, chord: 3.38, thick: 0.05 },
      { z: 3.44, s: 14.6, chord: 2.16, thick: 0.085 }, { z: 4.58, s: 15.55, chord: 1.72, thick: 0.1 },
    ],
    rudder: [2.95, 4.42],
    bullet: { z: 4.6, s: [15.16, 17.62], radius: 0.12 },
    propeller: {
      x: 2.616, z: 1.748, s: 4.73, radius: 1.397, blades: 4, chordM: 0.25, spinner: [4.42, 0.22],
      nacelle: [
        [4.86, 1.96, 1.5, 1.74, 0.24], [4.96, 2.01, 1.32, 1.71, 0.3], [5.3, 2.05, 1.18, 1.69, 0.37], [5.8, 2.06, 1.04, 1.66, 0.41],
        [6.4, 2.03, 0.94, 1.6, 0.42], [7.1, 1.92, 0.9, 1.5, 0.4], [7.7, 1.68, 0.96, 1.36, 0.31], [8.15, 1.46, 1.12, 1.29, 0.13],
        [8.28, 1.36, 1.23, 1.29, 0.04],
      ],
      exhaustS: 5.29, intake: { s: 4.92, z: 1.36, half: 0.2, tall: 0.09 },
    },
    gear: {
      nose: { s: 0.4, pivotZ: 1.34, wheelM: 0.25, widthM: 0.17, across: [0], retractDeg: -98, strutM: 0.045,
        bay: [0.42, 1.9], bayHalf: 0.17, openFrom: 0.42 },
      main: { x: 2.616, s: 7.648, pivotZ: 1.42, wheelM: 0.28, widthM: 0.17, across: [-0.155, 0.155], along: [0],
        retractDeg: 90, strutM: 0.06, forward: true, door: { s: [6.2, 7.8], half: 0.27, underZ: 1 } },
    },
    lights: { landing: [5.75, 6], beaconS: [6, 7.6], logo: null, wingLight: null, tailTop: true },
    aerials: [[5.4, 'top'], [9, 'top'], [4.6, 'bottom']],
    // Small fins: the taillets under the tailplane, the stabilons on the aft fuselage and the ventral pair.
    finlets: [
      { name: 'taillet', zone: 'stabiliser', stations: [{ x: 2.42, z: 4.56, s: 16.45, chord: 0.52, thick: 0.08, cantDeg: 90 },
        { x: 2.42, z: 3.88, s: 16.62, chord: 0.35, thick: 0.08, cantDeg: 90 }] },
      { name: 'estabilón', zone: 'stabiliser', stations: [{ x: 0.3, z: 2.16, s: 13.67, chord: 0.94, thick: 0.08, cantDeg: 0 },
        { x: 1.64, z: 2.16, s: 14.42, chord: 0.41, thick: 0.08, cantDeg: 0 }] },
      { name: 'ventral', zone: 'belly', stations: [{ x: 0.24, z: 1.85, s: 13.2, chord: 2.5, thick: 0.03, cantDeg: 55 },
        { x: 0.55, z: 1.24, s: 13.4, chord: 1.95, thick: 0.03, cantDeg: 55 }] },
    ],
  },
  // Bombardier Challenger 350: canted winglets, HTF7350 pods on the aft fuselage, a T-tail.
  CL35: {
    name: 'Bombardier Challenger 350',
    sources: 'EASA, TCDS IM.A.080 (BD-100-1A10); Bombardier, Challenger 300 Flight Crew Operating Manual (CSP '
      + '100-6), 01-02-02 y 01-02-03, de la misma familia y el mismo largo',
    published: 'fuselaje de 18,62 × 2,34 m; batalla de 8,5 m y vía de 3,20 m; motores a 3,66 m entre sí; '
      + 'estabilizador de 7,24 m; cuerda de 4,01 m junto al fuselaje; flecha de 27° a un cuarto de la cuerda; '
      + 'alto de 6,1 m en vacío; dos HTF7350 con reversas; cuatro spoilers por ala; ruedas dobles en las tres '
      + 'patas, el tren principal de brazo tirado hacia dentro y el de morro hacia delante; sin slats',
    scaled: 'las estaciones del ala, el tren, las góndolas y la cola, el perfil del fuselaje y del parabrisas y '
      + 'su altura sobre el suelo',
    estimated: 'los winglets del 350, mayores que los del plano del 300, y la punta del ala hasta sus 21 m; '
      + 'espesores, carenado, pilones, patas y compuertas, recorridos y luces',
    body: [
      [0, 1.77, 1.77, 1.77, 0], [0.12, 1.97, 1.6, 1.77, 0.2], [0.5, 2.21, 1.48, 1.78, 0.47], [1, 2.49, 1.38, 1.82, 0.7],
      [1.48, 2.74, 1.32, 1.9, 0.86], [1.9, 3.01, 1.28, 2, 0.96], [2.3, 3.27, 1.25, 2.12, 1.045], [2.6, 3.4, 1.24, 2.21, 1.09],
      [3.02, 3.51, 1.24, 2.3, 1.14], [3.7, 3.59, 1.24, 2.38, 1.17], [4.8, 3.6, 1.24, 2.42, 1.17], [11.6, 3.6, 1.24, 2.42, 1.17],
      [13.1, 3.55, 1.27, 2.44, 0.97], [14.7, 3.41, 1.54, 2.52, 0.79], [16.4, 3.21, 1.92, 2.6, 0.55], [17.8, 3.06, 2.23, 2.66, 0.31],
      [18.4, 2.97, 2.38, 2.68, 0.19], [18.62, 2.88, 2.48, 2.68, 0.11],
    ],
    rows: [[0, 4.8, 34], [4.8, 11.6, 10], [11.6, 18.62, 22]],
    fairing: [
      [5.7, 1.5, 1.28, 1.4, 0.25], [6.8, 1.72, 0.9, 1.25, 1.02], [8, 1.78, 0.68, 1.12, 1.3], [11.6, 1.76, 0.62, 1.08, 1.3],
      [12.6, 1.6, 0.8, 1.15, 0.95], [13.5, 1.5, 1.26, 1.36, 0.25],
    ],
    fairingPower: 3.2,
    // Its titles clear over the windows, which stand high on this fuselage.
    titles: { y0M: -0.3, lengthM: 4.8, z0M: 2.93, heightM: 0.4 },
    panes: {
      front: [0.035, 2.8, 3.2],
      side: [
        [[2.24, 2.84], [2.6, 3.2], [3.08, 3.17], [3.08, 2.8]],
      ],
      frameM: 0.04,
    },
    wing: [
      { x: 0, z: 0.97, s: 6.95, chord: 4.75, thick: 0.125, cantDeg: 2.5, twistDeg: 2 },
      { x: 1.17, z: 1.02, s: 7.64, chord: 4.01, thick: 0.125, cantDeg: 2.5, twistDeg: 1.5 },
      { x: 1.8, z: 1.05, s: 8.01, chord: 3.58, thick: 0.12, cantDeg: 2.5, twistDeg: 1.2 },
      { x: 9.75, z: 1.42, s: 12.68, chord: 1.03, thick: 0.1, cantDeg: 3, twistDeg: -1.5 },
      { x: 10, z: 1.46, s: 12.87, chord: 0.94, thick: 0.09, cantDeg: 30, twistDeg: -1 },
      { x: 10.15, z: 1.6, s: 13.08, chord: 0.82, thick: 0.085, cantDeg: 62, twistDeg: 0 },
      { x: 10.46, z: 2.4, s: 13.88, chord: 0.44, thick: 0.08, cantDeg: 70, twistDeg: 0 },
      { x: 10.5, z: 2.5, s: 14.04, chord: 0.3, thick: 0.07, cantDeg: 70, twistDeg: 0 },
    ],
    camber: 0.012,
    slats: [],
    flaps: [
      { name: 'interior', span: [1.9, 3.6], from: 0.74, travelM: 0.36, angleDeg: 30 },
      { name: 'exterior', span: [3.7, 6.9], from: 0.73, travelM: 0.3, angleDeg: 30 },
    ],
    ailerons: [[7.05, 9.6]],
    spoilers: [{ name: 'interior', span: [2, 3.5], count: 1 }, { name: 'exteriores', span: [3.8, 6.8], count: 3 }],
    tracks: [2.6, 4.6, 6.6],
    stab: [
      { x: 0, z: 5.56, s: 17.6, chord: 2.22, thick: 0.1, cantDeg: -5 },
      { x: 3.5, z: 5.27, s: 19.97, chord: 0.91, thick: 0.09, cantDeg: -5 },
      { x: 3.62, z: 5.26, s: 20.26, chord: 0.66, thick: 0.08, cantDeg: -5 },
    ],
    elevator: [0.25, 3.5],
    fin: [
      { z: 3.2, s: 14.25, chord: 4.05, thick: 0.045 }, { z: 3.62, s: 14.5, chord: 4.08, thick: 0.05 },
      { z: 3.86, s: 15.55, chord: 3.22, thick: 0.08 }, { z: 5.1, s: 17.05, chord: 2.6, thick: 0.095 },
      { z: 5.85, s: 17.62, chord: 2.6, thick: 0.09 }, { z: 6.02, s: 17.85, chord: 2, thick: 0.07 }, { z: 6.1, s: 18.2, chord: 1, thick: 0.06 },
    ],
    rudder: [3.5, 5.05],
    bullet: { z: 5.6, s: [17.35, 20.62], radius: 0.13 },
    turbofan: {
      x: 1.83, z: 2.85, s: 12.35, radius: 0.64, cowlM: 3.2, sleeveM: 0.85, slideM: 0.34, core: [0.42, 0.34, 0.42], plugM: 0.3,
      blades: 22, bladesLow: 22, mount: 'body', pylonM: 0.2,
      pylon: [[0.6, 13.1, 16], [1.42, 13.25, 15.4]],
    },
    gear: {
      nose: { s: 2.31, pivotZ: 1.62, wheelM: 0.23, widthM: 0.13, across: [-0.13, 0.13], retractDeg: 97, strutM: 0.05,
        bay: [0.65, 2.6], bayHalf: 0.25, openFrom: 1.9 },
      main: { x: 1.6, s: 10.54, pivotZ: 1.05, wheelM: 0.33, widthM: 0.19, across: [-0.17, 0.17], along: [0.0],
        retractDeg: 90, strutM: 0.07, trailingM: 0.26, door: { s: [10.35, 11.25], x: [0.48, 1.02], angleDeg: 62 },
        legDoor: { x: 0.2, z: [0.69, 1], half: 0.24 } },
    },
    lights: { landing: [1.4, 1.62], beaconS: [6.8, 8.2], logo: null, wingLight: [6.9, 2.3], tailTop: true },
    aerials: [[5.2, 'top'], [8, 'top'], [5, 'bottom']],
  },
});

/** The types drawn by code with their own geometry, in the order of the laboratory's gallery. */
export const CODE_TYPES = Object.freeze(Object.keys(CODE_AIRCRAFT));

/** Whether a type is drawn by code with its own geometry. */
export const isCodeType = code => typeof code === 'string' && Object.hasOwn(CODE_AIRCRAFT, code);
