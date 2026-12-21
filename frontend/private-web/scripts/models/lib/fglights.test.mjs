// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { assembleExterior } from './fgxml.mjs';
import {
  DEFAULT_BEAMS, DIRECTED_LIGHT_KINDS, LIGHT_KINDS, lightFamily, lightsFromModel, nameWords, poseLights, sideByName,
  withLightParts,
} from './fglights.mjs';
import { identity4, rotationAbout } from '../../../src/features/maps/aircraft/partsMath.js';

const repo = files => ({ read: path => files[path] ?? null, exists: path => path in files });

const close = (actual, expected) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 9));
};

const files = {
  'P-set.xml': `<PropertyList>
    <sim><model><path>Aircraft/P/Models/plane.xml</path></model></sim>
    <options><sharklet type="bool">0</sharklet></options>
  </PropertyList>`,
  'Models/plane.xml': `<PropertyList>
    <path>plane.ac</path>
    <model><name>Left nav</name><path>Aircraft/P/Models/Lights/rednav.xml</path>
      <offsets><x-m>1</x-m><y-m>-15</y-m><z-m>0.5</z-m></offsets></model>
    <model><name>Right nav</name><path>Aircraft/P/Models/Lights/greennav.xml</path>
      <offsets><x-m>1</x-m><y-m>15</y-m><z-m>0.5</z-m></offsets></model>
    <model><name>Right nav sharklet</name><path>Aircraft/P/Models/Lights/greennav.xml</path>
      <offsets><x-m>1.5</x-m><y-m>16</y-m><z-m>1.5</z-m></offsets>
      <condition><property>options/sharklet</property></condition></model>
    <model><name>Tail strobe</name><path>Aircraft/P/Models/Lights/strobe.xml</path>
      <offsets><x-m>20</x-m><z-m>1</z-m></offsets></model>
    <model><name>Nose gear</name><path>gear.xml</path></model>
    <model><name>Glow</name><path>Lights/glow.xml</path><offsets><x-m>3</x-m></offsets></model>
    <light><name>Top Beacon Compositor</name><type>point</type>
      <position><x-m>5</x-m><y-m>0</y-m><z-m>2</z-m></position>
      <diffuse><r>1</r><g>0</g><b>0</b><a>1</a></diffuse></light>
    <light><name>Bottom Beacon Compositor</name><type>point</type>
      <position><x-m>5</x-m><y-m>0</y-m><z-m>-2</z-m></position></light>
    <light><name>Landing Light Left Compositor</name><type>spot</type>
      <position><x-m>-1</x-m><y-m>-4</y-m><z-m>-1</z-m></position>
      <direction><x>-1</x><y>0</y><z>0</z></direction><spot-cutoff>20</spot-cutoff><range-m>2000</range-m></light>
    <light><name>Turnoff Compositor</name><type>spot</type>
      <position><x-m>-1</x-m><y-m>4</y-m><z-m>-1</z-m></position>
      <direction><pitch-deg>90</pitch-deg><roll-deg>0</roll-deg><heading-deg>0</heading-deg></direction></light>
    <animation><type>select</type><object-name>Landing Light Left Compositor</object-name>
      <condition><property>controls/lighting/landing-lights</property></condition></animation>
    <animation><type>light</type><name>Logo light left</name><light-type>spot</light-type>
      <object-name>LogoLeft</object-name>
      <position><x>10</x><y>-8</y><z>1</z></position><direction><x>0</x><y>1</y><z>0</z></direction>
      <diffuse><r>1</r><g>1</g><b>1</b></diffuse><cutoff>40</cutoff><far-m>30</far-m></animation>
  </PropertyList>`,
  'Models/plane.ac': 'AC3Db',
  'Models/Lights/rednav.xml': `<PropertyList><model><path>Aircraft/Generic/spotlight.xml</path>
    <overlay><params><name>rednav</name><diffuse><r>1</r><g>0</g><b>0</b></diffuse></params></overlay></model>
  </PropertyList>`,
  'Models/Lights/greennav.xml': '<PropertyList><path>greennav.ac</path></PropertyList>',
  'Models/Lights/greennav.ac': 'AC3Db',
  'Models/Lights/strobe.xml': '<PropertyList><path>strobe.ac</path></PropertyList>',
  'Models/Lights/strobe.ac': 'AC3Db',
  'Models/Lights/taxi.xml': '<PropertyList><path>taxi.ac</path></PropertyList>',
  'Models/Lights/taxi.ac': 'AC3Db',
  'Models/Lights/glow.xml': '<PropertyList/>',
  'Models/gear.xml': `<PropertyList>
    <path>gear.ac</path>
    <model><name>TaxiLight</name><path>Lights/taxi.xml</path><offsets><x-m>-12</x-m><z-m>-2</z-m></offsets></model>
    <light><name>Taxi Light Compositor</name><type>spot</type>
      <position><x-m>-12.1</x-m><y-m>0</y-m><z-m>-2</z-m></position>
      <direction><x>-1</x><y>0</y><z>0</z></direction><spot-cutoff>30</spot-cutoff></light>
    <animation><type>rotate</type><object-name>Leg</object-name><object-name>TaxiLight</object-name>
      <property>gear/gear[0]/position-norm</property><factor>90</factor>
      <center><x-m>-12</x-m></center><axis><y>1</y></axis></animation>
  </PropertyList>`,
  'Models/gear.ac': 'AC3Db',
};

