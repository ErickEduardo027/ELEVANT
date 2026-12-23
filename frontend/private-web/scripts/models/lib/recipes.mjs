// How each aircraft type's 3D model is made (scripts/models/build-aircraft-models.mjs), from the evaluation of M5
// step 1 (models-src/EVALUACION.md): the base model and its source frame, what to drop, and the adjustments that bring a
// sibling to its own type (fuselage plugs, engines, wingtips). Stations are metres from the nose of the base model at
// its own type's length; a plug's share splits the type's length difference (types.js) between its runs. Pure data.

// The REXO 737 MAX in AC3D: its cabin, the coplanar decals (they z-fight), its extended landing gear (the app draws its
// procedural gear) and the light halos.
const REXO_DROP = [
  /^interior\.(fwd|aft)$/, /^overlay\./, /^(mlg|nlg)\.(?!bay$)/, /^light\./, /^lights\./, /^lightning\./, /^beacon$/,
];
// Light halos, lenses and beacons, which the app draws itself.
const LIGHTS = [
  /beacon/i, /strobe/i, /flash/i, /^a-light/i, /^nav[01]$/i, /navli/i, /^lights\./i, /landlt|landing-[lr]$/i,
  /land-light/i, /turnoff/i, /logolts|winglts|lltcover/i, /^tlight$/i, /^(lh|rh)light$/i, /^redlight/i,
];
// The A330s carry a second, Pratt & Whitney nacelle inside the General Electric one.
const A330_DROP = [/^pw\./, ...LIGHTS];

const FR24 = Object.freeze({
  licence: 'GPL-2.0-only', licenceFiles: ['mbr1376/LICENSE'], readme: 'mbr1376/README.md', frame: 'nose-Z',
  credit: 'Aleksei Kalmykov (kalmykov) / Flightradar24, repositorio fr24-3d-models; conversión a glTF 2.0 de mbr1376',
});
const FAM = Object.freeze({
  readme: 'fam/README.md', frame: 'nose+Z', drop: LIGHTS,
  credit: 'Ysurac, repositorio FlightAirMap-3dmodels (modelos de FGMEMBERS vía fr24-3d-models de Aleksei Kalmykov / '
    + 'Flightradar24)',
});
const famLicence = (folder, licence = 'GPL-2.0-only', file = 'COPYING') => ({
  licence, licenceFiles: [`fam/${folder}/${file}`],
});

// The A320 family's sharklets (2.43 m high, 35.8 m span), procedural on the ceo and the neo: the base wing is first
// brought to the 34.1 m of a wing without them. The shape is estimated.
const A320_SHARKLETS = Object.freeze({ kind: 'sharklet', spanBeforeM: 34.1, heightM: 2.43, sweepDeg: 38, taper: 0.32 });
// The neo's nacelles (CFM LEAP-1A, PW1100G): 2.3 m over the ceo's 2.0 m (types.js), and longer.
const NEO_NACELLE = 2.3 / 2;

export const BASES = Object.freeze({
  B738: { ...FR24, source: 'mbr1376/models/gltf_v2/airplane/b738.glb', upstream: 'FGMEMBERS/737-800',
    drop: LIGHTS, describe: 'Boeing 737-800' },
  B77W: { ...FR24, source: 'mbr1376/models/gltf_v2/airplane/b773.glb', upstream: 'FGMEMBERS/777',
    upstreamNote: 'FGMEMBERS/777 no trae archivo de licencia (solo AUTHORS: Syd Adams, Karla); fr24 publica el modelo '
      + 'como GPLv2',
    drop: LIGHTS, describe: 'Boeing 777-300' },
  B39M: { source: 'rexo/Models/737-9.ac', frame: 'nose-X', licence: 'GPL-2.0-only', licenceFiles: ['rexo/LICENSE'],
    readme: 'rexo/README.md', upstream: 'REXO-77/737-MAX', drop: REXO_DROP, describe: 'Boeing 737 MAX 9',
    credit: 'REXO-77/737-MAX: Israel Emmanuel (naviat-dev), SP-NTX, Captain Jake, Semir Gebran (CaptB), Marsdolphin y '
      + 'otros; «Original model by omri_ha_muglob»' },
  A319: { ...FAM, ...famLicence('a320'), source: 'fam/a320/glTF2/A319.glb', upstream: 'FGMEMBERS/A320-family',
    describe: 'Airbus A319' },
  A320: { ...FAM, ...famLicence('a320'), frame: 'nose+X', source: 'fam/a320/glTF2/A320.glb',
    upstream: 'FGMEMBERS/A320-family', describe: 'Airbus A320' },
  A321: { ...FAM, ...famLicence('a320'), source: 'fam/a320/glTF2/A321.glb', upstream: 'FGMEMBERS/A320-family',
    describe: 'Airbus A321' },
  A332: { ...FAM, ...famLicence('a332'), source: 'fam/a332/glTF2/A332.glb', upstream: 'FGMEMBERS/A330-200',
    drop: A330_DROP, describe: 'Airbus A330-200' },
  A333: { ...FAM, ...famLicence('a333'), source: 'fam/a333/glTF2/A333.glb', upstream: 'FGMEMBERS/A330-300',
    drop: A330_DROP, describe: 'Airbus A330-300' },
  B752: { ...FAM, ...famLicence('b752', 'GPL-2.0-or-later', 'LICENSE'), frame: 'nose+X',
    source: 'fam/b752/glTF2/B752.glb', upstream: 'FGMEMBERS/757-200', describe: 'Boeing 757-200' },
  B788: { ...FAM, ...famLicence('b788'), source: 'fam/b788/glTF2/B788.glb', upstream: 'FGMEMBERS/787-8',
    describe: 'Boeing 787-8' },
  E190: { ...FAM, ...famLicence('e190', 'GPL-2.0-only', 'License.txt'), source: 'fam/e190/glTF2/E190.glb',
    upstream: 'FGMEMBERS/E-jet-family', describe: 'Embraer E190' },
  // crj9/LICENSE is a short notice («version 2 or above»): the full GPLv2 text goes with it, from the same repository.
  CRJ9: { ...FAM, licence: 'GPL-2.0-or-later', licenceFiles: ['fam/crj9/LICENSE', 'fam/a320/COPYING'],
    source: 'fam/crj9/glTF2/CRJ9.glb', upstream: 'FGMEMBERS/CRJ700-family',
    drop: [/stair/i, /^RAT/, /^LandingLt/, ...LIGHTS], describe: 'Bombardier CRJ900' },
  // The ATR 72-500 of FlightAirMap stands for the -600 (same dimensions). GPL-3.0: kept apart from GPL-2.0-only files.
  AT76: { ...FAM, ...famLicence('atr72', 'GPL-3.0-only', 'LICENCE.txt'), source: 'fam/atr72/glTF2/AT75.glb',
    upstream: 'FlightGear ATR 72-500 (FGMEMBERS), según el README de FlightAirMap', drop: [/propblur/i, ...LIGHTS],
    describe: 'ATR 72-500 (por el ATR 72-600)' },
});

/**
 * One recipe per type: `base` (a key of BASES; its own type when the model is the base's), `name` (when it is not the
 * base's), `plugs` ([fromM, toM, share] runs of constant section), `nacelles` ({ seed, scale, lengthen }) and `tips` (a
 * wingtip device).
 */
export const RECIPES = Object.freeze({
  B738: { base: 'B738' },
  B737: { base: 'B738', name: 'Boeing 737-700', plugs: [[6.5, 14.75, 0.582], [21.25, 26.25, 0.418]] },
  B739: { base: 'B738', name: 'Boeing 737-900ER', plugs: [[6.5, 14.75, 0.595], [21.25, 26.25, 0.405]] },
  B39M: { base: 'B39M' },
  B38M: { base: 'B39M', name: 'Boeing 737 MAX 8', plugs: [[9.0, 15.75, 0.595], [24.5, 30.5, 0.405]] },
  A319: { base: 'A319', tips: A320_SHARKLETS },
  A320: { base: 'A320', tips: A320_SHARKLETS },
  A20N: { base: 'A320', name: 'Airbus A320neo', tips: A320_SHARKLETS,
    nacelles: { seed: /^(EngineL|EngineR|Intake(\.001)?|Nacelle(\.001)?)$/, scale: NEO_NACELLE, lengthen: 1.12 } },
  A321: { base: 'A321', tips: A320_SHARKLETS },
  A21N: { base: 'A321', name: 'Airbus A321neo', tips: A320_SHARKLETS,
    nacelles: { seed: /^(Engine [12]|Intake(\.001)?|Nacelle(\.001)?)$/, scale: NEO_NACELLE, lengthen: 1.12 } },
  A332: { base: 'A332' },
  A333: { base: 'A333' },
  // Trent 7000 nacelles: 3.4 m over the 3.0 m of the A330-300's (types.js).
  A339: { base: 'A333', name: 'Airbus A330-900',
    nacelles: { seed: /^(ge\.(?!pylon)|fan)/, scale: 3.4 / 3, lengthen: 1.08 },
    tips: { kind: 'sharklet', heightM: 4.35, sweepDeg: 38, taper: 0.32 } },
  // GE90-115B nacelles: 3.9 m over the 3.5 m of the 777-200's (types.js), on the 777-300 model.
  B77W: { base: 'B77W', name: 'Boeing 777-300ER',
    nacelles: { seed: /^(Engines|Reversers|Inlets)$/, scale: 3.9 / 3.5, lengthen: 1.05 },
    tips: { kind: 'raked', sweepDeg: 55, taper: 0.25, dihedralDeg: 6 } },
  B772: { base: 'B77W', name: 'Boeing 777-200', plugs: [[8.5, 26.5, 0.523], [43.0, 53.75, 0.477]] },
  B752: { base: 'B752' },
  B788: { base: 'B788' },
  B789: { base: 'B788', name: 'Boeing 787-9', plugs: [[7.75, 16.75, 0.5], [31.5, 39.5, 0.5]] },
  E190: { base: 'E190' },
  E195: { base: 'E190', name: 'Embraer E195', plugs: [[5.75, 10.5, 0.54], [20.5, 25.5, 0.46]] },
  CRJ9: { base: 'CRJ9' },
  AT76: { base: 'AT76', name: 'ATR 72-600' },
});

// ── Recipes v2 ────────────────────────────────────────────────────────────────────────────────────────────────────
//
// The v2 build (build-aircraft-models.mjs) reads every type from `recipeFor(icao)`. Two forms:
//
// - `kind: 'legacy'`: a type of the v1 above, from the same sources and with the same steps (base model, drops,
//   plugs, span, nacelles, wingtips, scale and lift): the same geometry as v1, now as v2 pieces with their surface
//   class and zone, no parts or lights of their own and the app's gear (`gear: 'app'`).
// - `kind: 'fg'`: a FlightGear model (AC3D + XML) from the v2 pins, as FG_RECIPES describes it:
//     {
//       name, proxy?, proxyNote?,
//       sources: [{ role ('model', 'engines', 'gear', …), repo, set (the -set.xml, repo-relative) | xml (the root
//                   model XML), properties? ({ '/sim/…': value } the walker reads), keep?/drop? (lib/fgxml.mjs
//                   discardReason words), licence, licenceEvidence?, licenceNote?, authors: [..], upstream,
//                   files?: [extra pinned paths the notices list, e.g. the LICENSE], donors?: [repos whose pinned
//                   files it reads when it lacks them], objects? (only these objects, names or RegExps), offsetM?
//                   ([x, y, z] in the app's frame, the group moved with its animations and, for the first source, its
//                   lights), placeM? ({ fromM, toM, scale: [sx, sy, sz] }: each point p of the group goes to toM +
//                   scale ⊙ (p − fromM), before offsetM; lib/fgsource.mjs placeOf), note? (the NOTICE's line about what
//                   the source gives) }; a source with neither set nor xml only lends its files],
//       include?, exclude?, overrides? ([{ match, keep?, reason?, surface?, zone? }]), skin?, minSizeM?, … (lib/curate.mjs
//                   and lib/classes.mjs),
//       driverMap?, bake?, blades?, kinds?, staticCompression?, ride?, mergeSlides? (lib/parts.mjs),
//       bakeAnimations?: [{ objects, property, value, why }] (lib/parts.mjs: one animation of those objects fixed at
//                   that value, with its reason for the NOTICE),
//       fixed?: { property: value } (values of FlightGear properties the walker and the parts read: switches,
//                   variants),
//       plugs? ([{ fromM, toM, deltaM, outerM }] fuselage plugs in metres from the model's nose: lib/plugs.mjs),
//       fit?: 'length' (the whole model scaled alike to the length of types.js), span?: { fromM, alongM: [min,
//                   max], note } (the wing beyond fromM stretched to types.js's span; build-aircraft-models.mjs),
//       lights?: { drop?: [kinds], cone?: { kind: degrees }, objects?: { object: kind } (lib/fgsource.mjs
//                   objectLights), families?: { light name: family } (lib/fglights.mjs), add?: [{ kind, pos, why }],
//                   shift?: [{ kinds, nearM, byM, note }], remove?: [{ kinds, nearM, note }] },
//       cabin?: { source: 'modelo' | 'tabla', doors? },
//       strays? (lib/curate.mjs), scale? (the whole model, about its origin), resize?: [{ objects, except?, scale,
//                   aboutM, note }] (the kept pieces whose names match, with the parts entirely theirs, scaled about
//                   aboutM: build-aircraft-models.mjs resizeFgModel), poses?: { fillM, flapHingeM, envelopeMarginM,
//                   fixedGear } (lib/poses.mjs; fixedGear: skids that never retract),
//       pitchDeg?, pitchWhy? (build-aircraft-models.mjs pitchFgModel: the whole model turned about x, nose down
//                   when negative, with its reason for the NOTICE),
//       addAnimations? (lib/fgsource.mjs: animations the source lacks, each with its reason for the NOTICE),
//       skipAnimations? ([{ object, why }] lib/fgsource.mjs: the animations of a left-out object taken off the stacks
//                   of the kept ones they also move, each with its reason for the NOTICE),
//       cuts?: [{ fromM, lengthM, wing }] (build-aircraft-models.mjs cutFgModel: slabs of fuselage taken out),
//       stretch?: { factor, why } (build-aircraft-models.mjs stretchFgModel: the airframe along its length, the
//                   spinning parts whole),
//       splits?: [{ match, as, box, why }] (lib/fgsource.mjs splitPieces: islands of objects made pieces of their own),
//       rescale?: [{ file, label, factor, center, why }] (lib/fgsource.mjs rescalePieces: the pieces of some files),
//       tessellate?: true (lib/polygon.mjs: the concave polygons cut by their ears, as OpenSceneGraph does; without
//                   it they are fanned, as the types built before the PR 6),
//       notes?: [sentences for the NOTICE's changes],
//       openAo?: [names] (lib/levels.mjs: pieces that bake no occlusion),
//       decalAo?: [names] (lib/levels.mjs: pieces that cast no occlusion on the skin they lie on),
//       gear?: 'model' | 'app', budgets?: { l1?: { maxTriangles }, l2?: { maxTriangles } }, hero?: false (no l2
//                   even above L1's budget, for a source barely over it: lib/levels.mjs buildLevels withHero),
//     }
//   A model's geometry may also be 3D Studio (.3ds) files, read as its .ac ones (lib/threeds.mjs).
//   Every path is relative to its repository; every file read must be pinned (aircraft-sources.json).

/** The repository each v1 folder of the sources stands for (the v1 paths above start with it). */
export const LEGACY_REPOSITORIES = Object.freeze({
  mbr1376: 'mbr1376/fr24-3d-models', fam: 'Ysurac/FlightAirMap-3dmodels', rexo: 'REXO-77/737-MAX',
});

/** A v1 path of the sources (`fam/a320/COPYING`) as `{ repo, path }` (`Ysurac/FlightAirMap-3dmodels`, `a320/COPYING`). */
export function legacyFile(local) {
  const [folder, ...rest] = String(local).split('/');
  const repo = LEGACY_REPOSITORIES[folder];
  if (!repo || rest.length === 0) throw new Error(`recipes: ${local} is not a v1 source path`);
  return { repo, path: rest.join('/') };
}

// legoboyvdlp/A320-family (dev branch; GPL-2.0-only by README.copyright.md:3-5 and LICENSE): the A320 airframe of
// Semir Gebran (CaptB), A320-216.ac, with its CFM56 nacelles (A320-214). Evaluated in models-src/v2/EVALUACION-v2.md.
const LEGOBOYVDLP_A320 = Object.freeze({
  repo: 'legoboyvdlp/A320-family',
  licence: 'GPL-2.0-only',
  licenceEvidence: {
    path: 'README.copyright.md', line: 3,
    quote: 'This program is free software; you can redistribute it and/or\nmodify it under the terms of version 2 of the '
      + 'GNU General Public License\nas published by the Free Software Foundation.',
  },
  authors: [
    'Semir Gebran (CaptB): modelo 3D y texturas',
    'Josh Davidson (Octal450), Jonathan Redpath (legoboyvdlp), merspieler, Matthew Maring y Thorsten Herrmann (TH-555): '
      + 'A320-family (A320-main.xml)',
    'Immersive Design Group: el avión en que se basa (Docs/THANKS.md)',
  ],
  upstream: null,
  files: ['LICENSE', 'README.copyright.md', 'Docs/THANKS.md'],
});

