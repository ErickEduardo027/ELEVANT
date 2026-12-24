// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readAc3dPieces, readAc3dTree } from './ac3d.mjs';
import { isThreeDs, readThreeDsTree } from './threeds.mjs';

// A 3D Studio file built chunk by chunk: { id, data: bytes, kids: chunks } → its bytes (little-endian, 6-byte heads).
function chunk(id, ...parts) {
  const body = Buffer.concat(parts.map(part => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
  const head = Buffer.alloc(6);
  head.writeUInt16LE(id, 0);
  head.writeUInt32LE(6 + body.length, 2);
  return Buffer.concat([head, body]);
}
const cString = text => Buffer.from(`${text}\0`, 'latin1');
const u16 = (...values) => {
  const out = Buffer.alloc(2 * values.length);
  values.forEach((v, i) => out.writeUInt16LE(v, 2 * i));
  return out;
};
const u32 = (...values) => {
  const out = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => out.writeUInt32LE(v, 4 * i));
  return out;
};
const f32 = (...values) => {
  const out = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => out.writeFloatLE(v, 4 * i));
  return out;
};

// One material (red, 25 % transparent, two-sided) and one mesh: a quad of two faces in FlightGear's frame (x aft, y
// right, z up), the first smooth and red, the second flat with no material.
function file() {
  const material = chunk(0xafff,
    chunk(0xa000, cString('red')),
    chunk(0xa020, chunk(0x0011, Buffer.from([255, 0, 0]))),
    chunk(0xa050, chunk(0x0030, u16(25))),
    chunk(0xa081));
  const vertices = chunk(0x4110, u16(4), f32(0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 1));
  const faces = chunk(0x4120, u16(2), u16(0, 1, 2, 7, 0, 2, 3, 7),
    chunk(0x4130, cString('red'), u16(1), u16(0)),
    chunk(0x4150, u32(1, 0)));
  const mesh = chunk(0x4100, vertices, faces);
  const object = chunk(0x4000, cString('Flap'), mesh);
  const keyframer = chunk(0xb000, Buffer.alloc(8));
  return new Uint8Array(chunk(0x4d4d, chunk(0x0002, u32(3)), chunk(0x3d3d, material, object), keyframer));
}

describe('3D Studio reader (Modelos 3D v2, PR 6)', () => {
  it('reads the editor\'s meshes as AC3D objects: vertices in the AC3D frame, faces, materials and smoothing', () => {
    const bytes = file();
    expect(isThreeDs(bytes)).toBe(true);
    expect(isThreeDs(new TextEncoder().encode('AC3Db\n'))).toBe(false);
    const { materials, objects } = readThreeDsTree(bytes);
    expect(materials).toEqual([{ name: 'red', rgb: [1, 0, 0], trans: 0.25 }]);
    expect(objects).toHaveLength(1);
    const [flap] = objects;
    expect(flap).toMatchObject({ name: 'Flap', path: 'Flap', type: 'poly', parent: -1 });
    // (x, y, z) of FlightGear's frame → (x, z, −y) of AC3D's.
    expect(Array.from(flap.vertices)).toEqual([0, 0, 0, 2, 0, 0, 2, 0, -1, 0, 1, -1]);
    expect(flap.surfaces.map(s => [s.flags, s.mat, Array.from(s.refs)])).toEqual([[0x30, 0, [0, 1, 2]], [0, null, [0, 2, 3]]]);
  });

  it('is what the AC3D reader gives for a .3ds, so its pieces turn to the FlightGear frame as written', () => {
    const tree = readAc3dTree(file());
    expect(tree.objects[0].name).toBe('Flap');
    const { pieces } = readAc3dPieces(file(), { source: 'Models/flap.3ds', frame: 'fg' });
    expect(pieces).toHaveLength(2);
    const [red] = pieces;
    expect(red).toMatchObject({ name: 'Flap', smooth: true, twoSided: true });
    expect(Array.from(red.positions)).toEqual([0, 0, 0, 2, 0, 0, 2, 1, 0]);
  });

  it('refuses bytes that are not 3DS and a chunk that runs past its parent', () => {
    expect(() => readThreeDsTree(new Uint8Array([1, 2, 3, 4, 5, 6]))).toThrow(/3DS main chunk/);
    const bytes = file();
    // The vertex list says 4 000 vertices.
    const broken = Buffer.from(bytes);
    const at = broken.indexOf(Buffer.from([0x10, 0x41]));
    broken.writeUInt16LE(4000, at + 6);
    expect(() => readThreeDsTree(new Uint8Array(broken))).toThrow(/runs past its chunk/);
    const cut = bytes.slice(0, bytes.length - 20);
    expect(() => readThreeDsTree(cut)).toThrow(/runs past/);
  });
});