describe('lightsFromModel', () => {
  const exterior = assembleExterior('P-set.xml', repo(files));
  const { lights, details, dropped, unclassified } = lightsFromModel(exterior);
  const byKind = Object.fromEntries(lights.map((light, i) => [light.kind, { ...light, ...details[i], kind: light.kind }]));

  it('gives one light of the contract\'s kinds per place, with exactly the contract\'s keys', () => {
    expect(lights.map(light => light.kind).sort()).toEqual(['beacon-bottom', 'beacon-top', 'landing-left',
      'logo-left', 'nav-left', 'nav-right', 'strobe-tail', 'taxi', 'turnoff-right']);
    for (const light of lights) {
      expect(LIGHT_KINDS).toContain(light.kind);
      expect(Object.keys(light)).toEqual(DIRECTED_LIGHT_KINDS.includes(light.kind)
        ? ['kind', 'pos', 'dir', 'coneDeg', 'part'] : ['kind', 'pos', 'part']);
    }
    expect(details).toHaveLength(lights.length);
  });

  it('places sub-model lights at their origin and reads FGDATA spotlight parameters', () => {
    expect(byKind['nav-left']).toMatchObject({ name: 'rednav', rgb: [1, 0, 0], part: 0, via: ['submodel'] });
    expect(byKind['nav-left'].dir).toBeUndefined();
    close(byKind['nav-left'].pos, [-15, -1, 0.5]);
    close(byKind['nav-right'].pos, [15, -1, 0.5]);
    close(byKind['strobe-tail'].pos, [0, -20, 1]);
  });

  it('reads compositor lights: position, direction, full cone, range and what switches them', () => {
    close(byKind['beacon-top'].pos, [0, -5, 2]);
    close(byKind['beacon-bottom'].pos, [0, -5, -2]);
    expect(byKind['landing-left']).toMatchObject({ coneDeg: 40, rangeM: 2000, visible: null, part: 0 });
    close(byKind['landing-left'].pos, [-4, 1, -1]);
    close(byKind['landing-left'].dir, [0, 1, 0]);
    close(byKind['turnoff-right'].dir, [0, 1, 0]);
    expect(byKind['turnoff-right'].coneDeg).toBe(DEFAULT_BEAMS['turnoff-right'].coneDeg);
    expect(byKind['turnoff-right'].notes).toEqual(['cone by kind (the model gives none)']);
    expect(byKind['beacon-top'].dir).toBeUndefined();
  });

  it('merges a light sub-model into the compositor light at its place and says what part moves it', () => {
    const rotate = exterior.animations.find(animation => animation.type === 'rotate');
    expect(byKind.taxi).toMatchObject({ via: ['compositor', 'submodel'], part: null, movedBy: [rotate.id], coneDeg: 60,
      visible: true });
    close(byKind.taxi.pos, [0, 12.1, -2]);
    const filled = withLightParts({ lights, details }, movedBy => (movedBy[0] === rotate.id ? 7 : 0));
    expect(filled.find(light => light.kind === 'taxi').part).toBe(7);
    expect(filled.filter(light => light.part === 0)).toHaveLength(lights.length - 1);
    expect(() => withLightParts({ lights, details }, () => null)).toThrow(/no part/);
  });

  it('gives every light its whole stack and the instance each animation is read in', () => {
    const rotate = exterior.animations.find(animation => animation.type === 'rotate');
    expect(byKind.taxi.stack).toEqual([rotate.id]);
    expect(byKind.taxi.frames).toHaveLength(1);
    expect(byKind['nav-left']).toMatchObject({ stack: [], frames: [] });
  });

  it('poses the lights as their pieces: position and direction by the stack\'s matrix, the part of its own chain', () => {
    // The taxi light's gear swung 90° about the trunnion (app frame: y nose; the trunnion at y 12, z 0, axis x).
    const swing = rotationAbout([0, 12, 0], [1, 0, 0], 90);
    const posed = poseLights({ lights, details },
      detail => (detail.movedBy.length > 0 ? { matrix: swing, part: 5 } : { matrix: identity4(), part: 0 }));
    const taxi = posed.find(light => light.kind === 'taxi');
    expect(taxi.part).toBe(5);
    close(taxi.pos, [0, 14, 0.1]);
    const before = lights.find(light => light.kind === 'taxi');
    close(taxi.dir, [before.dir[0], -before.dir[2], before.dir[1]]);
    posed.forEach((light, i) => {
      if (light.kind === 'taxi') return;
      expect(light).toEqual(lights[i]);
    });
    expect(() => poseLights({ lights, details }, () => ({ matrix: identity4(), part: null }))).toThrow(/no part/);
  });

  it('reads light animations in the frame they sit in', () => {
    expect(byKind['logo-left']).toMatchObject({ coneDeg: 80, rangeM: 30, rgb: [1, 1, 1], via: ['animation'] });
    close(byKind['logo-left'].pos, [-8, -10, 1]);
    close(byKind['logo-left'].dir, [1, 0, 0]);
  });

  it('drops what a static variant hides and keeps what it cannot name apart', () => {
    expect(dropped.map(light => light.source)).toEqual([expect.stringContaining('Right nav sharklet')]);
    expect(dropped[0].hiddenBy).toEqual(['instance not shown']);
    expect(unclassified.map(light => light.texts[0])).toEqual(['Glow']);
  });

  it('takes the family the recipe gives a light whose names do not tell it (options.families)', () => {
    const named = lightsFromModel(exterior, { families: { Glow: 'strobe', 'Left nav': 'beacon' } });
    expect(named.unclassified).toEqual([]);
    // Glow, on the centre line 3 m behind the origin, is one more tail strobe.
    const glow = named.lights.findIndex((light, i) => named.details[i].name === 'Glow');
    expect(named.lights[glow].kind).toBe('strobe-tail');
    close(named.lights[glow].pos, [0, -3, 0]);
    // Only the first name counts: "Left nav" is the name of the rednav sub-model, which stays a navigation light.
    expect(named.lights.map(light => light.kind)).toContain('nav-left');
  });
});

describe('light names', () => {
  it('splits names into words and finds the family and the side', () => {
    expect(nameWords('NoseGearLandingLight_L2')).toEqual(['nose', 'gear', 'landing', 'light', 'l', '2']);
    expect(lightFamily('Left Turnoff Compositor')).toBe('turnoff');
    expect(lightFamily('taxilight.xml')).toBe('taxi');
    expect(lightFamily('greennav.xml')).toBe('nav');
    expect(lightFamily('anti-collision')).toBe('beacon');
    expect(lightFamily('wing-light-l.xml')).toBe('wing');
    expect(lightFamily('antenna.xml')).toBeNull();
    expect(sideByName('strobe-l')).toBe('left');
    expect(sideByName('Starboard landing light')).toBe('right');
    expect(sideByName('ALS beacon')).toBeNull();
  });
});