// The main gear doors open while the gear travels and close at both ends (door-left, door-right and door-nose, which
// the gear's Nasal runs from 0 to 1 and back): open from 16 % to 84 % of the travel, t 1 being the gear down.
const GEAR_DOOR_KEYS = Object.freeze([[0, 0], [0.16129, 1], [0.83871, 1], [1, 0]]);

// The A320 family of legoboyvdlp (Modelos 3D v2): the A320's curation, switches, drivers and rides (PR 4), shared by
// the types built from its airframe.
const A320_FAMILY = Object.freeze({
  // Placards are decals over the skin; the spinning fan disc is FlightGear's blur over the blades.
  exclude: [/\.Placards$/, /^FanSpinning/],
  // The sharklet, not the wingtip fence (select int[12] in fuselage.xml); /fdm/jsbsim/zero is JSBSim's constant 0,
  // which hides the lock stay actuators and the flap mechanisms in FlightGear (fuselage.xml, select after SideStayL1).
  fixed: { '/options/model-options/sharklet': true, '/fdm/jsbsim/zero': 0 },
  driverMap: {
    // Flaps (float[12]) and slats (float[11]) in [0, 1] from the multiplayer properties A320-main.xml fills.
    'sim/multiplay/generic/float[12]': 'flap',
    'sim/multiplay/generic/float[11]': 'flap',
    // The spoilers' surfaces in degrees: 50° fully deployed.
    'systems/fcs/spoiler-*/final-deg': { driver: 'spoiler', input: [0, 50] },
    'systems/hydraulic/gear/door-*': { driver: 'gear', keys: GEAR_DOOR_KEYS },
  },
  // Modelos 3D v2 (PR 4): the side stays, the main gear's lock stays and the nose gear's lower drag strut fold in
  // FlightGear by locked-track (fuselage.xml), which the parts cannot follow: left rigid they hang up to 0.44 m out
  // of the fuselage, wings and nacelles with the gear up. Each rides its leg's part and folds with it into the bay.
  ride: {
    NLGDragStrutAssembly2: 'NLGFitting',
    SideStayL1: 'SideStayL2', MLGLockStayL2: 'MLGFittingL',
    SideStayR1: 'SideStayR2', MLGLockStayR2: 'MLGFittingR',
  },
  gear: 'model',
  cabin: { source: 'tabla' },
});

// YV3399/737-800YV (GPL-2.0-only by LICENSE:1-2; lines 293-299 are the GPL's blank template): the 737-800 of Innis
// Cunningham (2011) with the 3D of ACJZA and D-ECHO (THANKS), its wings with the CFM56-7 and the main gear, tail, nose
// gear and winglets. Evaluated in models-src/v2/EVALUACION-v2.md (B738).
const YV3399_737 = Object.freeze({
  repo: 'YV3399/737-800YV',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'Innis Cunningham: modelo 3D (2011, THANKS)',
    'ACJZA: modelos 3D; D-ECHO: mejoras 3D (THANKS)',
    'Michael Soitanen, Gabriel Hernandez (YV3399), Josh Davidson (Octal450), legoboyvdlp, RenanMsV (BR-RVD), Xavier Del '
      + 'Campo Romero, Fil0s0v y Zeke (Clash/KJ7NLL): 737-800YV (737ng-common.xml:6)',
  ],
  upstream: null,
  files: ['LICENSE', 'README.md', 'THANKS'],
});

// YV3399's wings, gear and nacelles as the v2 classes take them: the gear's struts, links, axles and doors share the
// material «Flightdesk», which reads as a light; the wheel hubs are «Bearing»; the nacelle pieces (engnose: the intake
// lip, engnose.001: the fan cowl, engcore, ductinner, tailpipe) sit under the wing and are named for no zone.
const YV3399_737_OVERRIDES = Object.freeze([
  { match: { material: 'Flightdesk' }, surface: 'gear', zone: 'belly' },
  { match: /^(geardoor|geardoorrh|lhgdmid|rhgdmid)$/, surface: 'paint', zone: 'belly' },
  { match: /^(mglhaxle|mgrhaxle|mglhlowerstrut|mgrhlowerstrut|nlowerstrut)$/, surface: 'metal' },
  { match: 'Bearing', surface: 'gear' },
  { match: /^(lhww|rhww|ngww)$/, surface: 'dark', zone: 'belly' },
  { match: /^(engnose\.001|lreverserib_[01])$/, surface: 'paint', zone: 'engine' },
  { match: /^engnose$/, surface: 'metal', zone: 'engine' },
  { match: /^(engcore|ductinner)$/, surface: 'dark', zone: 'engine' },
  { match: /^tailpipe$/, surface: 'metal', zone: 'engine' },
]);

// What every 737 NG of YV3399 shares: the default blended winglets (.002), not the split scimitar (.001) the livery
// may ask for; the classes above; and its gear, animated in the model.
const YV3399_737_RECIPE = Object.freeze({
  fixed: { '/sim/model/livery/newwinglets': false },
  overrides: YV3399_737_OVERRIDES,
  gear: 'model',
  cabin: { source: 'tabla' },
});

// Modelos 3D v2 (PR 5): the A319 and the A321 are the A320 of legoboyvdlp with fuselage plugs (lib/plugs.mjs), as
// models-src/v2/EVALUACION-v2.md recommends and the owner accepted on 19 December: measured on the real fuselages of
// FGMEMBERS/A320-family (a reference for the stations, never geometry), the A319 is 1.600 m shorter ahead of the wing
// and 2.130 m behind it, the A321 4.274 m and 2.670 m longer (their wheelbases: 11.04, 12.64 and 16.91 m). Stations
// are metres from the nose of the A320 model, each run in a stretch of its fuselage with no door, hatch, antenna or
// wing inside the band (|x| ≤ 1.2 fuselage radii); the aftmost run goes first so the stations ahead keep their place.
// Behind the wing, what lies outside the band ahead of s 26 m (the wing, its sharklet, flaps, engines and gear; the
// stabiliser starts past s 34 m) moves whole with the nose.
const A319_PLUGS = Object.freeze([
  // Behind the wing 2.130 m, as FGMEMBERS spreads it: 0.55 m between the belly fairing and the cargo door 2 and the
  // rest about the bulk cargo door 3 (25.85–26.71 m), up to the outflow valves (28.66 m).
  Object.freeze({ fromM: 26.75, toM: 28.60, deltaM: -0.73, outerM: 26 }),
  Object.freeze({ fromM: 23.65, toM: 25.80, deltaM: -0.85, outerM: 26 }),
  Object.freeze({ fromM: 19.00, toM: 21.72, deltaM: -0.55, outerM: 26 }),
  // Ahead of the wing 1.600 m, in the clean barrel between the cargo door 1 (9.08 m) and the engines' intakes.
  Object.freeze({ fromM: 9.15, toM: 11.60, deltaM: -1.60, outerM: 9.15 }),
]);
const A321_PLUGS = Object.freeze([
  // Behind the wing 2.670 m, in the belly fairing's constant section (its bottom level from 18.6 to 21.3 m), ahead of
  // the cargo door 2 (21.77 m), which keeps its place on the A321 (the app's C2, 29.62 m). The run first chosen,
  // 21.60–21.66 m, cut the fairing's aft taper (21.3 to 21.97 m), which it stretched into a sliver 2.7 m long under
  // the fuselage (the lab's low view, 21 December); here the fairing grows by the plug, with its taper whole.
  Object.freeze({ fromM: 19.10, toM: 19.60, deltaM: 2.67, outerM: 26 }),
  // Ahead of the wing 4.274 m, between two rings of the clean barrel behind the cargo door 1.
  Object.freeze({ fromM: 9.30, toM: 10.05, deltaM: 4.274, outerM: 9.30 }),
]);
const PLUG_NOTE = 'tapones de fuselaje sobre la célula del A320 con las estaciones de los fuselajes reales de '
  + 'FGMEMBERS/A320-family (referencia de datos, no geometría); las puertas y ventanillas las pinta la app';

// omega13a/737-Next-Generation (GPL-2.0-only by LICENSE:1-2): the 737 NG family of YV3399's 737-800 with the
// fuselages of the -600, -700 and -900; its model XML names YV3399's wings, tail, nose gear and winglets, which it does
// not have (the donor, YV3399/737-800YV). Evaluated in models-src/v2/EVALUACION-v2.md (B739).
const OMEGA13A_737NG = Object.freeze({
  repo: 'omega13a/737-Next-Generation',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'Gabriel Hernandez (YV3399): el 737-800 de base; Joshua Davidson (it0uchpods), Jonathan Redpath (legoboyvdlp) y '
      + 'RenanMsV (BR-RVD): FDM, sistemas, cabina e instrumentos (README.md)',
    'Innis Cunningham (3D, 2011), ACJZA (modelos 3D), D-ECHO (mejoras 3D) y omega13a (libreas) (THANKS)',
  ],
  upstream: null,
  files: ['LICENSE', 'README.md', 'THANKS'],
});

// The 737 MAX models of FlightGear go back to one of omri_ha_muglob, whose licence nobody documents (README.md:3 of
// both repositories): weak provenance, accepted by AVIAM on 19-dic-2026 with this note in the NOTICE.
const OMRI_PROVENANCE = 'el README de este repositorio dice «Original model by omri_ha_muglob» (README.md:3) y nadie '
  + 'documenta la licencia de ese modelo original: el repositorio lo publica como GPL-2.0-only (LICENSE:1-2), pero la '
  + 'procedencia es débil; AVIAM la aceptó el 19-dic-2026 con esta nota (models-src/v2/EVALUACION-v2.md, §6.1)';

// REXO-77/737-MAX (GPL-2.0-only by LICENSE:1-2): the 737-9, built on the 737-800YV of YV3399.
const REXO_737_MAX = Object.freeze({
  repo: 'REXO-77/737-MAX',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'omri_ha_muglob: modelo 3D original (README.md:3)',
    'Israel Emmanuel (naviat): sistemas y animaciones; SP-NTX, Captain Jake y Semir Gebran (CaptB): modelado 3D; '
      + 'Marsdolphin: sistemas (README.md)',
    'Gabriel Hernandez (YV3399), Josh Davidson (Octal450), legoboyvdlp y RenanMsV (BR-RVD): la base 737-800YV',
  ],
  upstream: OMRI_PROVENANCE,
  files: ['LICENSE', 'README.md'],
});

// naviat-dev/737-family (GPL-2.0-only by LICENSE:1-2), branch fde: the 737 MAX 8 (commit f1af12a took the 3D out of
// dev; only fde keeps it), from the same omri_ha_muglob model as REXO-77/737-MAX. Evaluated in
// models-src/v2/EVALUACION-v2.md (B38M).
const NAVIAT_737_FAMILY = Object.freeze({
  repo: 'naviat-dev/737-family',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'omri_ha_muglob: modelo 3D original (README.md:3)',
    'Austin Tallent (falconbird16), Braindamage, Captain Jake, Semir Gebran (CaptB) y SP-NTX: modelado 3D; '
      + 'Israel Emmanuel (naviat): sistemas y animaciones; Josh Davidson (Octal450): FDM; Marsdolphin: sistemas '
      + '(README.md)',
  ],
  upstream: 'el README de este repositorio dice «Original 3D model by omri_ha_muglob» (README.md:3) y nadie documenta '
    + 'la licencia de ese modelo original: el repositorio lo publica como GPL-2.0-only (LICENSE:1-2), pero la procedencia '
    + 'es débil; AVIAM la aceptó el 19-dic-2026 con esta nota (models-src/v2/EVALUACION-v2.md, §6.1); además, la rama '
    + 'fde es la única que conserva el 3D (el commit f1af12a lo retiró de dev) y el modelo está en construcción',
  files: ['LICENSE', 'README.md'],
});

// The pieces of naviat's 737 MAX 8 nose gear leg (not its bay or its doors).
const B38M_NOSE_GEAR = Object.freeze([
  'nlg.armL', 'nlg.armU', 'nlg.axle', 'nlg.scissorL', 'nlg.scissorU', 'nlg.steer', 'nlg.steer-pistonL1',
  'nlg.steer-pistonL2', 'nlg.steer-pistonR1', 'nlg.steer-pistonR2', 'nlg.steerL', 'nlg.steerR', 'nlg.strut1',
  'nlg.strut2', 'nlg.strut3', 'nlg.strut4', 'nlg.strut5', 'nlg.strut6', 'nlg.taxi-cable1', 'nlg.taxi-cable2',
  'nlg.taxi-cable3', 'nlg.tire',
]);

// FGMEMBERS/757-200 (GPL-2.0-or-later by LICENSE:4-7; GitHub reads it as NOASSERTION): the 757-200 of Liam Gathercole,
// Skyop and Isais Prestes, reworked by Juuso Tapaninen, with the Rolls-Royce RB211 nacelles. Evaluated in
// models-src/v2/EVALUACION-v2.md (B752).
const FGMEMBERS_757 = Object.freeze({
  repo: 'FGMEMBERS/757-200',
  licence: 'GPL-2.0-or-later',
  licenceEvidence: {
    path: 'LICENSE', line: 4,
    quote: 'This program is free software: you can redistribute it and/or modify\nit under the terms of the GNU General '
      + 'Public License as published by\nthe Free Software Foundation, either version 2 of the License, or any\nlater '
      + 'version.',
  },
  authors: [
    'Liam Gathercole, Skyop e Isais Prestes: el modelo 757-200 original (AUTHORS)',
    'Juuso Tapaninen: el exterior rehecho; John Williams (tikibar): variantes y modelos adicionales; evaair214: '
      + 'winglets; Jaap Keuter: correcciones (AUTHORS)',
  ],
  upstream: 'dogsaysmoo/757-200 (el mismo LICENSE y los mismos .ac)',
  files: ['LICENSE', 'AUTHORS', 'README'],
});
// The 757-200's light billboards (757-200.xml: select'ed by multiplayer switches, placed by constant translations).
const B752_LIGHT_OBJECTS = /^(rednav|greennav|strobelight_\d|beacon_\d|light_wing\d|winglight[LR]|center_light\d|rwy_turnoff\d|taxi_light)$/;

// YV3399/E-jet-family-YV (GPL-2.0-or-later declared by COPYING.md:1-2): the E-jet airframes of Semir Gebran (CaptB),
// Stefan Frank and legoboyvdlp. Shipped as GPL-2.0-only, the version its «or later» lets a recipient choose: its
// README.md:14 acknowledges material taken from legoboyvdlp's A320 (GPL-2.0-only), and COPYING.md:16 keeps a font
// under GPL 2.0 «but not "or later"» (Modelos 3D v2, PR 5; the owner's decision of 2026-12-19).
const YV3399_EJET = Object.freeze({
  repo: 'YV3399/E-jet-family-YV',
  licence: 'GPL-2.0-only',
  licenceEvidence: {
    path: 'COPYING.md', line: 1,
    quote: 'Unless stated otherwise, the contents of this package are released under the\nterms of the GNU General '
      + 'Public License (GPL) version 2.0 or later.',
  },
  licenceNote: 'que el repositorio declara GPL-2.0-or-later y aquí se toma en su versión 2 sola, como permite la '
    + 'cláusula «or later»: su `README.md` (línea 14) reconoce material del A320 de legoboyvdlp, que es GPL-2.0-only, '
    + 'y su `COPYING.md` (línea 16) deja una fuente tipográfica en la GPL 2.0 «but not "or later"» (decisión del '
    + 'dueño del 19 de diciembre de 2026)',
  authors: [
    'Semir Gebran (CaptB): modelo 3D',
    'Stefan Frank: modelo 3D',
    'Jonathan Redpath (legoboyvdlp): modelo 3D y sistemas',
    'Gabriel Hernandez (YV3399), D-ECHO y Tobias Dammers (mantenedor): E-jet-family-YV',
    'Narendran Muraleedharan y otros: la versión original (README.md)',
  ],
  upstream: null,
  files: ['COPYING.md', 'License.txt', 'README.md'],
});

// FGMEMBERS/CRJ700-family (GPL-2.0-or-later by LICENSE:1-2): Ryan Miller's CRJ900, the GPL copy the owner chose on
// 2026-12-16 (the author later relabelled the model CC-BY in another repository, which is not used).
const FGMEMBERS_CRJ = Object.freeze({
  repo: 'FGMEMBERS/CRJ700-family',
  licence: 'GPL-2.0-or-later',
  licenceEvidence: {
    path: 'LICENSE', line: 1,
    quote: 'All models, textures, markup and scripts licensed under the GNU General Public\nLicense, version 2 or above.',
  },
  authors: [
    'Ryan Miller: modelo 3D y FDM (README.md, CRJ900-set.xml)',
    'Zbyszek, SP-LEC, 07-BUT, Roland Hader (Quix0r), Robert Maheu y Thomas Ito-haigh: libreas y modelos (README.md)',
  ],
  upstream: 'CRJ700-family de Ryan Miller; el autor la reetiquetó después como CC-BY en otro repositorio, que no se '
    + 'usa: esta es la copia GPL anterior (decisión del dueño del 16 de diciembre de 2026)',
  files: ['LICENSE', 'README.md', 'Docs/Authors.html'],
});

