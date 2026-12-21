// Fuselage plugs of a FlightGear model (Modelos 3D v2, PR 5): a sibling's airframe brought to its own type's length
// by lengthening or shortening runs of constant section (the A319, A321 and A321neo from the A320 of legoboyvdlp).
//
// A plug is `{ fromM, toM, deltaM, outerM }`: a run [fromM, toM] of stations s, in metres from the nose of the model
// as it is when the plug is made, inside which the fuselage is stretched (deltaM > 0) or squeezed (deltaM < 0) along
// its length. Inside the band of the fuselage (|x| ≤ bandHalfWidthM), what lies ahead of the run moves deltaM toward
// the nose and what lies inside it moves in proportion; outside the band (wings, engines, stabiliser) nothing is
// stretched: what lies ahead of the station outerM moves deltaM with the nose and the rest stays. outerM is chosen in
// a gap of the outside geometry, so the wing moves whole with whichever side of the run carries it. Plugs are made in
// the order given; each reads the nose again, so a run ahead of another keeps its stations when the aft one is made
// first. Moving parts move rigidly with their vertices (a part whose vertices would move apart stops the build), and
// so do their pivots and the lights; the axes stay. Pure: it returns new pieces, parts and lights.

const EPS = 1e-6;

/** The station s of a y (the app's frame: y toward the nose) given the nose's y. */
const stationOf = (noseY, y) => noseY - y;

function noseOf(pieces) {
  let nose = -Infinity;
  for (const piece of pieces) for (let i = 1; i < piece.positions.length; i += 3) nose = Math.max(nose, piece.positions[i]);
  if (!Number.isFinite(nose)) throw new Error('plugs: no geometry');
  return nose;
}

/** Checks a plug and returns the shift of y for a point (x, y) of a model whose nose is at noseY. */
export function plugShift(plug, noseY, bandHalfWidthM) {
  const { fromM, toM, deltaM, outerM } = plug;
  if (![fromM, toM, deltaM, outerM].every(Number.isFinite)) {
    throw new Error(`plugs: ${JSON.stringify(plug)} needs fromM, toM, deltaM and outerM in metres`);
  }
  if (!(toM > fromM)) throw new Error(`plugs: the run ${fromM}–${toM} m is empty`);
  const length = toM - fromM;
  if (length + deltaM < length * 0.25) throw new Error(`plugs: removing ${-deltaM} m leaves too little of ${length} m`);
  const factor = (length + deltaM) / length;
  return (x, y) => {
    const s = stationOf(noseY, y);
    if (Math.abs(x) > bandHalfWidthM) return s < outerM ? deltaM : 0;
    if (s <= fromM) return deltaM;
    if (s >= toM) return 0;
    // Inside the run: the aft end stays, the forward end moves deltaM.
    return (toM - s) * factor - (toM - s);
  };
}

function shiftPoint(point, shift) {
  return [point[0], point[1] + shift, point[2]];
}

/**
 * Make `plugs` on a model: `{ pieces, parts, lights }` as fgModel has them (pieces with `positions`, `indices` and
 * `part`; the contract's parts; lights with `pos` and `part`). Returns `{ pieces, parts, lights, report }`; the report
 * lists, per plug, the pieces other than `skin` (a RegExp of the fuselage's names) with vertices inside the run, which
 * are stretched or squeezed with it, and the triangles torn between the band and the outside.
 */
export function makePlugs({ pieces, parts, lights }, plugs, { bandHalfWidthM, skin = /^Fuselage$/ }) {
  if (!(bandHalfWidthM > 0)) throw new Error('plugs: bandHalfWidthM must be positive');
  let current = pieces.map(piece => ({ ...piece, positions: Float32Array.from(piece.positions) }));
  let currentParts = parts.map(part => structuredClone(part));
  let currentLights = lights.map(light => ({ ...light, pos: [...light.pos] }));
  const report = [];
  for (const plug of plugs) {
    const noseY = noseOf(current);
    const shiftOf = plugShift(plug, noseY, bandHalfWidthM);
    const inRun = new Set();
    const partShift = new Map();
    let torn = 0;
    current = current.map(piece => {
      const p = piece.positions;
      const shifts = new Float64Array(p.length / 3);
      for (let v = 0; v < shifts.length; v += 1) {
        const [x, y] = [p[v * 3], p[v * 3 + 1]];
        shifts[v] = shiftOf(x, y);
        const s = stationOf(noseY, y);
        if (!skin.test(piece.name) && Math.abs(x) <= bandHalfWidthM && s > plug.fromM + EPS && s < plug.toM - EPS) {
          inRun.add(piece.path);
        }
      }
      const idx = piece.indices;
      for (let t = 0; t < idx.length; t += 3) {
        const band = [0, 1, 2].map(c => Math.abs(p[idx[t + c] * 3]) <= bandHalfWidthM);
        if (band.some(Boolean) && !band.every(Boolean)) {
          const values = [0, 1, 2].map(c => shifts[idx[t + c]]);
          if (Math.max(...values) - Math.min(...values) > 0.01) torn += 1;
        }
      }
      if (piece.part) {
        for (let v = 0; v < shifts.length; v += 1) {
          const known = partShift.get(piece.part);
          if (known === undefined) partShift.set(piece.part, shifts[v]);
          else if (Math.abs(known - shifts[v]) > EPS) {
            throw new Error(`plugs: the run ${plug.fromM}–${plug.toM} m would pull part ${piece.part} (${piece.name}) `
              + 'apart; move the run or outerM');
          }
        }
      }
      const out = new Float32Array(p);
      for (let v = 0; v < shifts.length; v += 1) out[v * 3 + 1] = p[v * 3 + 1] + shifts[v];
      return { ...piece, positions: out };
    });
    currentParts = currentParts.map(part => {
      const shift = partShift.get(part.id) ?? 0;
      if (shift === 0) return part;
      if (part.driver === 'spin') return { ...part, pivot: shiftPoint(part.pivot, shift) };
      return { ...part, chain: part.chain.map(step => (step.op === 'rotate'
        ? { ...step, pivot: shiftPoint(step.pivot, shift) } : step)) };
    });
    currentLights = currentLights.map(light => {
      const shift = light.part ? partShift.get(light.part) ?? shiftOf(light.pos[0], light.pos[1])
        : shiftOf(light.pos[0], light.pos[1]);
      return shift === 0 ? light : { ...light, pos: shiftPoint(light.pos, shift) };
    });
    report.push({ ...plug, stretched: [...inRun].sort(), torn });
  }
  return { pieces: current, parts: currentParts, lights: currentLights, report };
}
