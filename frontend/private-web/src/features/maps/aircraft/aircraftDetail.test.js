import { Box3, Raycaster, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { THREE_PARTS } from './aircraft3dChunk';
import {
  BLINK, FUSELAGE_TEXTURE, LIGHT_LOOK, PROPELLER_BLADES, SECTION_TALL, TAIL_TEXTURE, WINGTIPS, beaconOn, buildDetailedAircraft,
  lightScales, mainWheelsOf, nextBlinkInMs, paintFuselage, paintTail, strobeOn,
} from './aircraftDetail';
import { cabinLayoutFor, doorsOnSide, windowRuns } from './cabinLayouts';
import { CABIN_LOOK } from './cabinPaint';
import { REGISTRATION_FONT } from './registrationAtlas';
import { DEFAULT_LIVERY, LIVERIES } from './liveries';
import { AIRCRAFT_TYPES } from './types';

// The detailed 3D aircraft (CN-30) with the real three in Node: no canvas here, so the models wear their livery's plain
// colours; the painting is checked on a recording 2D context.
const AIRLINERS = Object.entries(AIRCRAFT_TYPES).filter(([, spec]) => !['helicopter', 'pistonSingle'].includes(spec.family));
// Each type's model is built once for the checks that only read it.
const built = new Map();
const build = (code, options = null) => {
  const make = () => buildDetailedAircraft(THREE_PARTS, AIRCRAFT_TYPES[code], { code, livery: LIVERIES.CMP, ...options });
  if (options !== null) return make();
  if (!built.has(code)) built.set(code, make());
  return built.get(code);
};

// The box of a model without its lights and their halos.
function airframeBox(model) {
  model.object.updateMatrixWorld(true);
  const box = new Box3();
  model.object.traverse(node => {
    if (node.isMesh && node.name !== 'light' && node.name !== 'halo') box.expandByObject(node);
  });
  return box;
}

const meshNamed = (model, name) => {
  let found = null;
  model.object.traverse(node => {
    if (node.isMesh && node.name === name) found = node;
  });
  return found;
};

describe('the detailed 3D aircraft (CN-30)', () => {
  it.each(AIRLINERS)('%s stands on its wheels at its length, span and height', code => {
    const spec = AIRCRAFT_TYPES[code];
    const model = build(code);
    const size = airframeBox(model).getSize(new Vector3());
    const box = airframeBox(model);
    // Within 3 % of the length and span, 2 % of the height; the wheels on the ground.
    expect(size.y / spec.lengthM, 'length').toBeGreaterThan(0.97);
    expect(size.y / spec.lengthM, 'length').toBeLessThan(1.03);
    expect(size.x / spec.spanM, 'span').toBeGreaterThan(0.97);
    expect(size.x / spec.spanM, 'span').toBeLessThan(1.03);
    expect(box.max.z / spec.heightM, 'height').toBeGreaterThan(0.98);
    expect(box.max.z / spec.heightM, 'height').toBeLessThan(1.02);
    expect(box.min.z).toBeGreaterThan(-0.01);
    expect(box.min.z).toBeLessThan(0.01);
    // A dozen draw calls and a modest number of triangles, for one aircraft.
    expect(model.triangles).toBeLessThan(30_000);
    expect(model.drawCalls).toBeLessThan(32);
  });

  it('hangs as many engines as the type has: four on a 747 and an A380, propellers on the turboprops', () => {
    for (const [code, spec] of AIRLINERS) expect(build(code).engines, code).toBe(spec.engines);
    expect(build('B744').engines).toBe(4);
    expect(build('A388').engines).toBe(4);
    const atr = build('AT76');
    expect(atr.propellers).toHaveLength(2);
    expect(PROPELLER_BLADES.AT76).toBe(6);
    expect(build('A320').propellers).toHaveLength(0);
  });

  it('carries the wingtip and the wheels of its family', () => {
    expect(WINGTIPS.A320).toBe('sharklet');
    expect(WINGTIPS.B38M).toBe('split');
    expect(WINGTIPS.B789).toBe('raked');
    expect(mainWheelsOf('A320', AIRCRAFT_TYPES.A320)).toBe(2);
    expect(mainWheelsOf('B789', AIRCRAFT_TYPES.B789)).toBe(4);
    expect(mainWheelsOf('B77W', AIRCRAFT_TYPES.B77W)).toBe(6);
    // A winglet rises above the wing: the sharklet of an A320 reaches higher than the wing of an A220 without one.
    const tipTop = code => {
      const box = new Box3().setFromObject(meshNamed(build(code), 'wing'));
      return box.max.z / AIRCRAFT_TYPES[code].spanM;
    };
    expect(tipTop('A320')).toBeGreaterThan(tipTop('BCS3') + 0.04);
  });

  // Modelos 3D v2 (PR 4): the procedural aircraft's gear hangs from its own wing and fuselage too, measured on their
  // meshes: no leg floats under the wing.
  it.each(AIRLINERS)('%s hangs every leg of its gear from its own wing or fuselage, within 5 cm', code => {
    const model = build(code);
    expect(model.gearLegs.length).toBeGreaterThanOrEqual(2);
    expect(meshNamed(model, 'gear-piston')).not.toBeNull();
    model.object.updateMatrixWorld(true);
    const surfaces = ['wing', 'fuselage'].map(name => meshNamed(model, name));
    const raycaster = new Raycaster();
    for (const leg of model.gearLegs) {
      expect(leg.anchored, `${code} ${leg.kind}`).toBe(true);
      for (const side of leg.x === 0 ? [1] : [-1, 1]) {
        raycaster.set(new Vector3(side * leg.x, leg.y, 0.05), new Vector3(0, 0, 1));
        const hits = raycaster.intersectObjects(surfaces, false);
        expect(hits.length, `${code} ${leg.kind} ${side}`).toBeGreaterThan(0);
        const surface = Math.min(...hits.map(hit => hit.point.z));
        expect(Math.abs(leg.top - surface), `${code} ${leg.kind} ${side}`).toBeLessThan(0.05);
      }
    }
  });

  it('shows or hides its gear, blinks its beacons and strobes and turns its propellers', () => {
    const model = build('AT76', {});
    model.setState({ gearDown: false, lights: { beacon: true, strobes: true }, timeMs: 0, propellerRpm: 1200 });
    expect(model.gear.visible).toBe(false);
    expect(model.lights.beacons[0].mesh.visible).toBe(true);
    expect(model.lights.beacons[1].mesh.visible).toBe(false);
    expect(model.lights.strobes.every(({ mesh }) => mesh.visible)).toBe(true);
    model.setState({ gearDown: true, lights: { beacon: true, strobes: true }, timeMs: 100, propellerRpm: 1200 });
    expect(model.gear.visible).toBe(true);
    expect(model.lights.strobes.every(({ mesh }) => !mesh.visible)).toBe(true);
    expect(model.propellers[0].mesh.rotation.y).toBeCloseTo((2 * Math.PI * 1200 * 0.1) / 60 % (2 * Math.PI), 6);
    // The navigation lights stay on; their halos glow by night only.
    model.setState({ lights: { beacon: false, strobes: false }, timeMs: 0, night: true });
    expect(model.lights.nav.every(({ mesh, glow }) => mesh.visible && glow.visible)).toBe(true);
    expect(model.lights.beacons.every(({ mesh }) => !mesh.visible)).toBe(true);
    model.setState({ lights: {}, timeMs: 0, night: false });
    expect(model.lights.nav.every(({ glow }) => !glow.visible)).toBe(true);
    model.dispose();
  });

  it('keeps its lights points with a faint halo up close, and their size in metres from farther (SEG-12)', () => {
    expect(lightScales(null, 0.2)).toEqual({ lamp: 1, halo: 1 });
    expect(lightScales(Number.NaN, 0.2)).toEqual({ lamp: 1, halo: 1 });
    expect(lightScales(Infinity, 0.2)).toEqual({ lamp: 1, halo: 1 });
    // From 20 m a 0.2 m lamp would look 0.01 rad wide: it shrinks to LIGHT_LOOK's angle, and its halo too.
    const near = lightScales(20, 0.2);
    expect(near.lamp).toBeCloseTo((20 * LIGHT_LOOK.lampAngleRad) / 0.2, 9);
    expect(near.halo).toBeCloseTo((20 * LIGHT_LOOK.haloAngleRad) / (0.2 * LIGHT_LOOK.haloFactor), 9);
    expect(near.lamp).toBeLessThan(1);
    expect(near.halo).toBeLessThan(1);
    expect(lightScales(2_000, 0.2)).toEqual({ lamp: 1, halo: 1 });

    const model = build('A320', {});
    // The tail strobe stands 0.15 m from the tail light: it has no halo of its own.
    expect(model.lights.strobes.at(-1).glow).toBeNull();
    expect(model.lights.nav.every(({ glow }) => glow !== null)).toBe(true);
    const halos = [];
    model.object.traverse(node => {
      if (node.name === 'halo') halos.push(node);
    });
    expect(halos).toHaveLength(model.lights.halos.length);
    const lampRadius = model.lights.nav[0].mesh.geometry.parameters.radius;
    expect(model.lights.nav[0].glow.geometry.parameters.radius).toBeCloseTo(lampRadius * LIGHT_LOOK.haloFactor, 9);
    expect(model.lights.nav[0].glow.material.opacity).toBe(LIGHT_LOOK.haloOpacity.day);

    model.setState({ lights: { beacon: true, strobes: true }, timeMs: 0, night: true, viewDistanceM: 20 });
    const expected = lightScales(20, lampRadius);
    for (const { mesh, glow } of [...model.lights.nav, ...model.lights.beacons, ...model.lights.strobes]) {
      expect(mesh.scale.x).toBeCloseTo(expected.lamp, 9);
      if (glow !== null) expect(glow.scale.x).toBeCloseTo(expected.halo, 9);
    }
    // 1-dic: with the eye in the model's frame each lamp shrinks for its own distance. An eye 6 m behind the tail light
    // keeps that light (and its halo) a point although the model's origin is some 25 m away.
    const tailLight = model.lights.nav[2];
    const at = tailLight.mesh.position;
    const eye = [at.x, at.y - 6, at.z];
    model.setState({ lights: {}, timeMs: 0, night: true, viewDistanceM: Math.hypot(...eye), viewEye: eye });
    const tail = lightScales(6, lampRadius);
    expect(tailLight.mesh.scale.x).toBeCloseTo(tail.lamp, 9);
    expect(tailLight.glow.scale.x).toBeCloseTo(tail.halo, 9);
    expect(tailLight.glow.scale.x).toBeLessThan(lightScales(Math.hypot(...eye), lampRadius).halo);
    const tip = model.lights.nav[0].mesh.position;
    const tipScales = lightScales(Math.hypot(eye[0] - tip.x, eye[1] - tip.y, eye[2] - tip.z), lampRadius);
    expect(model.lights.nav[0].mesh.scale.x).toBeCloseTo(tipScales.lamp, 9);
    // Without a distance (or from far) the lights keep their size.
    model.setState({ lights: {}, timeMs: 0, night: true, viewDistanceM: null });
    expect(model.lights.nav.every(({ mesh, glow }) => mesh.scale.x === 1 && glow.scale.x === 1)).toBe(true);
    model.dispose();
  });

  it('blinks on the published rhythm and says when it next changes', () => {
    expect(beaconOn(0)).toBe(true);
    expect(beaconOn(BLINK.beaconOnMs + 1)).toBe(false);
    expect(beaconOn(BLINK.beaconPeriodMs / 2, 0.5)).toBe(true);
    expect(strobeOn(10)).toBe(true);
    expect(strobeOn(100)).toBe(false);
    expect(strobeOn(170)).toBe(true);
    expect(nextBlinkInMs(0, {})).toBe(Infinity);
    expect(nextBlinkInMs(0, { beacon: true })).toBe(BLINK.beaconOnMs);
    expect(nextBlinkInMs(100, { strobes: true })).toBe(60);
  });

  it('paints its livery: body and belly, windows, the name ahead of the wing, the registration and the code on the fin', () => {
    const calls = [];
    const context = new Proxy({}, {
      get: (target, key) => (key in target ? target[key] : (...args) => calls.push([key, ...args])),
      set: (target, key, value) => {
        calls.push([`set:${String(key)}`, value]);
        target[key] = value;
        return true;
      },
    });
    paintFuselage(context, { ...FUSELAGE_TEXTURE, livery: LIVERIES.AAL, registration: 'ZZ-AAL2', spec: AIRCRAFT_TYPES.A321 });
    const texts = calls.filter(([name]) => name === 'fillText').map(([, text]) => text);
    // Both sides: the name twice, the registration twice.
    expect(texts.filter(text => text === 'AMERICAN')).toHaveLength(2);
    expect(texts.filter(text => text === 'ZZ-AAL2')).toHaveLength(2);
    const fills = calls.filter(([name]) => name === 'set:fillStyle').map(([, colour]) => colour);
    expect(fills).toEqual(expect.arrayContaining([LIVERIES.AAL.fuselage, LIVERIES.AAL.belly, LIVERIES.AAL.text]));
    // Dozens of cabin windows on each side.
    expect(calls.filter(([name]) => name === 'fill').length).toBeGreaterThan(60);

    calls.length = 0;
    const shape = { leading: v => 1 - 0.3 * v, trailing: v => 0.1 + 0.2 * v, chordRangeM: 9, heightM: 7 };
    paintTail(context, { ...TAIL_TEXTURE, livery: LIVERIES.CMP, shape });
    expect(calls.filter(([name]) => name === 'fillText').map(([, text]) => text)).toEqual(['CM', 'CM']);
    // A licensed logo replaces the code, on both sides.
    calls.length = 0;
    paintTail(context, { ...TAIL_TEXTURE, livery: LIVERIES.CMP, shape, logo: { width: 10, height: 10 } });
    expect(calls.filter(([name]) => name === 'drawImage')).toHaveLength(2);
    expect(calls.filter(([name]) => name === 'fillText')).toHaveLength(0);
  });

  it('paints the registration normalised where its type\'s table puts it, unmirrored on both sides (Modelos 3D v2, PR 3)', () => {
    const calls = [];
    const context = new Proxy({}, {
      get: (target, key) => (key in target ? target[key] : (...args) => calls.push([key, ...args])),
      set: (target, key, value) => {
        calls.push([`set:${String(key)}`, value]);
        target[key] = value;
        return true;
      },
    });
    const spec = AIRCRAFT_TYPES.A320;
    const cabin = cabinLayoutFor('A320');
    paintFuselage(context, { ...FUSELAGE_TEXTURE, livery: LIVERIES.CMP, registration: ' hp-1829 cmp', spec, cabin });
    const at = calls.findIndex(([name, text]) => name === 'fillText' && text === 'HP-1829C');
    expect(at).toBeGreaterThan(0);
    expect(calls.filter(([name, text]) => name === 'fillText' && text === 'HP-1829C')).toHaveLength(2);
    // Each side's registration: translated to the table's station (from the tail, a share of the length), scaled with
    // a positive factor only (never mirrored), centred.
    const share = cabin.registration.fromTailM / spec.lengthM;
    const translations = calls.filter(([name], index) => name === 'translate'
      && calls.slice(index).find(([next]) => next === 'fillText')?.[1] === 'HP-1829C').map(([, x]) => x);
    expect(translations.at(-2)).toBeCloseTo(share * FUSELAGE_TEXTURE.width, 6);
    expect(translations.at(-1)).toBeCloseTo((1 - share) * FUSELAGE_TEXTURE.width, 6);
    const scales = calls.filter(([name]) => name === 'scale');
    expect(scales.every(([, x, y]) => x > 0 && y > 0)).toBe(true);
    // Its capitals the table's height along the skin: in the cosine rows of the texture, a metre at its height c is
    // √(1 − c²) · panel / (2 · tall) rows (as the windows), and the letters as wide as in metres.
    const tall = (SECTION_TALL * spec.fuselageDiaM) / 2;
    const c = cabin.registration.centreAboveAxisM / tall;
    const panel = FUSELAGE_TEXTURE.height / 2;
    const caps = (cabin.registration.heightM * Math.sqrt(1 - c * c) * panel) / (2 * tall);
    const fonts = calls.filter(([name, value], index) => name === 'set:font'
      && calls.slice(index).find(([next]) => next === 'fillText')?.[1] === 'HP-1829C').map(([, value]) => value);
    expect(fonts.at(-1)).toBe(`600 ${Math.round(caps / 0.72)}px ${REGISTRATION_FONT}`);
    const along = spec.lengthM / FUSELAGE_TEXTURE.width;
    const last = scales.at(-1);
    // One row of the letters is cabin.registration.heightM / caps metres, drawn that many metres wide.
    expect(last[1] * along).toBeCloseTo(cabin.registration.heightM / caps, 6);
    // Their height in metres on the skin: the rows back through the local slope.
    expect(((caps * 2 * tall) / (Math.sqrt(1 - c * c) * panel))).toBeCloseTo(cabin.registration.heightM, 9);
    // No registration, no letters.
    calls.length = 0;
    paintFuselage(context, { ...FUSELAGE_TEXTURE, livery: LIVERIES.CMP, registration: '***', spec, cabin });
    expect(calls.filter(([name, text]) => name === 'fillText' && text !== 'COPA')).toEqual([]);
  });

  it('paints the cabin of its type\'s table: its windows, its doors with their windows, its hold doors and joints (Modelos 3D v2)', () => {
    const calls = [];
    const context = new Proxy({}, {
      get: (target, key) => (key in target ? target[key] : (...args) => calls.push([key, ...args])),
      set: (target, key, value) => {
        calls.push([`set:${String(key)}`, value]);
        target[key] = value;
        return true;
      },
    });
    const cabin = cabinLayoutFor('A320');
    paintFuselage(context, { ...FUSELAGE_TEXTURE, livery: LIVERIES.CMP, spec: AIRCRAFT_TYPES.A320, cabin });
    const windows = ['L', 'R'].flatMap(side => windowRuns(cabin, side)).flatMap(row => row.runs)
      .reduce((sum, run) => sum + run.count, 0);
    const doors = ['L', 'R'].flatMap(side => doorsOnSide(cabin, side));
    const doorWindows = doors.filter(door => door.kind !== 'cargo').length;
    // Every window of the table, a window in every door but the hold's, and the cockpit's three panes a side.
    expect(calls.filter(([name]) => name === 'fill')).toHaveLength(windows + doorWindows + 6);
    // A seam around every door, and the joints in one stroke a side.
    expect(calls.filter(([name]) => name === 'stroke')).toHaveLength(doors.length + 2);
    expect(calls.filter(([name]) => name === 'set:fillStyle').map(([, colour]) => colour)).toContain(CABIN_LOOK.glass);
    // The first window of the right side (upper half), at the table's station from the nose: u toward the nose.
    const [row] = windowRuns(cabin, 'R');
    const x = FUSELAGE_TEXTURE.width * (1 - row.runs[0].fromNoseM / AIRCRAFT_TYPES.A320.lengthM);
    const halfWidth = (row.widthM / 2) * (FUSELAGE_TEXTURE.width / AIRCRAFT_TYPES.A320.lengthM);
    const moves = calls.filter(([name]) => name === 'moveTo').map(([, mx]) => mx);
    expect(moves.some(mx => mx > x - halfWidth - 1e-6 && mx < x + halfWidth + 1e-6)).toBe(true);
    // Corners as the shader's: a share of the smaller half size (CABIN_LOOK), the windows' and the doors'. A rounded
    // rectangle is four arcTo: the first (x + w, y, x + w, y + h, r) gives its height, the second (x + w, y + h, x,
    // y + h, r) its width.
    const rects = [];
    calls.forEach(([name, ...args], index) => {
      if (name !== 'arcTo' || calls.slice(0, index).filter(([n]) => n === 'arcTo').length % 4 !== 0) return;
      const second = calls.slice(index + 1).find(([n]) => n === 'arcTo');
      const height = args[3] - args[1];
      const width = second[1] - second[3];
      rects.push(args[4] / (Math.min(width, height) / 2));
    });
    expect(rects.some(ratio => Math.abs(ratio - CABIN_LOOK.windowCorner) < 1e-6)).toBe(true);
    expect(rects.some(ratio => Math.abs(ratio - CABIN_LOOK.doorCorner) < 1e-6)).toBe(true);
    expect(rects.every(ratio => ratio <= Math.max(CABIN_LOOK.windowCorner, CABIN_LOOK.doorCorner) + 1e-6)).toBe(true);
  });

  it('wears canvas textures when it has canvases, and the plain livery colours otherwise', () => {
    const plain = build('A320', { livery: DEFAULT_LIVERY });
    expect(plain.textured).toBe(false);
    const context = new Proxy({}, { get: (target, key) => (key in target ? target[key] : () => {}),
      set: (target, key, value) => { target[key] = value; return true; } });
    const createCanvas = vi.fn((width, height) => ({ width, height, getContext: () => context }));
    const painted = build('B738', { createCanvas, registration: 'ZZ-CMP1' });
    expect(painted.textured).toBe(true);
    expect(createCanvas).toHaveBeenCalledWith(FUSELAGE_TEXTURE.width, FUSELAGE_TEXTURE.height);
    expect(createCanvas).toHaveBeenCalledWith(TAIL_TEXTURE.width, TAIL_TEXTURE.height);
    expect(meshNamed(painted, 'fuselage').material.map).toBeTruthy();
    expect(meshNamed(painted, 'fin').material.map).toBeTruthy();
    expect(meshNamed(painted, 'fuselage').geometry.getAttribute('uv')).toBeTruthy();
    painted.dispose();
  });

  it('pitches over its main wheels and banks about its fuselage', () => {
    const model = build('A320');
    expect(model.pivot.y).toBeLessThan(0);
    expect(model.pivot.y).toBeGreaterThan(-0.2 * AIRCRAFT_TYPES.A320.lengthM);
    expect(model.pivot.z).toBeGreaterThan(AIRCRAFT_TYPES.A320.fuselageDiaM * 0.5);
  });
});