// FGMEMBERS/ATR72 (GPL-3.0-only by README:13, «released under the GNU GPL v3 License», with no text of the licence in
// the repository: the official one of scripts/models/licences goes with the model): the ATR 72-500 of Narendran
// Muraleedharan and others, standing for the ATR 72-600. A single source: nothing GPL-2.0-only may join it.
const FGMEMBERS_ATR72 = Object.freeze({
  repo: 'FGMEMBERS/ATR72',
  licence: 'GPL-3.0-only',
  licenceEvidence: { path: 'README', line: 13, quote: 'LICENSE: This aircraft is released under the GNU GPL v3 License' },
  licenceNote: 'sin «or later»; el repositorio no trae el texto de la licencia, así que se acompaña el texto oficial de '
    + 'la GPL-3.0',
  authors: ['Narendran Muraleedharan, Donald Belcham, Dwayne Gable, Oliver (ot-666) y camelon (README)'],
  upstream: 'el proyecto ATR 72-500 C de Narendran Muraleedharan en Bitbucket (atr72-500-c-project, README)',
  files: ['README'],
});

// FGMEMBERS/Q400 (GPL-2.0-only by README.txt:8): the Q400 of Alex Park (MaverickAlex), remodelled by Florian K and
// D-ECHO. Its README.md says the repository is outdated; the current copy on GitHub (Umoxfo/QSeries) has the same mesh.
const FGMEMBERS_Q400 = Object.freeze({
  repo: 'FGMEMBERS/Q400',
  licence: 'GPL-2.0-only',
  licenceEvidence: {
    path: 'README.txt', line: 8, quote: 'As the dhc8-400 before, it is licensed under GPL v2.0 (see LICENSE.txt)',
  },
  authors: [
    'Alex Park (MaverickAlex): el dhc8-400 original',
    'Florian K: remodelado de la cabina y el exterior',
    'D-ECHO: exterior y sistemas',
  ],
  upstream: 'dhc8-400 de MaverickAlex; su README.md declara obsoleto el repositorio: la copia vigente en GitHub, '
    + 'Umoxfo/QSeries, tiene la misma malla',
  files: ['LICENSE.txt', 'README.md', 'README.txt'],
});

// GodBoyBr/CSeries (GPL-2.0-or-later by README.md:23-28): the C Series of ACJZA and others, with its history
// re-imported (its CS300.ac is byte for byte ACJZA's and FGMEMBERS's). A weak provenance the owner accepted on
// 2026-12-19 with a note in the NOTICE.
const GODBOYBR_CSERIES = Object.freeze({
  repo: 'GodBoyBr/CSeries',
  licence: 'GPL-2.0-or-later',
  licenceEvidence: {
    path: 'README.md', line: 23,
    quote: 'License: GPL2+\n\nThis program is free software; you can redistribute it and/or\nmodify it under the terms of '
      + 'the GNU General Public License\nas published by the Free Software Foundation; either version 2\nof the License, '
      + 'or (at your option) any later version.',
  },
  licenceNote: 'procedencia débil aceptada por el dueño el 19 de diciembre de 2026: GodBoyBr/CSeries es una copia de '
    + 'ACJZA/CSeries con la historia reimportada (su CS300.ac es el mismo archivo, byte a byte, que el de ACJZA y el de '
    + 'FGMEMBERS), así que la autoría y la licencia se toman de su README',
  authors: [
    'ACJZA: CSeries (modelo 3D)',
    'Joshua Davidson (Octal450 / it0uchpods), Jonathan Redpath, D-ECHO, Pakistan-1, Gabriel Hernandez y Wesley Ou '
      + '(C-FWES): colaboradores (README.md)',
  ],
  upstream: 'ACJZA/CSeries, del que es una copia con la historia reimportada; respaldo con la misma licencia y sin '
    + 'reversas: ACJZA/CSeries en b2d4548a5b24ab7b2822b247397f08a77da97396',
  files: ['COPYING', 'README.md'],
});
// The CS100 lends the A220-300 what its own CS300.ac lacks or merges (the wing with its flaps, slats-less leading
// edge, spoilers and ailerons, the engines with their reversers, the tail and the gear with its doors), each group
// moved onto the CS300's fuselage: the wing by its belly fairing (+0.05 m), the tail by the end of the tail cone
// (−1.40 m: the CS300's aft plug) and the nose gear onto the CS300's own (+1.81 m: its forward plug).
const CS100_WING = Object.freeze([
  'wings', 'winglts', 'Circle', /^aileron[LR]$/, /^flap/, /^spoiler/, /^engine[LR]/, 'enginefix.', /^nacelle[LR]$/,
  /^fan[LR]$/, /^spinner[LR]$/, /^eng\.\d\.reverser$/, /^gear[LR]/, /^wheel[LR]$/,
]);
const CS100_TAIL = Object.freeze(['hstab', /^elevator[LR]$/, 'vstab', 'rudder']);
const CS100_NOSE_GEAR = Object.freeze([/^gearF/, 'wheelF', /^geardoorF\d$/]);
const CS300_FUSELAGE = Object.freeze(['body', 'body.002', /^door[FR][LR]$/, 'apu.chrome', 'windows', 'fuselage',
  'fuselage.001']);

// JMaverick16/Airbus_A330 (GPL-2.0-only by LICENSE:1-2): the A330 family of Josh Davidson (Octal450) and others, on
// the exterior of TheOmegaHangar (Narendran Muraleedharan), released under GPL in FGMEMBERS/A330-200 and -300 (README),
// which only stand for the provenance here (Modelos 3D v2, PR 6; models-src/v2/EVALUACION-v2.md, A332 and A333).
const JMAVERICK_A330 = Object.freeze({
  repo: 'JMaverick16/Airbus_A330',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'Narendran Muraleedharan (TheOmegaHangar): el modelo exterior original (FGMEMBERS/A330-200 y A330-300, README)',
    'Josh Davidson (Octal450): FDM y sistemas; Jonathan Redpath (legoboyvdlp), J Maverick 16, merspieler y Matthew '
      + 'Maring (mattmaring): sistemas; Thorsten Herrmann (TH-555) y Andrea Vezzali (vezza): cabina (README.md)',
  ],
  upstream: 'geometría de TheOmegaHangar (Narendran Muraleedharan), publicada bajo la GPL en FGMEMBERS/A330-200 '
    + '(README:9, «This aircraft has been recently released under GPL clauses») y FGMEMBERS/A330-300; las texturas cuyo '
    + 'permiso estaba pendiente (README:9) no se usan: el modelo no lleva texturas',
  files: ['LICENSE'],
});
// The provenance of the A330's geometry (only files: README and the GPLv2 text), as a source that lends nothing.
const A330_PROVENANCE = Object.freeze({
  A332: Object.freeze({
    role: 'provenance', repo: 'FGMEMBERS/A330-200', licence: 'GPL-2.0-only',
    licenceEvidence: { path: 'README', line: 9, quote: 'NOTE- <b>This aircraft has been recently released under GPL clauses.</b>' },
    authors: ['Narendran Muraleedharan (TheOmegaHangar)'],
    upstream: 'TheOmegaHangar (omega95-aircraft); solo procedencia: no aporta geometría',
    files: ['COPYING', 'README'],
  }),
  A333: Object.freeze({
    role: 'provenance', repo: 'FGMEMBERS/A330-300', licence: 'GPL-2.0-only',
    licenceEvidence: { path: 'COPYING', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
    authors: ['Narendran Muraleedharan (TheOmegaHangar): «an extended version of the Airbus A330-200 series by '
      + 'TheOmegaHangar» (README:1)'],
    upstream: 'TheOmegaHangar (omega95-aircraft); solo procedencia: no aporta geometría',
    files: ['COPYING', 'README'],
  }),
});

// FGMEMBERS/A350XWB (GPL-2.0-or-later by README.md:7, «Released under GPL2+»): the A350-900 of Sbyx, Juuso Tapaninen
// and others, with its own four-wheel bogies. A weak provenance the owner accepted on 2026-12-19 with a note in the
// NOTICE: the GPL is the mirror's, the upstream has no licence and the .ac came from a forum archive (Modelos 3D v2,
// PR 6; models-src/v2/EVALUACION-v2.md, A359, §6.1).
const A350_PROVENANCE = 'procedencia débil aceptada por el dueño el 19 de diciembre de 2026: la GPL2+ la declaró el '
  + 'espejo FGMEMBERS (IAHM-COL, que añadió COPYING el 21-abr-2015); el repositorio de origen, Sbyx13/A350XWB, no tiene '
  + 'licencia; el .ac se sustituyó el 25-jun-2015 por uno de un archivo RAR del foro de FlightGear (commit f154531b6c) '
  + 'y RenanMsV lo reexportó en 2017; Juuso Tapaninen declaró CC-BY-NC su obra de 2014 en otro repositorio, pero aquí '
  + 'no hay ninguna declaración CC ni commits suyos en el .ac (models-src/v2/EVALUACION-v2.md, A359 y §6.1)';
const FGMEMBERS_A350 = Object.freeze({
  repo: 'FGMEMBERS/A350XWB',
  licence: 'GPL-2.0-or-later',
  licenceEvidence: { path: 'README.md', line: 7, quote: '* Released under GPL2+' },
  licenceNote: A350_PROVENANCE,
  authors: [
    'Brendan O\'Gara (Sbyx), Juuso Tapaninen (jormapaappa1235) y otros (README.md: «By Sbyx, Jormappapa and other»)',
    'Chris Leung (ACJZA), Chris Andrews (DARK-L) y Joshua Davidson (it0uchpods/411): colaboradores',
    'RenanMsV: reexportación del .ac (2017)',
  ],
  upstream: 'Sbyx13/A350XWB (sin licencia); la GPL2+ la declara el espejo FGMEMBERS (IAHM-COL, 2015); el .ac se '
    + 'reexportó en 2017 desde un archivo RAR del foro: procedencia débil, aceptada por AVIAM el 19-dic-2026 con esta '
    + 'nota',
  files: ['COPYING', 'README.md'],
});

// The A330-900's sharklets (Modelos 3D v2, PR 6): the A350-900's winglets (winglet.left and winglet.right of
// A350XWB-900.ac) fitted onto the A330-300's wingtips, as models-src/v2/EVALUACION-v2.md (A339) proposes. Measured in
// the app's frame of each source as walked (the A330's wing in its static droop): the A350's winglet root, a chord of
// 2.15 m from y −9.17 to −11.32 m at x ±29.93 m and z 3.72 m, goes onto the A330's tip, a chord of 1.89 m from y
// −13.17 to −15.06 m at x ±29.03 m and z 0.43 m (scaled × 0.879 along the chord); outward and upward × 1.09, so its
// 2.44 m reach out to the tip makes the 64 m span of types.js once the model is fitted to its length (× 1.0097). The
// shape and size of the A330neo's real sharklet are estimated.
const A339_SHARKLETS = Object.freeze([-1, 1].map(side => Object.freeze({
  role: 'donor', set: 'A350XWB-900-set.xml', ...FGMEMBERS_A350,
  objects: [side < 0 ? 'winglet.left' : 'winglet.right'],
  placeM: { fromM: [side * 29.93, -9.17, 3.72], toM: [side * 29.03, -13.17, 0.43], scale: [1.09, 0.879, 1.09] },
  note: `Del A350-900 (A350XWB-900.ac) se toma el winglet ${side < 0 ? 'izquierdo' : 'derecho'} como sharklet del `
    + 'A330-900, ajustado a la punta del ala del A330-300: su raíz, de 2,15 m de cuerda, se lleva a la de 1,89 m de la '
    + 'punta (× 0,879 a lo largo de la cuerda) y se agranda × 1,09 hacia fuera y hacia arriba para los 64 m de '
    + 'envergadura (forma y tamaño estimados).',
})));

// FGMEMBERS/A380 (GPL-2.0-or-later by A380-set.xml:409, «released under GPL as part of the FlightGear.org project»,
// GPL without a version and the GPLv2 text in COPYING: version 2 or, by its § 9, any later): the A380 of FGData, by
// Ampere K., Innis Cunningham, Fahim Dalvi, Scott Hamilton and others, not the A380-omega, which has CC-BY-NC-3.0
// contributions (Modelos 3D v2, PR 6; models-src/v2/EVALUACION-v2.md, A388). Its tail plane, pylons, belly fairing and
// engines are .3ds files (lib/threeds.mjs).
const FGMEMBERS_A380 = Object.freeze({
  repo: 'FGMEMBERS/A380',
  licence: 'GPL-2.0-or-later',
  licenceEvidence: {
    path: 'A380-set.xml', line: 409,
    quote: 'The A380 Aircraft is released under GPL as part of the FlightGear.org project.',
  },
  licenceNote: '«GPL» sin versión, con el texto de la GPLv2 en COPYING: por su § 9, la versión 2 o cualquier posterior',
  authors: [
    'Ampere K. (Ampere.K), Innis Cunningham (fuselaje, 2008), Fahim Dalvi y Scott Hamilton (A380-set.xml: '
      + '«Ampere.K, I.Cunningham, F.Dalvi, S.Hamilton, et al»)',
    'Gijs de Rooy (ala, 2010), Curtis Olson (revisión inicial, 2005) y d-laser (posiciones de puertas, 2015)',
  ],
  upstream: 'el A380 de FGData (FlightGear.org, 2005-2013); no es el A380-omega, que tiene aportes CC-BY-NC-3.0 y no se '
    + 'usa',
  files: ['COPYING'],
});

// What the A330-200 and -300 of JMaverick16 share (the Rolls-Royce Trent 772B-60 variant, A330-243 and -343).
const A330_RECIPE = Object.freeze({
  // The radome's bulkhead (noseradio) and two chrome plates of the cockpit (Chrome.001wi), unseen from outside, and the
  // Pratt & Whitney nacelle's inner skin that trent772b-60.ac keeps inside the Rolls-Royce one (pw.nacelle0_).
  exclude: ['noseradio', { material: 'Chrome.001wi' }, /^pw\./],
  driverMap: {
    // The slats (float[11], 0–1) and the four cascade doors of each Trent reverser (float[2] left, float[3] right, 0–1
    // to ±40°) through the multiplayer properties A330-main.xml fills.
    'sim/multiplay/generic/float[11]': 'flap',
    'sim/multiplay/generic/float[2]': 'reverser',
    'sim/multiplay/generic/float[3]': 'reverser',
    // The six spoilers of each wing in degrees: 50° fully deployed (the A330's ground spoilers).
    'fdm/jsbsim/hydraulics/spoiler-*/final-deg': { driver: 'spoiler', input: [0, 50] },
  },
  overrides: [
    // «inner» reads as an inside (dark): the inner flaps, their supports and the inner ailerons are skin.
    { match: /^(flap\.inner(\.support)?[01]|aileron\.inner[01])$/, surface: 'paint', zone: 'controlSurface' },
    // The doors over the main gear's legs, in the wing root's underside.
    { match: /^(Left|Right)GearRodDoor$/, surface: 'paint', zone: 'belly' },
    // The rudder reaches below the crown, where a control surface takes the fuselage's colour: it is the fin's, whole.
    { match: 'rudder', zone: 'fin' },
  ],
  // The nose gear carries two lamps A330-243-main.xml names «Nosegear landing light»: the first is the taxi light (its
  // XML is taxilight.xml), the second the take-off light.
  lights: { families: { 'Nosegear landing light ALS': 'taxi' } },
  // The main gear's two belly doors close a bay 6.9 m wide and 4.2 m long in the belly fairing: the pose check closes
  // holes up to 4.4 m across (the gap between the fuselage and a nacelle, over 5 m, stays open). The flaps are Fowler
  // flaps: A330-243-main.xml slides them aft 0.45 m (inner) and 0.58 m (outer) before they turn, so at full flap they
  // end up to 0.53 m farther from their hinge line than at rest.
  poses: { fillM: 2.2, flapHingeM: 0.6 },
  // The model measures 58.36 m (−0.78 %): scaled alike to the 58.82 m of types.js.
  fit: 'length',
  gear: 'model',
  cabin: { source: 'tabla' },
});

// franck-vmd/Boeing-777-Flightgear (GPL-2.0-only by LICENSE:1-2): the 777-VMD of Franck VMD, rebuilt from the
// FGAddon 777 of Syd Adams and others (777-VMD/AUTHORS), the source the owner chose on 2026-12-16 (the FGMEMBERS copy
// has no licence file). Evaluated in models-src/v2/EVALUACION-v2.md (B772, B77W).
const FRANCK_777 = Object.freeze({
  repo: 'franck-vmd/Boeing-777-Flightgear',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'Franck VMD: modelos 3D, mapeado UV, XML, Nasal, efectos y flexión del ala (777-VMD/AUTHORS)',
    'Syd Adams (modelos 3D), Karla (modelo 3D), Wojciech Kaczmarski (modelos 3D), Leszek Tejwan (modelado 3D), Justin '
      + 'Smithies, Joshua Davidson, Jonathan Redpath, Thorsten Brehm y Anders Gidenstam: el 777 anterior (777-VMD/AUTHORS)',
  ],
  upstream: 'el 777 de FGAddon (Syd Adams y otros), rehecho por Franck VMD; la copia de FGMEMBERS no trae archivo de '
    + 'licencia, esta sí (GPL-2.0)',
  files: ['LICENSE', 'README.md', '777-VMD/AUTHORS'],
});

// IskenderWang/787-family (GPL-2.0-only by LICENSE:1-2): the 787 family of FlightGear, from the FGAddon 787-8 of
// Omega95 and others with the 3D of Joshua W; the 787-9 by Jonathan Redpath and MSA-S23 (Authors.md). Evaluated in
// models-src/v2/EVALUACION-v2.md (B788, B789).
const ISKENDERWANG_787 = Object.freeze({
  repo: 'IskenderWang/787-family',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'IskenderWang, Marsdolphin, Pilot2938, Nicolás Castellán y Naviat: mantenedores (Authors.md)',
    'Joshua W: modelo del 787-8 original; Thomas Albrecht (radi): flexión del ala y luces ALS; Omega95, Redneck y otros: '
      + 'cabina, FDM y sistemas (Authors.md)',
    'MSA-S23 y Jonathan Redpath: 3D del 787-9 y el 787-10 (Authors.md)',
  ],
  upstream: 'el 787-8 de FGAddon (README); el 787-9 de Jonathan Redpath venía de legoboyvdlp/787-9, que hoy da 404: su '
    + 'autoría consta solo en Authors.md',
  files: ['LICENSE', 'README', 'README.md', 'Authors.md'],
});

// The elevators and the rudder take the stabiliser's and the fin's paint whole: as control surfaces, what lies within
// the fuselage's width or under its crown came out in the body's colour (a red elevator root, a white rudder foot).
const BOEING_TAIL_OVERRIDES = Object.freeze([
  { match: /^([lr]stab|[lr]helevator|[LR]Helevator|elevator_(left|right))$/, zone: 'stabiliser' },
  { match: /^(rudder|LRudder|Rudder)$/, zone: 'fin' },
]);

// What the 787-8 and the 787-9 of IskenderWang share (787-8-GEnx.xml and 787-9-GEnx.xml: one airframe each, the same
// GEnx-1B nacelles, gear, lights and animation-common.xml).
const B787_RECIPE = Object.freeze({
  // The GEnx's inner stages (lhfans and rhfans, 75 600 △ each, unseen inside the nacelles, as the evaluation says) and
  // the fans' blurred discs FlightGear shows above 25 % N1 (eng1fan1, eng2fan1).
  exclude: ['lhfans', 'rhfans', /^eng[12]fan1$/],
  tessellate: true,
  overrides: [
    ...BOEING_TAIL_OVERRIDES,
    // The nacelles' cowls (no1enge, no2enge) are named for nothing the zones read and their lips («front») only for
    // their place: the wing's grey split each nacelle in two.
    { match: /^no[12]enge$/, zone: 'engine' },
    { match: 'front', surface: 'metal', zone: 'engine' },
  ],
  // The cabin windows are panes laid over a skin without holes: its vertices under them came out black, and the smear
  // ran to the next window or the door.
  decalAo: ['windows-bright'],
  // Parked: the main struts 0.32 compressed (1.2 m of travel: 0.38 m up) and the nose's not, which brings the main
  // wheels level with the nose wheel's; as modelled, unloaded, the nose wheel hung 0.64 m over the ground.
  staticCompression: 0.32,
  bake: { 'gear/gear[0]/compression-norm': 0 },
  notes: ['La pose de reposo es la del avión estacionado: los amortiguadores del tren principal comprimidos 0,38 m, con '
    + 'todas las ruedas en el suelo.'],
  // The ram air turbine stays stowed (RAT.xml shows it by this switch): it hung under the belly of every aircraft.
  fixed: { '/controls/electric/ram-air-turbine': false },
  // FlightGear hangs each bogie 20° toes up in the air and levels it with the first 0.15 of the strut's compression.
  // The app shows the gear down mostly on the ground, so the bogie is level all the way: this turn held at its end,
  // against the compression's own 20°.
  bakeAnimations: [1, 2].map(gear => ({
    objects: [gear === 1 ? 'LeftGearBaseRod' : 'RightGearBaseRod'], property: `gear/gear[${gear}]/position-norm`, value: 1,
    why: `el bogie ${gear === 1 ? 'izquierdo' : 'derecho'} (${gear === 1 ? 'LeftGearBaseRod' : 'RightGearBaseRod'}) va `
      + 'nivelado: FlightGear lo cuelga 20° en vuelo y lo nivela al comprimirse el amortiguador, como en plataforma',
  })),
  poses: {
    // The main gear bays are a hole in the belly about 5 m wide, under doors that close at both ends of the travel:
    // the gear check closes holes up to 5.2 m.
    fillM: 2.6,
    // The nose gear's forward doors, shut, sit 16 cm under the skin line in the source (0.01 m past the margin).
    envelopeMarginM: 0.17,
  },
  gear: 'model',
  cabin: { source: 'tabla' },
});

// The 787's lights: the light XMLs and, by name, the lenses of the AC3D model. `logoY`: where the type's logolts lens
// sits along the fuselage (its stabiliser is 2.5 m further aft on the 787-9).
function b787Lights(logoY) {
  return {
    // The tail, strobe and turn-off lights are lenses of the AC3D model the light XMLs do not place.
    objects: { tlight: 'nav-tail', 'lights.001': 'strobe-tail', lhturnoffl: 'turnoff-left', rhturnoffl: 'turnoff-right' },
    // The logo and wing lights are one lens object for both sides (logolts on the stabiliser, 9.4 m across; winglts on
    // the fuselage, 5.8 m across): a light at each end.
    add: [-1, 1].flatMap(side => [
      { kind: side < 0 ? 'logo-left' : 'logo-right', pos: [side * 4.6, logoY, 2.63],
        why: `en el extremo ${side < 0 ? 'izquierdo' : 'derecho'} de logolts, la lente de las luces del logotipo sobre el `
          + 'estabilizador, un solo objeto para los dos lados' },
      { kind: side < 0 ? 'wing-left' : 'wing-right', pos: [side * 2.8, 8.98, 1.26],
        why: `en el extremo ${side < 0 ? 'izquierdo' : 'derecho'} de winglts, la lente de las luces de inspección del `
          + 'ala en el fuselaje, un solo objeto para los dos lados' },
    ]),
  };
}

// Gijsrooy/747-400 (GPL-2.0-only by COPYING:1-2): the 747-400 of Gijs de Rooy, the author's own repository (the
// FGMEMBERS/747-400 mirror has the same mesh). Low detail: the only GPL 747-400 on GitHub. Evaluated in
// models-src/v2/EVALUACION-v2.md (B744).
const GIJSROOY_747 = Object.freeze({
  repo: 'Gijsrooy/747-400',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'COPYING', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'Gijs de Rooy: desarrollador principal y modelo 3D (747-400-set.xml)',
    'Josh Davidson (Octal450), Jonathan Redpath (legoboyvdlp), Ivan Ngeow, Alexander Barrett y Ron Jensen: sistemas, '
      + 'FDM y otros aportes (747-400-set.xml)',
  ],
  upstream: 'el repositorio del autor; el espejo FGMEMBERS/747-400 (887ff47) tiene la misma geometría',
  files: ['COPYING', 'README.md'],
});

// What the 777-200 and the 777-300ER of franck-vmd share (777-200-v2.xml and 777-300ER-v2.xml are the same model
// with their own fuselage, doors and wingtips): the curation, the classes, the drivers, the rides and the bogies.
const B777_RECIPE = Object.freeze({
  // The cabin (walls, floor, partitions, curtains, rest areas and their lamps), seen only through the windows; the
  // nacelles' internal piping (LHEngChrome1.001, 107 448 △ unseen inside both nacelles, as the evaluation says); the
  // reversers' blocker doors (clapet*: one mesh per engine side that FlightGear turns into a ring of seven, inside the
  // duct).
  exclude: [
    /^(mur(\.001)?|cloison|plancher|plancher eclairage|repos|rideau|porterepos|portecloison\d|sortiewclumiere)$/,
    'window mix interieur', 'LHEngChrome1.001', /^clapet/,
    // The lights' billboards (the flashes and halos FlightGear shows when a light is on) and the floodlights' quads
    // (spot ext, over the whole airframe): effects, not geometry. Their objects place the lights (lights.objects).
    /^(Beacon0[12]|Strobe0[1-3]|redflash|greenflash|whiteflash[12]?)$/, 'spot ext',
    // More of them: the glow on the forward belly by night (a glass band 13 m long over the skin) and the diamonds of
    // the navigation lights, 1.3 m across the wingtips.
    /^Fuselagelumiere-[lr]$/, 'rednav', 'greennav',
    // What the 777-300ER keeps of its cabin under other names: the ceiling, its placards and exit signs, door lamps.
    /^(plafond|placar|sortiewc|lumiere auto porte( eteint)?)$/,
    // The windscreen's two front panes, facing in: the whole windscreen is closed (b777Windscreen).
    'wiperglace',
  ],
  // The skin is one ring per panel run round its windows: fanned, it covered them.
  tessellate: true,
  overrides: [
    ...BOEING_TAIL_OVERRIDES,
    // The nacelles' skin (AFR7, a livery sheet), which its name («chrome») would make metal.
    { match: 'LHEngChrome1', surface: 'paint', zone: 'engine' },
    // The fan cowls between the reversers and the lip (moteur1 to 4), named for nothing the zones read: the wing's grey
    // split each nacelle in two.
    { match: /^moteur[1-4]$/, zone: 'engine' },
  ],
  // The fans and the spinners (Inlets) turn with engines/engine[n]/rpm: fans, not propellers.
  kinds: { Lfan: 'fan', Rfan: 'fan', LInlets: 'fan', RInlets: 'fan' },
  driverMap: {
    // The reversers' translating sleeves (Reversers*, 0.7 m aft) by the multiplayer aliases of reverser-norm.
    'sim/multiplay/generic/float[6]': 'reverser',
    'sim/multiplay/generic/float[76]': 'reverser',
    // The spoilers in degrees (/fcs/spoilers/*-final-deg): 45° fully deployed, as estimated (the FCS is not pinned).
    'sim/multiplay/generic/float[50]': { driver: 'spoiler', input: [0, 45] },
    'sim/multiplay/generic/float[51]': { driver: 'spoiler', input: [0, 45] },
    'sim/multiplay/generic/float[60]': { driver: 'spoiler', input: [0, 45] },
    'sim/multiplay/generic/float[61]': { driver: 'spoiler', input: [0, 45] },
  },
  // The main struts' compression in metres (LHstrut, RHstrut), parked: the main wheels level with the nose wheel's, which
  // hung 0.15 m over the ground.
  bake: { 'sim/multiplay/generic/float[1]': 0.15, 'sim/multiplay/generic/float[2]': 0.15 },
  notes: ['La pose de reposo es la del avión estacionado: los amortiguadores del tren principal comprimidos 0,15 m, con '
    + 'todas las ruedas en el suelo.'],
  // The main gear's side braces fold up along the leg in FlightGear by four nested turns under the leg's own three:
  // more steps than a chain holds. Each rides its lock brace (Llockbrace and Llockbrace.001 on the left), which folds
  // with the leg, so with the gear up they lie in the bay.
  ride: Object.fromEntries(['L', 'R'].flatMap(side => ['lbrace', 'lbrace1', 'lockbrace1']
    .flatMap(name => [[`${side}${name}`, `${side}lockbrace`], [`${side}${name}.001`, `${side}lockbrace.001`]]))),
  // FlightGear tilts each six-wheel bogie 18° for the retraction (LHaxle, gear/gear[1]: -18° below 0.95) and levels it
  // again in the air by an expression of the struts' compression (-19°), which the parts do not evaluate: left alone
  // the bogie would retract tilted and its forward wheels would hang 0.5 m out of the bay. It is held level.
  bakeAnimations: [1, 2].map(gear => ({
    objects: [gear === 1 ? 'LHaxle' : 'RHaxle'], property: `gear/gear[${gear}]/position-norm`, value: 1,
    why: `el bogie ${gear === 1 ? 'izquierdo' : 'derecho'} (${gear === 1 ? 'LHaxle' : 'RHaxle'}) se recoge nivelado: `
      + 'FlightGear lo inclina 18° para recogerlo (gear/gear[' + gear + ']/position-norm por debajo de 0,95) y lo '
      + 'vuelve a nivelar con una expresión de la compresión de los amortiguadores que la tubería no evalúa',
  })),
  poses: {
    // The main gear bays are a hole in the belly about 5 m wide (the bogie, 3 m long, under doors that close only part
    // of it): the gear check closes holes up to 5.2 m.
    fillM: 2.6,
    // The flaps are Fowler flaps: FlightGear moves them up to 0.6 m aft and 1.4 m on their tracks before it turns them
    // about a fixed hinge line, so at full flap they end up to 1.17 m farther from it than at rest.
    flapHingeM: 1.2,
  },
  // The sources measure 1.1 % (777-200) and 1.2 % (777-300ER) longer than types.js: scaled alike to its length.
  fit: 'length',
  lights: {
    // The compositor lights of Lights/light-200.xml (light-300.xml), named for their place: the centre landing light
    // and the taxi light under the nose, the wing-root landing lights, the runway turn-off lights, the wing and the logo
    // lights.
    families: {
      'CTRLND.spot': 'landing', 'CTRLND.spot2': 'taxi', 'LHLND.spot': 'landing', 'RHLND.spot': 'landing',
      'Run.spotL': 'turnoff', 'Run.spotR': 'turnoff', WingL: 'wing', WingR: 'wing', TailL: 'logo', TailR: 'logo',
    },
    // The navigation, strobe and beacon lights are billboards and lenses of the AC3D model, switched by selects.
    objects: {
      rednav: 'nav-left', greennav: 'nav-right', rlight: 'nav-tail', Strobe02: 'strobe-left', Strobe01: 'strobe-right',
      Strobe03: 'strobe-tail', Beacon02: 'beacon-bottom',
    },
  },
  gear: 'model',
  cabin: { source: 'tabla' },
});

// The compositor's spots light the airframe from the air (the logo ones 4 m over the stabiliser, the landing ones 5.6 m
// ahead of the wing, the wing ones 0.4 m under it), and the 777-300ER's top beacon billboard sits in its cabin: as
// lamps they floated. Each goes on the airframe. `aftM`: how much further aft the type's stabiliser is.
const b777Lights = (landingModelM, aftM) => ({
  ...B777_RECIPE.lights,
  remove: [b777LandingLightsModel(landingModelM)],
  drop: ['logo-left', 'logo-right', 'landing-left', 'landing-right', 'wing-left', 'wing-right'],
  add: [
    { kind: 'beacon-top', pos: [0, 6.116, 3.15], why: 'en su lente (redlight), sobre el lomo' },
    ...[-1, 1].flatMap(side => {
      const where = side < 0 ? 'izquierda' : 'derecha';
      return [
        { kind: side < 0 ? 'logo-left' : 'logo-right', pos: [side * 5, -32.5 - aftM, 1.81],
          why: `la luz ${where} del logotipo sobre el estabilizador: Lights/light-*.xml pone su foco 4 m en el aire` },
        { kind: side < 0 ? 'landing-left' : 'landing-right', pos: [side * 4.1, 3.24, -1.45],
          why: `la luz ${where} de aterrizaje en la raíz del ala: su foco está 5,6 m por delante, en el aire` },
        { kind: side < 0 ? 'wing-left' : 'wing-right', pos: [side * 3.75, 3.45, -1.5],
          why: `la luz ${where} de inspección del ala en su lente (WingsLight): su foco está 0,4 m bajo el ala` },
      ];
    }),
  ],
});

// The 777's windscreen is one hole of its skin, from one side of the flight deck to the other behind its posts: the
// source closes only its two front panes (wiperglace), so through the side ones the far side of the skin showed, in the
// livery's colour. `noseM`: how much further forward the type's nose is.
const b777Windscreen = noseM => [{
  object: 'Fuselage', material: 'AFR1', count: 1, name: 'cockpit.windshield', band: true, insetM: 0.03,
  box: { min: [-2, 22 + noseM, 0.2], max: [2, 24.2 + noseM, 1.2] },
  note: 'Cerradas con vidrio las ventanas de la cabina de mando, que en la fuente son un solo hueco de la piel tras sus '
    + 'montantes (solo trae los dos cristales de delante, wiperglace, que se quitan)',
}];

// The sub-model that holds the compositor lights (LandingLights, Lights/light-200.xml at the model's origin) reads as a
// landing light of its own at the origin, nearM in the model's final metres: it goes.
const b777LandingLightsModel = nearM => ({
  kinds: ['landing-nose'], nearM,
  note: 'Quitada la luz de aterrizaje que el submodelo LandingLights (el que trae las luces de Lights/light-*.xml) dejaba '
    + 'en el origen del modelo, donde no hay ninguna',
});

// c172p-team/c172p (GPL-2.0-only by LICENSE:1-2): the Cessna 172P of David Megginson and the c172p team, whose
// propeller comes from Syd Adams' and Heiko Schulz's c182s (Thanks:9, «GNU GPL V2.0»). Evaluated in
// models-src/v2/EVALUACION-v2.md (C172).
const C172P_TEAM = Object.freeze({
  repo: 'c172p-team/c172p',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'LICENSE', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  authors: [
    'David Megginson: el modelo original',
    'Gilberto Agostinho (gsagostinho), Wayne Bragg (wlbragg), Juan Vera del Campo (Juanvvc), onox, thevirtualfer, '
      + 'Daniel Dubreuil (Dany93), Jonathan Redpath (legoboyvdlp), Jonathan Schellhase (dg-505), Tuomas Kuosmanen '
      + '(tigert), Anders Gidenstam (AndersG), Waldo Kitty (wkitty42), algefaen, Horacio, D-ECHO, Jarl Arntzen '
      + '(jarlarntzen), Benedikt Hallinger, Sascha Reißner y Josh Davidson: equipo c172p (c172p-set.xml)',
    'Syd Adams y Heiko Schulz: la pala de la hélice, del c182s (Thanks)',
  ],
  upstream: 'la hélice viene del c182s de Syd Adams y Heiko Schulz, «GNU GPL V2.0» (Thanks:9)',
  files: ['LICENSE', 'README.md', 'Thanks'],
});

// FGMEMBERS/KingAir-350 (GPL-2.0-or-later by README.md:6 and 18-21): the Super King Air 350 of JWocky and others, in
// alpha (KingAir-350-set.xml:22). Evaluated in models-src/v2/EVALUACION-v2.md (B350).
const FGMEMBERS_KINGAIR = Object.freeze({
  repo: 'FGMEMBERS/KingAir-350',
  licence: 'GPL-2.0-or-later',
  licenceEvidence: {
    path: 'README.md', line: 18,
    quote: 'This program is free software; you can redistribute it and/or\nmodify it under the terms of the GNU General '
      + 'Public License\nas published by the Free Software Foundation; either version 2\nof the License, or (at your '
      + 'option) any later version.',
  },
  authors: [
    'JWocky, it0uchpods, IAHM-COL, SM y GabrielYV (KingAir-350-set.xml)',
    'D-ECHO, Lesbof y Bomber (README.md, 2016-2017)',
  ],
  upstream: 'ninguna fuera de este repositorio; el modelo está en estado alfa (KingAir-350-set.xml, línea 22: «Alpha»): '
    + 'flaps de 18 triángulos y puertas sin animar',
  files: ['COPYING', 'README.md'],
});

// FGMEMBERS/GulfstreamG550 (GPL-2.0-only by COPYING:1-2): the G550 of xsaint (2009), first shipped by UnitedFreeWorld
// (Readme_First.txt:7-8); the GPL rests on FGMEMBERS' COPYING, a weak provenance the owner accepted on 2026-12-16. It
// stands for the Gulfstream V (GLF5), of the same airframe. Evaluated in models-src/v2/EVALUACION-v2.md (GLF5).
const FGMEMBERS_G550 = Object.freeze({
  repo: 'FGMEMBERS/GulfstreamG550',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'COPYING', line: 1, quote: 'GNU GENERAL PUBLIC LICENSE\nVersion 2, June 1991' },
  licenceNote: 'procedencia débil aceptada por el dueño el 16 de diciembre de 2026: el autor (xsaint, 2009; '
    + '`GulfstreamG550-set.xml`, línea 11) lo publicó primero en UnitedFreeWorld (`Readme_First.txt`, líneas 7-8) sin '
    + 'licencia escrita, y la GPL descansa en el `COPYING` del espejo de FGMEMBERS',
  authors: ['xsaint (2009): el G550 (GulfstreamG550-set.xml, Readme_First.txt)'],
  upstream: 'xsaint (2009), distribuido primero en UnitedFreeWorld (Readme_First.txt:7-8); la GPL descansa en el COPYING '
    + 'de FGMEMBERS',
  files: ['COPYING', 'README.md', 'Readme_First.txt'],
});

// FGMEMBERS/AS350 (GPL-2.0-only by AS350-set.xml:8 and COPYING:1-2): the AS350 «Squirrel» of StuartC and FGUK, with
// Maik Justus' FDM. The «or later» of AS350-passenger-set.xml:6-7 covers only that file, which is not used. Evaluated
// in models-src/v2/EVALUACION-v2.md (AS50).
const FGMEMBERS_AS350 = Object.freeze({
  repo: 'FGMEMBERS/AS350',
  licence: 'GPL-2.0-only',
  licenceEvidence: { path: 'AS350-set.xml', line: 8, quote: '<license>GPL v2</license>' },
  authors: ['StuartC: modelo 3D', 'Maik Justus: FDM', 'FGUK (fguk.eu)'],
  upstream: 'FGUK (README.md:4)',
  files: ['COPYING', 'README.md'],
});

// FGMEMBERS/ec135 (GPL-2.0-only by README.txt:3 and ec135p2-set.xml:23): the EC135 P2 of Heiko Schulz. Evaluated in
// models-src/v2/EVALUACION-v2.md (EC35).
const FGMEMBERS_EC135 = Object.freeze({
  repo: 'FGMEMBERS/ec135',
  licence: 'GPL-2.0-only',
  licenceEvidence: {
    path: 'README.txt', line: 3,
    quote: 'This Model of an Eurocopter EC135 is made for FlightGear and stands under the terms of GPLv2.',
  },
  authors: [
    'Heiko Schulz: autor principal y del modelo 3D', 'Maik Justus: FDM', 'Melchior Franz: Nasal',
    'Oliver Thurau: partículas', 'sanni: animación del piloto', 'f-sig: instrumentos', 'Sebastian Dietrich: GTX330',
  ],
  upstream: 'el EC135 de Heiko Schulz (README.txt:19)',
  files: ['LICENSE', 'README.txt'],
});

/** The FlightGear recipes v2, by type (the other types are built from their v1 sources). */
export const FG_RECIPES = Object.freeze({
  B772: {
    name: 'Boeing 777-200',
    sources: [{ role: 'model', set: '777-VMD/777-200-v2-set.xml', ...FRANCK_777 }],
    ...B777_RECIPE,
    panes: b777Windscreen(0),
    lights: b777Lights([0.01, 6.77, 5.69], 0),
  },
  B77W: {
    name: 'Boeing 777-300ER',
    sources: [{ role: 'model', set: '777-VMD/777-300ER-v2-set.xml', ...FRANCK_777 }],
    ...B777_RECIPE,
    panes: b777Windscreen(5.35),
    lights: b777Lights([0, 6.57, 5.67], 4.95),
    namePlace: { y0M: 4.58, why: 'entre las puertas 2 y 3 en vez de sobre la puerta 3, que cortaba las letras' },
  },
  B788: {
    name: 'Boeing 787-8',
    sources: [{ role: 'model', set: '787-8-GEnx-set.xml', ...ISKENDERWANG_787 }],
    ...B787_RECIPE,
    lights: b787Lights(-26.53),
  },
  B789: {
    name: 'Boeing 787-9',
    sources: [{ role: 'model', set: '787-9-GEnx-set.xml', ...ISKENDERWANG_787 }],
    ...B787_RECIPE,
    lights: b787Lights(-29.06),
  },
  B744: {
    name: 'Boeing 747-400',
    sources: [{ role: 'model', set: '747-400-set.xml', ...GIJSROOY_747 }],
    // The material of the body and wing gear reads as paint (red wheels in a red livery): the wheels are tyres, the
    // legs, struts and braces gear metal; their doors stay paint.
    overrides: [
      { match: /^[bw]lg\.[lr][fr]$/, surface: 'tyre', zone: 'belly' },
      { match: /^([bw]lg_(left|right)_(main|poly\d|strut\d|lower|upper|support)(_\d)?|Mesh(6|8|20|22|25))$/, surface: 'gear',
        zone: 'belly' },
      // Their name («inner») reads as the inside of something: black flaps on a grey wing.
      // The inner ailerons and the wing gear's inner doors, too.
      { match: /^flap_(left|right)_inner\./, surface: 'paint' },
      { match: /^aileron_(left|right)_inner/, surface: 'paint' },
      { match: /^wlg_inner_door\.(left|right)$/, surface: 'paint', zone: 'belly' },
      ...BOEING_TAIL_OVERRIDES,
    ],
    // The six cockpit windows are holes of the skin with no glass: the inside of its far side showed through, white.
    panes: [{
      object: 'fuselage', material: 'DefaultWhite.014', count: 6, name: 'cockpit.windshield',
      box: { min: [-1.7, 23, 3.3], max: [1.7, 25.5, 4.1] },
      note: 'Cerradas con vidrio las seis ventanas de la cabina de mando, que en la fuente son agujeros de la piel',
    }],
    tessellate: true,
    // Parked: the nose strut compressed 0.47 m, so the sixteen main wheels stand on the ground with the nose's.
    bake: { 'gear/gear[0]/compression-ft': 1.567 },
    notes: ['La pose de reposo es la del avión estacionado: el amortiguador de morro comprimido 0,47 m, con todas las '
      + 'ruedas en el suelo.'],
    // The fin and the rudder have 67 triangles, their feet inside the fuselage: the occlusion baked there blackened
    // them halfway up.
    openAo: ['vstab', 'rudder'],
    driverMap: {
      // The twelve spoiler panels in degrees (the JSBSim FCS is not pinned): 45° fully deployed, as estimated.
      'fdm/jsbsim/fcs/spoiler/pos-deg': { driver: 'spoiler', input: [0, 45] },
      'fdm/jsbsim/fcs/spoiler[*]/pos-deg': { driver: 'spoiler', input: [0, 45] },
    },
    poses: {
      // The body and wing gear bays are holes in the belly wider than the default 2 m the check closes.
      fillM: 2.6,
      // A low-detail model: folded, the wing gear's side braces and the body gear's top reach 26 cm through the skin of
      // the wing root and the belly (0.11 m past the default margin).
      envelopeMarginM: 0.27,
      // Triple-slotted Fowler flaps: they run aft along their tracks, up to 1.8 m, before they turn.
      flapHingeM: 1.9,
    },
    // The source measures 0.4 % longer and 1.5 % wider than types.js: scaled to its length.
    fit: 'length',
    lights: {
      // Every light XML of the source (Lights/*.xml) carries a copy of one Rembrandt light, LightNavStbd: on the strobes
      // and the beacons it reads as a navigation light. And the logo XML is one, unturned, for both sides of the
      // stabiliser: on the left it shines outboard, away from the fin.
      remove: [
        ...[[32.07, -12.88, 6.48], [-32.07, -12.88, 6.48], [0, -32.85, 7.67], [0, 11.23, 1.95], [0, 21.34, 10.26]]
          .map(nearM => ({ kinds: ['nav-left', 'nav-right'], nearM,
            note: 'Quitada la copia de la luz de navegación LightNavStbd que la fuente pone en cada estroboscópica y '
              + 'cada baliza (Lights/strobe.xml y Lights/beacon.xml)' })),
      ],
      shift: [
        { kinds: ['beacon-top'], nearM: [0, 21.34, 10.26], byM: [0, 0, -0.3],
          note: 'La baliza superior, que 747-400.xml deja 0,3 m sobre la piel, se lleva a ella' },
        { kinds: ['beacon-bottom'], nearM: [0, 11.23, 1.95], byM: [0, 0, 0.42],
          note: 'La baliza inferior, que 747-400.xml deja 0,5 m bajo la piel, se lleva a ella' },
      ],
      // The XML's left logo light (re-added below, towards the fin).
      drop: ['logo-left'],
      // The light-cone.xml sub-models (landing, taxi and turn-off lights) give no light the pipeline reads: placed at
      // their <offsets> in 747-400.xml.
      add: [
        { kind: 'logo-left', pos: [-8.72, -36.94, 3.61],
          why: 'luz izquierda del logotipo en su sitio de 747-400.xml, hacia la deriva: Lights/light-logo.xml, '
            + 'el mismo a los dos lados sin girar, la apuntaba hacia fuera' },
        ...[['Outbd', 6, 6.5], ['Inbd', 4.9, 7.5]].flatMap(([where, x, y]) => [-1, 1].map(side => ({
          kind: side < 0 ? 'landing-left' : 'landing-right', pos: [side * x, y, -1],
          why: `luz de aterrizaje LandingLight.${where}.${side < 0 ? 'Left' : 'Right'} de 747-400.xml (Lights/light-cone.xml)`,
        }))),
        { kind: 'taxi', pos: [0, 21.995, -2.65],
          why: 'las dos luces de rodaje LandingLight.Taxi de 747-400.xml, a 0,22 m del eje, como una' },
        ...[-1, 1].map(side => ({
          kind: side < 0 ? 'turnoff-left' : 'turnoff-right', pos: [side * 0.19, 22.349, -3.221],
          why: `luz de viraje LandingLight.Turnoff.${side < 0 ? 'Left' : 'Right'} de 747-400.xml`,
        })),
      ],
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  EC35: {
    name: 'Airbus Helicopters H135 (EC135)',
    sources: [{ role: 'model', set: 'ec135p2-set.xml', ...FGMEMBERS_EC135 }],
    // The default configuration of ec135p2-set.xml (lines 115 to 166): one of each set of variants the .ac holds.
    fixed: Object.fromEntries(Object.entries({
      BigRadom: false, nose: false, smallradom: false, nosefl: true, searchlight_front: false,
      searchlight_left: false, FLIR: false, windscreen_tri: true, windscreen: false, mirror: false,
      wirecutter_up: false, wirecutter_down: false, sandfilter: false, IBF: true, nonIBF: false, winch: false,
      SLLightR: false, SLLightL: true, loudspeaker: false, hellas: false, lowskid: 1, snowboard_lowskid: false,
      wirecutter_skid: false, longskid_floats: 0, emergfloats: 0, midskid: 0, snowboard_midskid: false,
      wirecutter_midskid: false, highskid: 0, snowboard_highskid: false, wirecutter_highskid: false,
      standardstep: true, multifunctioncarrier: false, roundstep: false, DoubleCargoHook: false, buckle: true,
      reardoor_winR: false, reardoor_winL: false, reardoorL: true, reardoorR: true,
    }).map(([name, value]) => [`/sim/model/ec135/${name}`, value])),
    // The rotors turn by their blade's position (rotoranimation.xml and ec135.xml), not by an rpm spin.
    driverMap: { 'rotors/main/blade/position-deg': 'spin', 'rotors/tail/blade/position-deg': 'spin' },
    // The main rotor (its hub's first object, Cylinder.001) with its cap, and the fenestron's ten blades.
    kinds: { 'Cylinder.001': 'rotor', rotorcap: 'rotor', Tblade: 'tail-rotor' },
    blades: { 'Cylinder.001': 4, rotorcap: 4, Tblade: 10 },
    // The Rembrandt light planes (strobes, beacon).
    exclude: [/^Plane\.00\dX\d?$/],
    overrides: [{ match: 'lowskid', surface: 'gear', zone: 'belly' }],
    // Fixed skids: no gear-up pose.
    poses: { fixedGear: true },
    // From the tail to the forward tip of the rotor's disc the source measures 11.88 m, 2.3 % less than the H135, while
    // its rotor is within 1 % and it stands 13 % tall at the fin: a uniform fit would make it taller still.
    stretch: {
      factor: 1.043,
      why: 'de la cola a la punta delantera del rotor la fuente mide 11,88 m, un 2,3 % menos que el H135, con el rotor '
        + 'a menos del 1 % y un 13 % más de alto en la deriva: escalarlo entero lo haría más alto todavía',
    },
    // RembrandtLights.xml puts the navigation lights 0.6 m under the tailplane's end plates that carry them
    // (navlight_left, navlight_right): there instead.
    // Its landing light's Rembrandt cone is 170° (cutoff 85), a floodlight round the nose: the landing beam's 40°.
    lights: { drop: ['nav-left', 'nav-right'], objects: { navlight_left: 'nav-left', navlight_right: 'nav-right' },
      cone: { 'landing-nose': 40 } },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  AS50: {
    name: 'Airbus Helicopters H125 (AS350)',
    sources: [{ role: 'model', set: 'AS350-set.xml', ...FGMEMBERS_AS350 }],
    // The skids and their cross tubes are islands of the fuselage objects: split off as the model's own gear.
    splits: [{
      match: /^fuselage(-main|-mid|_\d+)$/, as: 'Skids', box: { min: [-1.3, -1.3, -1.2], max: [1.3, 2.35, -0.1] },
      why: 'los patines y sus travesaños, que van a la pieza del tren',
    }, {
      // The cabin (seats, panel, consoles, floor and trim) is mixed into these objects with bits of the skin: the
      // islands within the cabin, inside the skin (|x| 0.93 m), go.
      match: /^fuselage_([1-5]|8|9|1[015])$/, as: 'Interior', box: { min: [-0.9, 0.3, -0.3], max: [0.9, 3.45, 1.3] },
      why: 'la cabina (asientos, panel, consolas, piso y tapizado), mezclada con trozos del forro en esos objetos, que se quita como interior',
    }, {
      // The tail boom, its fins and its tailplane are one object: by height the livery's stripe ran over the tailplane
      // and the fin stayed in the fuselage's colour.
      match: 'fuselage_tail', as: 'Tailplane', box: { min: [-1.3, -5.1, 0.35], max: [1.3, -4.5, 0.5] },
      why: 'el estabilizador, que la librea pinta como tal y no como fuselaje',
    }, {
      match: 'fuselage_tail', as: 'TailFin', box: { min: [-0.1, -7.5, 0.55], max: [0.1, -6.1, 2.05] },
      why: 'la deriva superior, que la librea pinta como tal y no como fuselaje',
    }],
    overrides: [
      { match: 'Skids', surface: 'gear', zone: 'belly' },
      { match: 'Tailplane', surface: 'paint', zone: 'stabiliser' },
      { match: 'TailFin', surface: 'paint', zone: 'fin' },
    ],
    // The tail rotor at the 0.76 of the <overlay> that includes it (AS350-Squirrel.xml:598-606), about its hub.
    rescale: [{
      file: /^Models\/TailRotor\//, label: 'Models/TailRotor/', factor: 0.76, center: [0.373, -6.1, 0.7],
      why: 'el rotor de cola, a la escala 0,76 del `<overlay>` que lo incluye (AS350-Squirrel.xml, líneas 598 a 606), '
        + 'que FlightGear aplica con una animación de escala que las partes no admiten',
    }],
    // Fixed skids: no gear-up pose.
    poses: { fixedGear: true },
    // From the tail to the forward tip of the rotor's disc the source measures 12.83 m, 0.9 % short of the H125.
    fit: 'length',
    lights: { families: { GreenLightFlare: 'nav', GreenLightRemb: 'nav', RedLightFlare: 'nav', RedLightRemb: 'nav' } },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  GLF5: {
    name: 'Gulfstream V',
    proxy: true,
    proxyNote: 'el G550 de FlightGear dibuja el Gulfstream V, de la misma célula: el ala del G550, más larga, se lleva a '
      + 'la envergadura del GV (28,50 m) y el fuselaje queda como el de la fuente, de pocos polígonos; las ventanillas '
      + 'las pinta la app (decisión del dueño del 16 de diciembre de 2026; models-src/v2/EVALUACION-v2.md, GLF5).',
    sources: [{ role: 'model', set: 'GulfstreamG550-set.xml', ...FGMEMBERS_G550 }],
    exclude: [
      // The landing lights' cones (up to 73 m ahead), the billboards of the lights (Beacon1, Strobe1, LndLight, Recog,
      // noselight) and the cabin's night panels (windowlights: the app paints the windows).
      /^landing_cone_[lr]$/, 'Beacon1', 'Strobe1', /^LndLight/, /^Recog/, /^noselight[12]$/, 'windowlights',
      // The cabin and flight deck shells inside the fuselage, and the engines' blurred fan discs.
      'Cabin', 'Fdeck', /^disk2?$/,
    ],
    overrides: [
      // The fin's skin hangs from the tailplane's groups (HStab/LHStab, HStab/RHStab): fin, not wing grey. The elevators
      // meet over it: tailplane, or the fin's paint would take their roots.
      { match: /^(LHStab|RHStab)$/, zone: 'fin' },
      { match: /^([LR]Elebase|[LR]Helevator)$/, zone: 'stabiliser' },
      // The legs' struts, dampers and arms are named for no gear, so they took the fuselage's paint.
      { match: /^(F[LU]damper|frtshock|[LR]Hshock(\.001)?|[LR]HTarm[LU])$/, surface: 'gear', zone: 'belly' },
      // The engines' intake lips, one named fuselage and the other wings; the right winglet's root (RF) is wing.
      { match: /^(fuselage|wings)$/, surface: 'metal', zone: 'engine' },
      { match: 'RF', surface: 'paint', zone: 'wing' },
      { match: /^[LR]HFlap[01]$/, zone: 'wing' },
    ],
    // The nose wheel stands 0.44 m above the ground with the main wheels on it (12.5 m behind): the model is pitched
    // nose down, as the evaluation measured.
    pitchDeg: -1.98,
    pitchWhy: 'con las ruedas principales en el suelo, la de morro de la fuente queda 0,44 m en el aire',
    // The XML turns the flaps 3 to 6° about hinges 5 m ahead of them (the source's older coordinates): they sank whole up
    // to 0.55 m under the wing. Their right inner flap is named LHFlap0 too, so it is split off by its side; each one turns
    // 35° (the last <flaps> setting of the -set.xml) about the upper edge of its own nose.
    splits: [
      { match: 'LHFlap0', as: 'RHFlap0', box: { min: [3, -8, -2], max: [6, -5, 0] },
        why: 'el flap interior derecho, que la fuente nombra como el izquierdo (LHFlap0)' },
      { match: 'LHFlap0', as: 'LHFlap0', box: { min: [-6, -8, -2], max: [-3, -5, 0] },
        why: 'el flap interior izquierdo con su canto, que la fuente nombra «object»' },
    ],
    skipAnimations: ['LHFlap0', 'LHFlap1', 'RHFlap1'].map(object => ({
      object, why: 'su XML gira el flap de 3 a 4° sobre una bisagra 5 m por delante de él y lo descolgaba del ala',
    })),
    // Folded 85° inward, the main legs hang up to 8 cm under the source's thin wing root: they fold 5° more, about the
    // same hinge (the right gear door, 4 cm out, 3° more).
    addAnimations: [
      ...[['L', -3.05, 5], ['R', 3.05, -5]].map(([side, x, degrees]) => ({
        objects: [`${side}Hwheel`, `${side}Hshock`, `${side}Hshock.001`, `${side}HTarmU`, `${side}HTarmL`], type: 'rotate',
        property: `gear/gear[${side === 'L' ? 1 : 2}]/position-norm`, table: [[0, degrees], [1, 0]],
        center: [x, -4.42, -1.22], axis: [0, -1, 0],
        why: `la pata principal ${side === 'L' ? 'izquierda' : 'derecha'} se pliega 5° más (90° en lugar de 85°) sobre la `
          + 'misma bisagra: con 85° quedaba hasta 8 cm por debajo de la raíz del ala de la fuente',
      })),
      {
        objects: ['RGeardoor'], type: 'rotate', property: 'gear/gear[2]/position-norm', table: [[0, 3], [1, 0]],
        center: [3.2, -4.4, -1.28], axis: [0, 1, 0],
        why: 'la compuerta del tren principal derecho se cierra 3° más (93° en lugar de 90°) sobre la misma bisagra: con '
          + '90° quedaba 4 cm fuera de la panza',
      },
      ...[
        ['LHFlap0', [-4.2, -6.26, -0.96], [2.2, 0.54, -0.04]], ['RHFlap0', [4.2, -6.26, -0.96], [2.2, -0.54, 0.04]],
        ['LHFlap1', [-6.5, -6.82, -0.9], [2.35, 0.57, -0.07]], ['RHFlap1', [6.5, -6.82, -0.9], [2.35, -0.57, 0.07]],
      ].map(([object, center, axis]) => ({
        objects: [object], type: 'rotate', property: 'surface-positions/flap-pos-norm', table: [[0, 0], [1, 35]],
        center, axis,
        why: `el flap ${object} baja 35° (el último punto de \`<flaps>\` de GulfstreamG550-set.xml) sobre el canto superior de `
          + 'su propio borde de ataque',
      })),
    ],
    // The G550's wing (31.6 m) brought in to the GV's span from beyond the engines (2.9 m from the centre line), from
    // its trailing tip to its root's leading edge.
    fit: 'length',
    span: {
      fromM: 2.9, alongM: [-6.6, 4.0],
      note: 'El ala del G550 es más larga que la del Gulfstream V.',
    },
    lights: {
      // The model's strobes come from its light XMLs; its navigation lights, beacon and landing lights are meshes
      // (rednav, greennav, the beacon on the fin and the landing lights' billboards at the wing roots).
      objects: {
        rednav: 'nav-left', greennav: 'nav-right', beacon: 'beacon-top', noselight1: 'landing-left',
        noselight2: 'landing-right',
      },
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  B350: {
    name: 'Beechcraft King Air 350',
    sources: [{ role: 'model', set: 'KingAir-350-set.xml', ...FGMEMBERS_KINGAIR }],
    // The propellers' blurred discs (fast and slow), FlightGear's stand-ins for the turning blades.
    // The cabin's seats (materials seat and seat.000) are named for nothing: Circle.005, Cube.002.
    exclude: [/^(LH|RH)(Fast|Slow)prop$/, 'Circle.005', 'Cube.002'],
    overrides: [
      // Horstab reads as a fin and the elevators meet over the fin: the T-tail's plane is no fin, whatever its paint.
      { match: /^(Horstab|Elevators(Left|Right))$/, zone: 'stabiliser' },
      // The inner flaps end behind the nacelles, whose paint they would take: wing.
      { match: /^Flap(s|strips)(Left|Right)$/, zone: 'wing' },
      // The propellers' blades and cones lie where the wing does, and the legs' trunnions read as skin.
      { match: /^Prop(Left|Right)$/, surface: 'fan', zone: 'rotor' },
      { match: /^PropCone(Left|Right)$/, surface: 'metal', zone: 'engine' },
      { match: /^Trunnion(Front|Left|Right)$/, surface: 'gear', zone: 'belly' },
      // The rudder's foot, beside the tail cone, took the fuselage's white under the fin's accent.
      { match: /^(Rudder|RudHingPoints)$/, zone: 'fin' },
    ],
    // The rudder and the fin are long low-detail strips, their ends inside the tail cone and the tailplane's fairing: the
    // occlusion baked there blackened them from end to end.
    openAo: ['VertStab', 'Rudder'],
    namePlace: { y0M: -0.34, lengthM: 3.6, z0M: 2.46, heightM: 0.3,
      why: 'sobre las ventanillas, más pequeño, en vez de detrás de ellas' },
    // The four-bladed propellers spin with thruster/rpm, which SPIN_MAP does not read.
    driverMap: { 'engines/engine*/thruster/rpm': 'spin' },
    kinds: { PropLeft: 'propeller', PropRight: 'propeller' },
    blades: { PropLeft: 4, PropRight: 4 },
    // The flaps' trailing strips, static in KingAir.xml, would stay up when the flaps go down: they go with them.
    ride: { FlapstripsLeft: 'FlapsLeft', FlapstripsRight: 'FlapsRight' },
    // KingAir.xml swaps the gear's doors by selects at 10 % of each leg's travel: open ones with the gear down
    // (GearDoor*.Open1/2), closed ones with it up (GearsDoor*.Closed). The parts cannot hide a piece, so each door
    // slides into its nacelle or the nose between 8 and 12 % of the travel: the open ones in with the gear up, the
    // closed ones in with the gear down.
    addAnimations: [['Front', 0, 0.5, 0.35], ['Left', 1, 0.4, 0.3], ['Right', 2, 0.4, 0.3]].flatMap(
      ([side, leg, openM, closedM]) => {
        const where = { Front: 'del tren de morro', Left: 'del tren principal izquierdo',
          Right: 'del tren principal derecho' }[side];
        const bay = side === 'Front' ? 'del morro' : 'de su góndola';
        const closed = `GearsDoor${side}.Closed`;
        const metres = value => String(value).replace('.', ',');
        const property = `gear/gear[${leg}]/position-norm`;
        return [
          { objects: [`GearDoor${side}.Open1`, `GearDoor${side}.Open2`], type: 'translate', property,
            table: [[0.08, openM], [0.12, 0]], center: [0, 0, 0], axis: [0, 0, 1],
            why: `las compuertas abiertas ${where} (GearDoor${side}.Open1 y .Open2) suben ${metres(openM)} m dentro `
              + `${bay} al pasar el tren del 12 al 8 % de su recorrido hacia arriba; la fuente las cambia por las `
              + 'cerradas con un select al 10 %' },
          { objects: [closed], type: 'translate', property,
            table: [[0.08, 0], [0.12, closedM]], center: [0, 0, 0], axis: [0, 0, 1],
            why: `las compuertas cerradas ${where} (${closed}) quedan ${metres(closedM)} m dentro ${bay} con el tren `
              + 'abajo y bajan a su sitio al pasar el tren del 12 al 8 % de su recorrido' },
        ];
      }),
    // The King Air 350 measures 14.11 × 17.98 m against 14.22 × 17.65 m (types.js): scaled to the length, its wing
    // beyond the flaps (3.35 m from the centre line), from its trailing edge to its leading edge, is brought in.
    fit: 'length',
    span: {
      fromM: 3.35, alongM: [0.5, 3.5],
      note: 'El ala del modelo, escalado al largo del tipo, mide más que la envergadura del King Air 350 (17,65 m).',
    },
    lights: {
      // flash.xml, the strobes of the wingtips and the fin, is named for no kind; the tail's white navigation light
      // is the model's TailLight, which no light XML places.
      families: { 'flash.xml': 'strobe' },
      objects: { TailLight: 'nav-tail' },
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  C172: {
    name: 'Cessna 172',
    // Its navigation lights and strobes are light XMLs under Models/Effects/lights (the walker leaves «Effects» out):
    // they place the lights; their procedural_light.ac, a halo, is not pinned and never read.
    sources: [{ role: 'model', set: 'c172p-set.xml', keep: [/^Effects\/lights\/procedural_light_/], ...C172P_TEAM }],
    // Propeller.Fast is FlightGear's blurred disc over the turning blades; PropellerCowlPlugs, the parked propeller with
    // the cowl plugs in (the same blades, shown by a Nasal switch instead of Propeller); BeaconOffX, the beacon's
    // flash billboard (a quad 1.6 m high over the fin), and landinglight and taxilight, the lamps' light cones.
    exclude: ['Propeller.Fast', 'PropellerCowlPlugs', 'BeaconOffX', 'landinglight', 'taxilight'],
    skipAnimations: [{
      object: 'Propeller.Fast',
      why: 'el disco borroso de la hélice (Propeller.Fast), que no se usa, gira el buje (Spinner) una segunda vez con '
        + 'las mismas rpm; el buje gira con las palas (Propeller)',
    }],
    // The main gear's spring steel legs are named for their wheels.
    // The elevators meet at the tail cone, whose paint their roots would take: tailplane.
    overrides: [
      { match: /^(Left|Right)WheelStrut$|^NoseWheelStrut$/, surface: 'gear' },
      { match: /^elevator(left|right|trim)$/, zone: 'stabiliser' },
      // The flaps' roots reach the cabin's sides: wing.
      { match: 'flaps', zone: 'wing' },
      // The main wheels' fairings stand out of the fuselage's section, white beside the nose wheel's: the same paint.
      { match: /^fairing[23]$/, zone: 'fuselage' },
    ],
    namePlace: { y0M: -2.79, lengthM: 2.88, z0M: 1.12, heightM: 0.24,
      why: 'en el cono de cola en vez de en la cabina, donde las ventanillas lo cortaban' },
    // The nose leg's oleo at the static stroke the evaluation measured (0.128 m: compression-norm × 0.30 m); the main
    // legs are spring steel, drawn unloaded.
    bake: { 'gear/gear[0]/compression-norm': 0.427 },
    blades: { Propeller: 2 },
    // The 172P measures 8.17 × 11.32 m against the 172S's 8.28 × 11.00 m (types.js): scaled to the length, its wing
    // (and the struts and main gear under it, 0.48 to 2.15 m ahead of the centre) is brought in to the span from the
    // cabin's side (0.6 m).
    fit: 'length',
    span: {
      fromM: 0.6, alongM: [0.3, 2.3],
      note: 'El ala del 172P, escalado al largo del 172S, mide más que la envergadura de este (11,00 m).',
    },
    // The beacon's light comes from its flash billboard, 1 m behind the lamp on the fin: it is placed on the lamp.
    // The wing's landing and taxi lamps of Effects/lights spread 120° (spot-cutoff 60): their pools would light the
    // apron 20 m round the aircraft by night; they take the cones of their kinds' beams (fglights.mjs: DEFAULT_BEAMS).
    lights: { drop: ['beacon-top'], objects: { Beacon: 'beacon-top' }, cone: { 'landing-left': 40, taxi: 50 } },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  B737: {
    name: 'Boeing 737-700',
    proxy: true,
    proxyNote: 'el 737-800 de YV3399/737-800YV acortado a las medidas del 737-700 (sin un tramo de fuselaje de 3,38 m '
      + 'delante del ala y otro de 2,41 m detrás; sus dos pares de salidas sobre el ala siguen en la piel, porque tapan '
      + 'sus huecos, pero las puertas que dibuja la app son las del 737-700): ninguna fuente real '
      + 'de FlightGear lo da dentro de tolerancia (el 737-700 de omega13a mide un 2,91 % más y deja el estabilizador '
      + '0,27 m fuera de sitio; models-src/v2/EVALUACION-v2.md, B737).',
    sources: [{ role: 'model', set: '737-800YV-set.xml', ...YV3399_737 }],
    ...YV3399_737_RECIPE,
    // The overwing exits (EexitLF…) stay: they fill their holes in the skin. The doors the app draws come from the
    // 737-700's own table (cabinLayouts.js), with one pair.
    // The 737-800's plugs (3,43 m ahead of the wing and 2,44 m behind it on the real aircraft), out between its doors:
    // ahead of the wing, between the forward cargo door and the forward entry doors; behind it, ahead of the aft cargo
    // door, clear of the wing-to-body fairing. 39,42 m − 5,79 m = 33,63 m, the 737-700's length.
    cuts: [{ fromM: 6.16, lengthM: 3.38, wing: 'behind' }, { fromM: 23.65, lengthM: 2.41, wing: 'ahead' }],
  },
  B738: {
    name: 'Boeing 737-800',
    sources: [{ role: 'model', set: '737-800YV-set.xml', ...YV3399_737 }],
    ...YV3399_737_RECIPE,
  },
  B38M: {
    name: 'Boeing 737 MAX 8',
    sources: [{ role: 'model', set: '737-8-set.xml', ...NAVIAT_737_FAMILY }],
    // The placards (62 522 △ of decals), the ground power panel and the cabin and hold, unseen from outside.
    exclude: [/^placards\./, /^gpu\./, /^(cabin|cargo\.bay)$/],
    // The model turns and compresses its nose gear and closes its doors with gear[0], but never retracts the leg: it
    // folds forward into its bay about the trunnion (nlg.strut3 and nlg.strut4, 1.05 m under the axis), as the 737's.
    addAnimations: [{
      objects: B38M_NOSE_GEAR, type: 'rotate', property: 'gear/gear[0]/position-norm', factor: 94, offset: -94,
      center: [0, 15.95, -1.05], axis: [1, 0, 0],
      why: 'el tren de morro (nlg.*) se pliega hacia delante, 94° sobre su muñón (y 15,95 m, z −1,05 m), con '
        + 'gear/gear[0]/position-norm; la fuente lo gira y lo comprime y cierra sus compuertas, pero no lo pliega '
        + 'en su pozo',
    }],
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  B739: {
    name: 'Boeing 737-900',
    sources: [
      { role: 'model', set: '737NG-900-24-set.xml', donors: ['YV3399/737-800YV'], ...OMEGA13A_737NG },
      { role: 'donor', ...YV3399_737 },
    ],
    ...YV3399_737_RECIPE,
    lights: {
      // omega13a's light XMLs, named for their colour or their flash, not their kind.
      families: { Greenlight: 'nav', Redlight: 'nav', flashleft: 'strobe', flashright: 'strobe', flashtail: 'strobe' },
      add: [{
        kind: 'landing-left', pos: [-2.14, 4.83, -0.51],
        why: 'la de aterrizaje izquierda que 737-model-common.xml coloca (LeftWingLandinglight: x −4,83, y −2,14, '
          + 'z −0,51 m), simétrica de la derecha; FlightGear la pierde porque la numeración de SimGear le da el índice '
          + '202 y el Beaconlight.bottom del mismo archivo (n="202") la sobrescribe',
      }],
    },
  },
  B39M: {
    name: 'Boeing 737 MAX 9',
    sources: [{ role: 'model', set: '737-9-set.xml', ...REXO_737_MAX }],
    // Decals over the skin (they z-fight): the door and engine overlays and the fuselage's «Plane».
    exclude: [/^overlay\./, /^Plane$/],
    overrides: [{ match: /^mlg\.(cover[LR]\d|bay)$/, zone: 'belly' }],
    // One sliver of each lower scissor link reaches the other main gear (and flies away with its leg).
    strays: [{ match: /^mlg\.scissorL[LR]$/ }],
    // The nose gear's lower drag brace, static in FlightGear, would hang 4 cm under the closed doors: it folds with
    // the leg.
    ride: { 'nlg.arm': 'nlg.axle' },
    // Its light XMLs put the navigation lights 0.6 m and the strobes 1.1 m off the wingtips (above and ahead of them,
    // where there is no wing; the lab review of 21 December): they go where the 737 MAX 8 of the same 3D has them, on
    // the tip's edge.
    lights: {
      shift: [-1, 1].flatMap(side => [
        { kinds: [side < 0 ? 'nav-left' : 'nav-right'], nearM: [side * 17.18, -2.811, 4.563],
          byM: [side * -0.363, -0.557, -0.329],
          note: `La luz de navegación ${side < 0 ? 'izquierda' : 'derecha'}, que su XML pone 0,6 m fuera de la punta del ala, `
            + 'se lleva a la punta' },
        { kinds: [side < 0 ? 'strobe-left' : 'strobe-right'], nearM: [side * 17.01, -2.201, 4.353],
          byM: [side * 0.175, -1.729, -0.161],
          note: `El estrobo ${side < 0 ? 'izquierdo' : 'derecho'}, que su XML pone 1,1 m fuera de la punta del ala, se lleva `
            + 'a la punta' },
      ]),
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  B752: {
    name: 'Boeing 757-200',
    sources: [{ role: 'model', set: '757-200-RB211-set.xml', ...FGMEMBERS_757 }],
    // The Rolls-Royce RB211 (variant 1 of the set), without the winglets the livery may ask for.
    fixed: { '/sim/model/variant': 1, '/sim/model/livery/winglets': false },
    // 757-200.xml scales the whole model by 1.01936 (a scale animation without objects), which the walker does not read.
    scale: 1.01936,
    // The lights are billboards and ground splashes (the landing lights' spots are quads up to 34 m long): effects, out
    // of the geometry; their objects place the model's lights (lights.objects).
    exclude: [B752_LIGHT_OBJECTS, /^(LH|RH|CTR)LND\.spot$/],
    driverMap: {
      // The speed brakes (left and right, 0–1) and the thrust reversers' translating sleeves (0–1, 0.7 m) through the
      // multiplayer properties 757-main.xml fills.
      'sim/multiplay/generic/float[4]': 'spoiler',
      'sim/multiplay/generic/float[5]': 'spoiler',
      'sim/multiplay/generic/float[6]': 'reverser',
      'sim/multiplay/generic/float[7]': 'reverser',
    },
    overrides: [
      // The gear's doors are skin; its links, arms and the main gear's oleo are gear.
      { match: /Dr\d$/, surface: 'paint', zone: 'belly' },
      { match: /^(compression(_2)?|first\.arm\d|second\.arm\d|Third\.arm\d)$/, surface: 'gear', zone: 'belly' },
      // The RB211's nacelle and its insides (757-200RB211engines.ac), under the wing and named for no zone.
      { match: /^(Cylinder\.0[0-2]\d|Cube\.0(0[236]|1[347]|2[02])|center\.[12])$/, zone: 'engine' },
      { match: /^center\.[12]$/, surface: 'fan' },
    ],
    lights: {
      objects: {
        rednav: 'nav-left', greennav: 'nav-right', light_wing1: 'nav-tail', light_wing2: 'nav-tail',
        strobelight_1: 'strobe-left', strobelight_2: 'strobe-right', beacon_1: 'beacon-top', beacon_2: 'beacon-bottom',
        light_wing4: 'landing-left', light_wing3: 'landing-right', center_light1: 'landing-nose', taxi_light: 'taxi',
        rwy_turnoff1: 'turnoff-left', rwy_turnoff2: 'turnoff-right', winglightL: 'wing-left', winglightR: 'wing-right',
      },
    },
    // The main gear's body doors (MainGearDr2 and MainGearDr3, 1.6 m wide) are the belly's skin with the gear up: the
    // pose check closes the holes they cover (2.5 m, over the 2 m it closes by default).
    poses: { fillM: 1.25 },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  A320: {
    ...A320_FAMILY,
    name: 'Airbus A320',
    sources: [{ role: 'model', set: 'A320-200-CFM-set.xml', ...LEGOBOYVDLP_A320 }],
  },
  // Modelos 3D v2 (PR 5): the A320neo of legoboyvdlp, the A320 airframe with the sharklet and the CFM LEAP-1A
  // (A320-251N, A320neo-CFM-set.xml); the PW1100G is a variant the build does not take.
  A20N: {
    ...A320_FAMILY,
    name: 'Airbus A320neo',
    sources: [{ role: 'model', set: 'A320neo-CFM-set.xml', ...LEGOBOYVDLP_A320 }],
  },
  A319: {
    ...A320_FAMILY,
    name: 'Airbus A319',
    proxy: true,
    proxyNote: `el A320 de legoboyvdlp acortado a las medidas del A319 (${PLUG_NOTE}).`,
    sources: [{ role: 'model', set: 'A320-200-CFM-set.xml', ...LEGOBOYVDLP_A320 }],
    plugs: A319_PLUGS,
  },
  A321: {
    ...A320_FAMILY,
    name: 'Airbus A321',
    proxy: true,
    proxyNote: `el A320 de legoboyvdlp alargado a las medidas del A321 (${PLUG_NOTE}).`,
    sources: [{ role: 'model', set: 'A320-200-CFM-set.xml', ...LEGOBOYVDLP_A320 }],
    plugs: A321_PLUGS,
  },
  // The A321neo: the A321's plugs on the A320neo (CFM LEAP-1A, as the A321-251N). The Airbus Cabin Flex doors vary by
  // fleet; the app paints the classic four pairs.
  A21N: {
    ...A320_FAMILY,
    name: 'Airbus A321neo',
    proxy: true,
    proxyNote: `el A320neo de legoboyvdlp alargado a las medidas del A321neo (${PLUG_NOTE}).`,
    sources: [{ role: 'model', set: 'A320neo-CFM-set.xml', ...LEGOBOYVDLP_A320 }],
    plugs: A321_PLUGS,
  },
  CRJ9: {
    name: 'Bombardier CRJ900',
    sources: [{ role: 'model', set: 'CRJ900-set.xml', ...FGMEMBERS_CRJ }],
    // The ram air turbine, stowed in the nose, and the boarding stairs folded behind the closed doors.
    exclude: [/^RAT/, /^Stair/],
    // The engines' fan (params/n1), not a propeller.
    kinds: { Blades: 'fan' },
    fit: 'length',
    // The CRJ900's wing is longer than the CRJ700's, which the model keeps (23.9 m over the winglets): the wing beyond
    // the nacelles (3.2 m from the centre line), between the nose of its root and the trailing edge of its winglets,
    // is stretched to the 24.85 m of types.js.
    span: {
      fromM: 3.2, alongM: [-10, 3],
      note: 'El ala del modelo es la del CRJ700 (23,9 m de envergadura con los winglets), más corta que la del CRJ900.',
    },
    lights: {
      // CRJ900.xml puts its «inside» landing lights 7.6 m ahead of the wing at 7.2 m from the centre line (x and y
      // swapped against the wing), where there is nothing: they go; the root's landing lights stay.
      remove: [-7.19, 7.19].map(x => ({
        kinds: ['landing-left', 'landing-right'], nearM: [x, 7.55, 1.89],
        note: `Quitada la luz de aterrizaje «inside» del lado ${x < 0 ? 'izquierdo' : 'derecho'}, que CRJ900.xml pone `
          + '7,6 m por delante del ala, donde no hay nada',
      })),
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  AT76: {
    name: 'ATR 72-600',
    proxy: true,
    proxyNote: 'el ATR 72-500 de FlightGear dibuja el ATR 72-600, de las mismas medidas (sin cambios de forma).',
    sources: [{ role: 'model', set: 'ATR72-500-set.xml', ...FGMEMBERS_ATR72 }],
    driverMap: { 'engines/engine*/thruster/prop_rpm': 'spin' },
    // The main gear folds in five steps (ATR72-500.xml: down 0.52 m, swung 80°, aft 0.65 m, down 0.1 m and turned
    // 45°): its two last slides become one, so the chain fits the contract's four.
    mergeSlides: true,
    // The tail stand set under a parked ATR, the navigation lights' meshes and the taxi lamp's (the app draws the
    // lights), as the evaluation says; the propellers' blurred discs go by name.
    exclude: ['tailsupport', 'nav0', 'nav1', 'light.taxi'],
    // The six blades of each propeller spin: the surface of a spinning part.
    overrides: [{ match: /^[lr]prop\d$/, surface: 'fan' }],
    // The nose gear's four doors are boxes (ngeardr.lf, .lr, .rf and .rr).
    kinds: { lprop1: 'propeller', rprop1: 'propeller', box: 'gear-door' },
    blades: { lprop1: 6, rprop1: 6 },
    fit: 'length',
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  DH8D: {
    name: 'De Havilland Canada Dash 8-400',
    sources: [{ role: 'model', set: 'q400-set.xml', ...FGMEMBERS_Q400 }],
    // The airstair and its handrail, folded behind the closed front door.
    exclude: ['stairs', 'stairhandle1'],
    // q400.xml turns the front airstair door 140° out and down at passengerF position 0 and leaves it as the AC3D
    // draws it, shut in the fuselage, at 1: baked shut (at 0 it hung open under the forward cabin).
    bake: { 'sim/model/door-positions/passengerF/position-norm': 1 },
    // Six-bladed propellers (engines/engine[n]/n2 spins them): spinning surfaces, not gear.
    overrides: [{ match: /^prop[LR]$/, surface: 'fan', zone: 'engine' }],
    kinds: { propL: 'propeller', propR: 'propeller' },
    blades: { propL: 6, propR: 6 },
    fit: 'length',
    // q400.xml puts a red beacon and a white strobe at each of its five anti-collision places («we use beacon for red
    // and strobe for white»): the Dash 8-400 flashes white at the wingtips and the tail and red on the fuselage, so
    // the beacons go from the wingtips and the fin and the strobes from the fuselage.
    lights: {
      remove: [
        ...[-14.38, 14.38].map(x => ({
          kinds: ['beacon-top'], nearM: [x, 1.21, 4.26],
          note: `Quitado el beacon rojo de la punta del ala ${x < 0 ? 'izquierda' : 'derecha'}`,
        })),
        { kinds: ['beacon-top'], nearM: [0, -14.37, 8.37], note: 'Quitado el beacon rojo del tope de la deriva' },
        { kinds: ['strobe-tail'], nearM: [0, 2.37, 3.94], note: 'Quitado el estrobo blanco del lomo del fuselaje' },
        { kinds: ['strobe-tail'], nearM: [0, 2.21, 0.89], note: 'Quitado el estrobo blanco de la panza del fuselaje' },
      ],
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  BCS3: {
    name: 'Airbus A220-300',
    sources: [
      { role: 'donor', set: 'CS100-set.xml', objects: CS100_WING, offsetM: [0, 0.05, 0], ...GODBOYBR_CSERIES,
        note: 'Del CS100 (CS100.ac) se toman el ala con sus flaps, carenados, spoilers y alerones, los winglets, el '
          + 'carenado ventral, los motores con sus reversas y el tren principal con sus compuertas, 0,05 m hacia el '
          + 'morro para que su carenado ventral caiga sobre el del CS300.' },
      { role: 'donor', set: 'CS100-set.xml', objects: CS100_TAIL, offsetM: [0, -1.4, 0], ...GODBOYBR_CSERIES,
        note: 'Del CS100 se toman los estabilizadores, el timón y los elevadores, 1,40 m hacia la cola (el tapón trasero '
          + 'del CS300).' },
      { role: 'donor', set: 'CS100-set.xml', objects: CS100_NOSE_GEAR, offsetM: [0, 1.81, 0], ...GODBOYBR_CSERIES,
        note: 'Del CS100 se toman el tren de morro y sus compuertas, 1,81 m hacia el morro, donde está el del CS300.' },
      { role: 'model', set: 'CS300-set.xml', objects: CS300_FUSELAGE, ...GODBOYBR_CSERIES,
        note: 'Del CS300 (CS300.ac) se toman el fuselaje, las cuatro puertas, el parabrisas y la APU (sus ventanillas de '
          + 'cabina no: las pinta la app); su ala, sus motores, su cola y su tren, de otro diseño y sin partes móviles '
          + 'separadas, no se usan.' },
    ],
    lights: {
      // CS100.xml places the nose gear's landing light on the CS100's nose gear: it goes with the gear.
      shift: [{
        kinds: ['landing-nose'], nearM: [0, 14.49, 1.36], byM: [0, 1.785, 0],
        note: 'La luz de aterrizaje del tren de morro, que CS100.xml pone en el tren del CS100, se lleva con él',
      }],
    },
    // The CS300's cabin windows are body.002 (80 islands), its cockpit windows «windows». Drawn as glass, each window
    // flickered speckled through the paint (lab contact sheet, 2026-12-20); left out, the holes they fill in the skin
    // (every window, both sides) showed the far side through (the lab's low view, 21 December). Painted, as the
    // E-jets' windows, they close the holes and the app paints the cabin's windows from its table (cabinLayouts.js).
    // The CS100's winglets are painted (their material reads as glass).
    overrides: [{ match: 'winglts', surface: 'paint' }, { match: 'body.002', surface: 'paint', zone: 'fuselage' }],
    fit: 'length',
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  A332: {
    ...A330_RECIPE,
    name: 'Airbus A330-200',
    sources: [{ role: 'model', set: 'A330-200-RR-set.xml', ...JMAVERICK_A330 }, A330_PROVENANCE.A332],
  },
  A333: {
    ...A330_RECIPE,
    name: 'Airbus A330-300',
    sources: [{ role: 'model', set: 'A330-300-RR-set.xml', ...JMAVERICK_A330 }, A330_PROVENANCE.A333],
  },
  A339: {
    ...A330_RECIPE,
    name: 'Airbus A330-900',
    proxy: true,
    proxyNote: 'el A330-300 de JMaverick16/Airbus_A330 con dos cambios estimados: el Trent 772B escalado × 1,21 alrededor '
      + 'del centro de su fan como Trent 7000 (góndola de unos 3,4 m; sin pilones nuevos ni el motor recolocado) y, en '
      + 'lugar de sus winglets, los del A350-900 de FGMEMBERS/A350XWB ajustados a la punta del ala del A330 como '
      + 'sharklets hasta los 64 m de envergadura; el winglet donado hereda la procedencia débil del A350, aceptada por '
      + 'el dueño el 19 de diciembre de 2026 con esta nota (models-src/v2/EVALUACION-v2.md, A339 y §6.1 y §6.8).',
    sources: [
      { role: 'model', set: 'A330-300-RR-set.xml', ...JMAVERICK_A330 },
      A330_PROVENANCE.A333,
      ...A339_SHARKLETS,
    ],
    exclude: [...A330_RECIPE.exclude, /^winglet[01]$/],
    // The wingtips' navigation lights and strobes go where the A350 has them on its winglet (left.wing.lamp and
    // right.wing.lamp, at x ±30.71 m), carried by the fitted sharklet (models-src/v2/EVALUACION-v2.md, A339).
    lights: {
      ...A330_RECIPE.lights,
      shift: [-1, 1].map(side => ({
        kinds: side < 0 ? ['nav-left', 'strobe-left'] : ['nav-right', 'strobe-right'], nearM: [side * 29.12, -6.83, 6.01],
        byM: [side * 1.045, -0.997, 0.348],
        note: `La luz de navegación y el estrobo de la punta del ala ${side < 0 ? 'izquierda' : 'derecha'} se llevan al `
          + 'borde de ataque del sharklet, donde el A350 tiene los suyos',
      })),
    },
    resize: [0, 1].map(side => ({
      objects: [`engine${side}`], except: [/pylon/], scale: 1.21, aboutM: [side ? 9.3101 : -9.3101, 1.9984, -2.4685],
      note: `El motor ${side ? 'derecho' : 'izquierdo'} (Trent 772B) pasa a Trent 7000: su góndola, toma, fan, cono, `
        + 'reversas y tobera, sin el pilón, se agrandan alrededor del centro del fan (estimado; sin pilones nuevos).',
    })),
  },
  A359: {
    name: 'Airbus A350-900',
    sources: [{ role: 'model', set: 'A350XWB-900-set.xml', ...FGMEMBERS_A350 }],
    // Cube.007, a long thin box inside the cabin (y −20 to +26 m), unseen from outside (models-src/v2/EVALUACION-v2.md).
    exclude: ['Cube.007'],
    // The speed brakes (float[3], speedbrake-pos-norm, 0–1 to 59°) through the multiplayer property A350XWB-common.xml
    // fills.
    driverMap: { 'sim/multiplay/generic/float[3]': 'spoiler' },
    // The speed brakes are named sb1 … sb14, which says nothing of their kind.
    kinds: Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`sb${i + 1}`, 'spoiler'])),
    // The gear as it stands on the ground (A350XWB-common.xml: float[1] and [2] the main gear's compression in feet,
    // [9] and [10] in 0–1): at 0, as modelled, the bogies hang tilted 15° as in flight and the struts at full stroke,
    // which leaves the nose wheel 0.46 m off the ground and the aircraft 6 % too tall; compressed (0.35 m, 1.15 ft),
    // the bogies lie flat and the nose wheel is 0.11 m up.
    bake: {
      'sim/multiplay/generic/float[1]': 1.15, 'sim/multiplay/generic/float[2]': 1.15,
      'sim/multiplay/generic/float[9]': 1, 'sim/multiplay/generic/float[10]': 1,
    },
    lights: {
      // The landing lights of the nose gear and the wing roots (A350-lighting.xml) are an unnamed whitelight.xml beside
      // each light-cone.xml, which the walker does not read as a light.
      families: { 'whitelight.xml': 'landing' },
      // The Rembrandt light sources of A350-lighting.xml all keep the name LightNavStbd or LightSrcLeft, whatever they
      // light, and several stand 10 m off their lamp (light-red.xml and light-green.xml at z +10, beacon_light.xml turned
      // over): read as navigation lights, they go; the lamps themselves (rednav, greennav, the beacons, the logo and wing
      // lights) stay.
      remove: [
        ...[-1, 1].map(side => ({ kinds: [side < 0 ? 'nav-left' : 'nav-right'], nearM: [side * 30.71, -9.14, 17.85],
          note: `Quitada la luz de navegación ${side < 0 ? 'izquierda' : 'derecha'} repetida 10 m por encima de la punta `
            + 'del ala (la fuente Rembrandt de light-' + (side < 0 ? 'red' : 'green') + '.xml)' })),
        { kinds: ['nav-right'], nearM: [0, -0.76, -2.65],
          note: 'Quitada una luz de navegación bajo el suelo (la fuente Rembrandt del beacon inferior, volteado)' },
        { kinds: ['nav-right'], nearM: [0, 8.1, 4.13],
          note: 'Quitada una luz de navegación dentro del fuselaje (la fuente Rembrandt del beacon superior, volteado)' },
        ...[-1, 1].map(side => ({ kinds: [side < 0 ? 'nav-left' : 'nav-right'], nearM: [side * 5.49, -28.84, 7.9],
          note: `Quitada la luz de navegación repetida sobre la luz del logotipo ${side < 0 ? 'izquierda' : 'derecha'}` })),
        ...[-1, 1].map(side => ({ kinds: [side < 0 ? 'nav-left' : 'nav-right'], nearM: [side * 3.04, 19.61, 5.97],
          note: `Quitada la luz de navegación repetida sobre la luz de ala ${side < 0 ? 'izquierda' : 'derecha'}` })),
      ],
    },
    // The main gear's belly doors close a bay 4.3 m wide (holes up to 4.4 m closed over). The nose gear's two doors
    // (lgdoor.*.front), shut, are the belly's skin at its lowest, 0.29 m under the rim of their 2 m bay, whose round
    // sides the closed-over hole takes its height from: the margin is 0.3 m (0.15 m by default); with it, as at 0.15 m,
    // nothing else of the gear stands out.
    poses: { fillM: 2.2, envelopeMarginM: 0.3 },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  A388: {
    name: 'Airbus A380-800',
    sources: [{ role: 'model', set: 'A380-set.xml', ...FGMEMBERS_A380 }],
    // Its curated source has 20 127 triangles, 127 over L1's budget: an l2 would show nothing L1 does not (the plan's
    // decision: no hero for the A380).
    hero: false,
    // The Rembrandt light volumes (the logo light's cone, 15 m over the fin, and the wing lights' 19 m ones: the lights
    // stay, read from their animations) and the leftovers of the cockpit (its overhead panel).
    exclude: ['logo-light-left', 'wing-light-left', 'wing-light-right', 'ohpanel', 'ohpanel.001'],
    // The cockpit's six windows are holes in the nose's frame (ac3dmat1.001): A380.xml has their glass commented out
    // («Temorary hack»), and windshield.3ds has four of the six, a little small. Through them the livery showed on the
    // inside of the skin (the lab review of 22 December).
    panes: [{
      object: 'Fuselage', material: 'ac3dmat1.001', count: 6, name: 'cockpit.windshield',
      note: 'Cerradas con vidrio las seis ventanas de la cabina de mando, que en la fuente son agujeros de la piel '
        + '(A380.xml tiene su cristal, windshield.3ds, comentado, y solo trae cuatro de los seis)',
    }],
    overrides: [
      // The horizontal tail (htp.3ds), named elev1–4, leading and tips: by their place, parts of it read as fuselage.
      { match: /^(elev[1-4]|leading|tips)$/, zone: 'stabiliser' },
      { match: /^(lower|upper)rudder$/, zone: 'fin' },
      // The intake's lip: read as the wing's grey, its edge against the cowl was a sawtooth of facets.
      { match: 'rim', zone: 'engine' },
      // «inner» reads as an inside (dark): the body gear's inner doors, open with the gear down, were two black slabs.
      { match: /^(rh)?innerbgdoor$/, surface: 'paint', zone: 'belly' },
      // The nose leg's collar, links and steering cylinders are its metal, not painted skin.
      { match: /^(collar|link(upper|lower)|[lr]hsteercyl)$/, surface: 'gear', zone: 'belly' },
    ],
    namePlace: { z0M: 6.98, why: 'entre las ventanillas de los dos pisos en vez de sobre las del superior' },
    fit: 'length',
    // The body gear's bay is 5.5 m across under a belly fairing with no floor: its closed-over holes reach 3 m.
    poses: { fillM: 3 },
    lights: {
      // A380.xml names the upper beacon (beacon.xml, red, on the crown) «StrobeLight.L».
      families: { 'StrobeLight.L': 'beacon' },
      // RedLight.xml and GreenLight.xml stand 0.38 m ahead of the low wingtip (its fence's leading edge is 8 triangles):
      // they go onto it, beside the strobes.
      shift: [-1, 1].map(side => ({ kinds: [side < 0 ? 'nav-left' : 'nav-right'], nearM: [side * 39.02, -11.035, 7.356],
        byM: [side * 0.13, -0.3, 0],
        note: `La luz de navegación ${side < 0 ? 'izquierda' : 'derecha'}, 0,38 m por delante de la punta del ala, se `
          + 'lleva a la punta' })),
      // position.xml (white, flash.ac) at the trailing edge of each wingtip is the A380's rear position light, read
      // by its side as red and green: it is taken as the white one.
      remove: [-1, 1].map(side => ({ kinds: [side < 0 ? 'nav-left' : 'nav-right'], nearM: [side * 39.645, -14.04, 7.47],
        note: `Quitada la luz de navegación ${side < 0 ? 'izquierda' : 'derecha'} leída en position.xml (blanca), que `
          + 'vuelve como la luz de posición trasera de esa punta' })),
      add: [
        ...[-1, 1].map(side => ({ kind: 'nav-tail', pos: [side * 39.81, -27.86, -1.22],
          why: `la luz de posición trasera (blanca) de la punta del ala ${side < 0 ? 'izquierda' : 'derecha'}: `
            + `NavLight1.${side < 0 ? 'L' : 'R'} de wings.xml (position.xml, x 26,368, y ${side < 0 ? '−' : ''}39,810, `
            + 'z 2,819 m)' })),
        ...[-1, 1].map(side => ({ kind: side < 0 ? 'landing-left' : 'landing-right', pos: [side * 7, 0.86, -4.47],
          why: `la luz ${side < 0 ? 'izquierda' : 'derecha'} de aterrizaje en el borde de ataque de la raíz del ala `
            + '(sitio estimado): la fuente no trae ninguna' })),
        { kind: 'taxi', pos: [0, 18.09, -6.84],
          why: 'la de rodaje de la pata de morro: Nose.Light de A380.xml (light-cone-rembrandt.xml, x 11,903, y 0,003, '
            + 'z 1,862 m, con el interruptor de taxi-lights), que solo existe con Rembrandt y el recorrido no lee' },
      ],
    },
    // The flaps turn and slide with the JSBSim flap angle (0–30°, A380.xml «Flap Position Normalizer»), the slats with
    // the leading-edge angles (0–20° outboard, 0–30° inboard; A380.xml fcs/leading-edge-*-cmd-norm).
    driverMap: {
      'fdm/jsbsim/fcs/flap-pos-deg': { driver: 'flap', input: [0, 30] },
      'fdm/jsbsim/fcs/leading-edge-slat-pos-deg': { driver: 'flap', input: [0, 20] },
      'fdm/jsbsim/fcs/leading-edge-flap-pos-deg': { driver: 'flap', input: [0, 30] },
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  E190: {
    name: 'Embraer E190',
    sources: [{ role: 'model', set: 'Embraer190-set.xml', ...YV3399_EJET }],
    // Its passenger windows (PassengerWindow*) sit up to 10 cm inside the fuselage skin, which has openings for only
    // some of them (aft of the wing and a few ahead): drawn as glass, only scraps showed through, uneven and missing
    // along the cabin; left out, the livery's colour beyond showed through those openings (lab contact sheet,
    // 2026-12-20). Painted, they close the openings and the app paints every cabin window from its table (on the skin
    // and, through an opening, on them), as on the A320.
    overrides: [{ match: /^PassengerWindow/, surface: 'paint', zone: 'fuselage' }],
    driverMap: { 'surface-positions/mfs*-pos-norm': 'spoiler' },
    fit: 'length',
    gear: 'model',
    cabin: { source: 'tabla' },
  },
  E195: {
    name: 'Embraer E195',
    sources: [{ role: 'model', set: 'Embraer195-set.xml', ...YV3399_EJET }],
    // Its passenger windows, as the E190's but named cylinder.003 and .004 (and .005 in its plugs), are painted too.
    overrides: [{ match: /^cylinder\.00[3-5]$/, surface: 'paint', zone: 'fuselage' }],
    driverMap: { 'surface-positions/mfs*-pos-norm': 'spoiler' },
    fit: 'length',
    // E195.xml places the nose gear's landing and taxi lights where the E190's nose gear is (x −12.93 m): they go to
    // the E195's nose gear, 0.87 m forward (its leg 15.22 m ahead of the centre, as the E190's light trails its own).
    lights: {
      shift: [{
        kinds: ['landing-nose', 'taxi'], nearM: [0, 14.3, 1.05], byM: [0, 0.87, 0],
        note: 'Las luces de aterrizaje y de rodaje del tren de morro, que E195.xml deja donde está el tren de morro '
          + 'del E190, se llevan al del E195',
      }],
    },
    gear: 'model',
    cabin: { source: 'tabla' },
  },
});

/** The types the build makes, in the contract's order. */
export const RECIPE_TYPES = Object.freeze([...new Set([...Object.keys(RECIPES), ...Object.keys(FG_RECIPES)])]);

/** The v2 recipe of a v1 type: its base model, licence files and readme as one source, and the v1 steps. */
export function legacyRecipe(icao) {
  const recipe = RECIPES[icao];
  if (!recipe) throw new Error(`recipes: ${icao} has no v1 recipe`);
  const base = BASES[recipe.base];
  const model = legacyFile(base.source);
  const files = [base.source, ...base.licenceFiles, ...(base.readme ? [base.readme] : [])].map(legacyFile);
  if (files.some(file => file.repo !== model.repo)) throw new Error(`recipes: ${icao} reads from two repositories`);
  return {
    kind: 'legacy',
    icao,
    name: recipe.name ?? base.describe,
    proxy: recipe.base !== icao,
    proxyNote: recipe.base !== icao
      ? `el modelo del ${base.describe} adaptado a las medidas del ${recipe.name ?? icao} (tramos de fuselaje, `
        + 'envergadura, góndolas o puntas de ala estimados; véanse los cambios).'
      : undefined,
    sources: [{
      role: 'model',
      repo: model.repo,
      model: model.path,
      frame: base.frame,
      files: [...new Set(files.map(file => file.path))],
      licence: base.licence,
      licenceNote: base.upstreamNote ? `según su origen: ${base.upstreamNote}` : undefined,
      authors: [base.credit],
      upstream: base.upstream ?? null,
    }],
    base: recipe.base,
    legacy: { ...recipe, drop: base.drop ?? [] },
    gear: 'app',
    cabin: { source: 'tabla' },
  };
}

/** The v2 recipe of a type (FG_RECIPES first, else its v1 recipe). Throws for a type without one. */
export function recipeFor(icao) {
  if (FG_RECIPES[icao]) return { kind: 'fg', icao, gear: 'model', cabin: { source: 'tabla' }, ...FG_RECIPES[icao] };
  return legacyRecipe(icao);
}
