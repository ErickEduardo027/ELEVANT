// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AC_TO_FG, FG_TO_APP, animationStacks, assembleExterior, discardReason, loadModel, multiply, objectStates,
  offsetsMatrix, parsePropertyList, placeAnimation, resolveAxisObjects, transformPoint,
} from './fgxml.mjs';

// An in-memory repository: a resolver reads a file by its path from the repository's root, null when missing.
const repo = files => ({
  read: path => files[path] ?? null,
  exists: path => path in files,
});

const close = (actual, expected) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 9));
};

describe('placement', () => {
  it('puts the nose tip, the right wingtip and the fin of a known box where the app expects them', () => {
    const model = loadModel('Models/model.xml', repo({
      'Models/model.xml': '<PropertyList><path>box.ac</path><offsets><x-m>2</x-m><z-m>1</z-m></offsets></PropertyList>',
      'Models/box.ac': 'AC3Db',
    }));
    expect(model.acs).toHaveLength(1);
    const [ac] = model.acs;
    expect(ac.source).toBe('Models/box.ac');
    // AC3D: nose toward −x, right wing toward −z, up +y. App: x right, y toward the nose, z up.
    close(transformPoint(ac.matrix, [-10, 0, 0]), [0, 8, 1]);
    close(transformPoint(ac.matrix, [0, 0, -15]), [15, -2, 1]);
    close(transformPoint(ac.matrix, [8, 5, 0]), [0, -10, 6]);
    close(transformPoint(multiply(FG_TO_APP, AC_TO_FG), [-10, 0, 0]), [0, 10, 0]);
  });

  it('composes the root offsets, a <model>\'s offsets (heading) and the sub-model\'s own offsets', () => {
    const model = loadModel('Models/root.xml', repo({
      'Models/root.xml': `<PropertyList>
        <offsets><z-m>2</z-m></offsets>
        <model><name>Part</name><path>Aircraft/Plane/Models/sub.xml</path>
          <offsets><x-m>1</x-m><heading-deg>90</heading-deg></offsets></model>
      </PropertyList>`,
      'Models/sub.xml': '<PropertyList><path>part.ac</path><offsets><z-m>0.5</z-m></offsets></PropertyList>',
      'Models/part.ac': 'AC3Db',
    }), { aircraftDir: 'Plane' });
    const sub = model.instances.find(instance => instance.name === 'Part');
    expect(sub.file).toBe('Models/sub.xml');
    expect(sub.label).toBe('root.xml/Part');
    expect(model.acs[0].instance).toBe(sub.id);
    // The part's nose (AC3D −x) turns 90° to the left (a positive heading turns FlightGear's +x toward +y).
    close(transformPoint(model.acs[0].matrix, [-1, 0, 0]), [-1, -1, 2.5]);
  });

  it('rotates by heading, then roll, then pitch as SimGear does (pitch first on the model)', () => {
    const offsets = xml => offsetsMatrix(parsePropertyList(`<PropertyList><o>${xml}</o></PropertyList>`).getChild('o'));
    close(transformPoint(offsets('<pitch-deg>90</pitch-deg>'), [-1, 0, 0]), [0, 0, 1]); // nose up
    close(transformPoint(offsets('<roll-deg>90</roll-deg>'), [0, 1, 0]), [0, 0, 1]); // right wing up
    close(transformPoint(offsets('<heading-deg>90</heading-deg><pitch-deg>90</pitch-deg>'), [-1, 0, 0]), [0, 0, 1]);
    close(transformPoint(offsets('<heading-deg>90</heading-deg><pitch-deg>90</pitch-deg>'), [0, 1, 0]), [-1, 0, 0]);
  });
});

describe('animations', () => {
  const files = {
    'Models/gear.xml': `<PropertyList>
      <path>gear.ac</path>
      <offsets><z-m>1</z-m></offsets>
      <animation>
        <type>rotate</type><object-name>Leg</object-name><property>gear/gear[0]/position-norm</property>
        <factor>-90</factor>
        <axis><x1-m>-10</x1-m><y1-m>-1</y1-m><z1-m>-2</z1-m><x2-m>-10</x2-m><y2-m>1</y2-m><z2-m>-2</z2-m></axis>
      </animation>
      <animation>
        <type>translate</type><object-name>Leg</object-name><property>gear/gear[0]/compression-norm</property>
        <interpolation>
          <entry><ind>0</ind><dep>0</dep></entry><entry><ind>1</ind><dep>0.3</dep></entry>
          <entry><ind>1</ind><dep>0.4</dep></entry>
        </interpolation>
        <factor>5</factor><axis><z>1</z></axis>
      </animation>
      <animation>
        <type>spin</type><object-name>Wheel</object-name><object-name>Hub</object-name>
        <property>gear/gear[0]/rollspeed-ms</property><factor>30</factor>
        <center><x-m>-10</x-m><y-m>0</y-m><z-m>-3</z-m></center><axis><y>1</y></axis>
      </animation>
      <animation>
        <type>rotate</type><object-name>Flap</object-name><property>surface-positions/flap-pos-norm</property>
        <factor>40</factor><offset-deg>-2</offset-deg><min-deg>0</min-deg><max-deg>35</max-deg>
        <center><x-m>1</x-m></center><axis><x>1</x></axis>
        <condition><property>controls/flight/flaps-serviceable</property></condition>
      </animation>
      <animation><type>material</type><object-name>Leg</object-name><emission><red>1</red></emission></animation>
      <animation><type>rotate</type><object-name>Door</object-name><starting-position-deg>12</starting-position-deg></animation>
    </PropertyList>`,
    'Models/gear.ac': 'AC3Db',
  };
  const model = loadModel('Models/gear.xml', repo(files));
  const [rotate, translate, spin, flap, material, fixed] = model.animations;

  it('reads a rotation about a two-point axis: centre at the midpoint, axis normalised, both in the app frame', () => {
    expect(rotate).toMatchObject({ type: 'rotate', objects: ['Leg'], property: 'gear/gear[0]/position-norm', factor: -90,
      offset: 0, min: null, max: null, table: null, xml: 'Models/gear.xml', order: 0, id: 0, instance: 0 });
    close(rotate.center, [0, 10, -1]);
    close(rotate.axis, [1, 0, 0]);
    expect(rotate.written).toEqual({ center: [-10, 0, -2], axis: [0, 2, 0] });
    expect(rotate.where).toMatch(/^Models\/gear\.xml:\d+$/);
  });

  it('lets an interpolation table replace factor, offset and clipping, the last of equal inputs winning', () => {
    expect(translate.table).toEqual([[0, 0], [1, 0.4]]);
    expect(translate.factor).toBe(1);
    expect(translate.ignored).toEqual({ factor: 5, offset: 0, min: null, max: null });
    expect(translate.center).toBeNull();
    close(translate.axis, [0, 0, 1]);
  });

  it('reads spin, clipping, conditions, the other types and a rotation without a property', () => {
    expect(spin.objects).toEqual(['Wheel', 'Hub']);
    close(spin.center, [0, 10, -2]);
    close(spin.axis, [1, 0, 0]);
    expect(flap).toMatchObject({ factor: 40, offset: -2, min: 0, max: 35 });
    expect(flap.condition).toEqual({ op: 'property', property: 'controls/flight/flaps-serviceable' });
    close(flap.axis, [0, -1, 0]);
    expect(material.type).toBe('material');
    expect(material.raw.emission).toEqual({ red: 1 });
    expect(fixed.property).toBeNull();
    expect(fixed.start).toBe(12);
    expect(fixed.axisObject).toEqual({ name: 'Door-axis', implicit: true });
    expect(rotate.axisObject).toBeUndefined();
  });

  it('lists a sub-model\'s animations before its parent\'s, as SimGear installs them', () => {
    const nested = loadModel('Models/root.xml', repo({
      ...files,
      'Models/root.xml': `<PropertyList>
        <animation><type>select</type><object-name>Gear</object-name></animation>
        <model><name>Gear</name><path>gear.xml</path></model>
      </PropertyList>`,
    }));
    expect(nested.animations.map(animation => [animation.xml, animation.order])).toEqual([
      ...files['Models/gear.xml'].match(/<animation>/g).map((_, i) => ['Models/gear.xml', i]),
      ['Models/root.xml', 0],
    ]);
    expect(nested.animations.map(animation => animation.id)).toEqual(nested.animations.map((_, i) => i));
  });
});

describe('assembleExterior', () => {
  const files = {
    'Plane-set.xml': `<?xml version="1.0"?>
      <PropertyList include="Plane-main.xml">
        <sim><model><path>Aircraft/Plane/Models/Plane.xml</path></model></sim>
        <options><model-options><sharklet type="bool">0</sharklet><engine>cfm</engine></model-options></options>
      </PropertyList>`,
    'Plane-main.xml': `<PropertyList>
        <sim>
          <multiplay><generic><int n="12" alias="/options/model-options/sharklet"/></generic></multiplay>
          <systems include="Aircraft/Plane/Systems/systems.xml"/>
          <walker include="Aircraft/Generic/Human/Include/walker-include.xml"/>
        </sim>
      </PropertyList>`,
    'Models/Plane.xml': `<PropertyList>
        <path>Plane.ac</path>
        <model><name>Interior</name><path>Aircraft/Plane/Models/Interior/interior.xml</path></model>
        <model><name>Cabin</name><path>cabin.xml</path><usage>interior</usage></model>
        <model><name>Pushback</name><path>Aircraft/Plane/Models/Autopush/autopush.xml</path></model>
        <model><name>Engines</name><path>Engines/engines.xml</path><offsets><z-m>0.5</z-m></offsets>
          <condition><equals><property>options/model-options/engine</property><value>cfm</value></equals></condition>
        </model>
        <model><name>EnginesIAE</name><path>Engines/engines.xml</path>
          <condition><equals><property>options/model-options/engine</property><value>iae</value></equals></condition>
        </model>
        <model><name>Beacon</name><path>Aircraft/Plane/Models/Lights/beacon.xml</path></model>
        <model><name>Spot</name><path>Aircraft/Generic/spotlight.xml</path></model>
        <animation><type>select</type><object-name>Sharklet</object-name>
          <condition><property>sim/multiplay/generic/int[12]</property></condition></animation>
        <animation><type>select</type><object-name>Fence</object-name>
          <condition><not><property>sim/multiplay/generic/int[12]</property></not></condition></animation>
        <animation><type>select</type><object-name>GearDoor</object-name>
          <condition><property>gear/gear/position-norm</property></condition></animation>
        <animation><type>select</type><object-name>Hidden</object-name></animation>
        <animation><type>range</type><object-name>Near</object-name><min-m>0</min-m><max-m>500</max-m></animation>
        <animation><type>range</type><object-name>Far</object-name><min-m>500</min-m><max-m>5000</max-m></animation>
      </PropertyList>`,
    'Models/Plane.ac': 'AC3Db',
    'Models/cabin.xml': '<PropertyList/>',
    'Models/Engines/engines.xml': `<PropertyList><path>engine.ac</path>
        <animation><type>spin</type><object-name>Fan</object-name><property>engines/engine/n1</property>
          <center><x-m>-1</x-m></center><axis><x>-1</x></axis></animation>
      </PropertyList>`,
    'Models/Engines/engine.ac': 'AC3Db',
  };
  const byName = (model, name) => model.instances.find(instance => instance.name === name);
  const select = (model, object) => model.animations.find(animation => animation.objects[0] === object);

  it('walks the set, discards what is not exterior and evaluates the variant options', () => {
    const exterior = assembleExterior('Plane-set.xml', repo(files));
    expect(exterior.aircraftDir).toBe('Plane');
    expect(exterior.modelRef).toBe('Aircraft/Plane/Models/Plane.xml');
    expect(exterior.discarded.map(({ ref, reason }) => [ref, reason])).toEqual([
      ['Aircraft/Plane/Models/Interior/interior.xml', 'path:Interior'],
      ['cabin.xml', 'usage:interior'],
      ['Aircraft/Plane/Models/Autopush/autopush.xml', 'path:Autopush'],
    ]);
    expect(byName(exterior, 'Engines')).toMatchObject({ kind: 'xml', visible: true, shown: true });
    expect(byName(exterior, 'EnginesIAE')).toMatchObject({ visible: false, shown: false });
    expect(byName(exterior, 'Beacon').kind).toBe('missing');
    expect(byName(exterior, 'Spot').kind).toBe('external');
    expect(select(exterior, 'Sharklet').visible).toBe(false);
    expect(select(exterior, 'Fence').visible).toBe(true);
    expect(select(exterior, 'GearDoor').visible).toBeNull();
    expect(select(exterior, 'Hidden').visible).toBe(false);
    expect(select(exterior, 'Near').visible).toBe(true);
    expect(select(exterior, 'Far').visible).toBe(false);
    expect(exterior.unknownProperties).toEqual(['/gear[0]/gear[0]/position-norm[0]']);
    expect(exterior.missing.map(item => [item.path, item.as])).toEqual([
      ['Systems/systems.xml', 'include'], ['Models/Lights/beacon.xml', 'model'],
    ]);
    expect(exterior.external.map(item => item.path)).toEqual([
      'Aircraft/Generic/Human/Include/walker-include.xml', 'Aircraft/Generic/spotlight.xml',
    ]);
    expect(exterior.acs.map(ac => ac.source)).toEqual(['Models/Plane.ac', 'Models/Engines/engine.ac', 'Models/Engines/engine.ac']);
    const engines = byName(exterior, 'Engines');
    close(transformPoint(exterior.acs.find(ac => ac.instance === engines.id).matrix, [0, 0, 0]), [0, 0, 0.5]);
  });

  it('lets a recipe set properties, through aliases, so that their conditions become known', () => {
    const exterior = assembleExterior('Plane-set.xml', repo(files), {
      properties: { '/options/model-options/sharklet': true, 'gear/gear/position-norm': 1 },
    });
    expect(select(exterior, 'Sharklet').visible).toBe(true);
    expect(select(exterior, 'Fence').visible).toBe(false);
    expect(select(exterior, 'GearDoor').visible).toBe(true);
    expect(exterior.unknownProperties).toEqual([]);
    const aliased = assembleExterior('Plane-set.xml', repo(files), { properties: { 'sim/multiplay/generic/int[12]': 1 } });
    expect(aliased.globals.getNode('options/model-options/sharklet').resolved).toBe(1);
    expect(select(aliased, 'Sharklet').visible).toBe(true);
  });

  it('keeps or drops sub-models by the recipe\'s rules', () => {
    const exterior = assembleExterior('Plane-set.xml', repo(files), { keep: [/Autopush/], drop: ['Engines/'] });
    expect(exterior.discarded.map(({ reason }) => reason)).toEqual(['path:Interior', 'usage:interior', 'drop:Engines/',
      'drop:Engines/']);
    expect(byName(exterior, 'Pushback').kind).toBe('missing');
  });
});

describe('discardReason', () => {
  it('finds the plan\'s words where a word of the path starts', () => {
    expect(discardReason('Models/Interior/x.xml')).toBe('path:Interior');
    expect(discardReason('Models/A320-interior.xml')).toBe('path:interior');
    expect(discardReason('Aircraft/A/Models/FlightDeck/fd.xml')).toBe('path:FlightDeck');
    expect(discardReason('Models/a320Cockpit.xml')).toBe('path:Cockpit');
    expect(discardReason('Models/VC/vc.xml')).toBe('path:VC');
    expect(discardReason('Models/Lights/LightCone.xml')).toBe('path:LightCone');
    expect(discardReason('Models/Effects/contrail.xml')).toBe('path:Effects');
    expect(discardReason('Aircraft/Generic/Human/Models/walker.xml')).toBe('path:Human');
  });

  it('leaves doors, windows and words that only contain a listed one', () => {
    for (const ref of ['Models/Fuselage/nosecones.xml', 'Models/Doors/CrewDoor.xml', 'Models/PaxDoors.xml',
      'Models/CabinWindows.xml', 'Models/Gear/Screw.xml', 'Models/Autopilot.xml', 'Aircraft/VC10/Models/VC10.xml',
      'Models/Wings/drainmast.xml', 'Models/Lights/beacon.xml', 'Models/Engines/a320.cfm.xml']) {
      expect(discardReason(ref), ref).toBeNull();
    }
    expect(discardReason('Models/Effects/beacon.xml', { keep: [/beacon/] })).toBeNull();
    expect(discardReason('Models/Foo.xml', { drop: ['Foo'] })).toBe('drop:Foo');
  });
});

describe('animationStacks', () => {
  const tree = [
    { index: 0, type: 'world', name: 'Blender_exporter', parent: -1 },
    { index: 1, type: 'poly', name: 'NoseLeg', parent: 0 },
    { index: 2, type: 'poly', name: 'NoseWheel', parent: 1 },
    { index: 3, type: 'poly', name: 'Door', parent: 0 },
    { index: 4, type: 'poly', name: 'Junk', parent: 0 },
  ];
  const files = {
    'Models/gear.xml': `<PropertyList>
      <path>gear.ac</path>
      <animation><type>rotate</type><object-name>NoseLeg</object-name><property>gear/position-norm</property></animation>
      <animation><type>rotate</type><object-name>NoseLeg</object-name><property>gear/steering-norm</property></animation>
      <animation><type>translate</type><object-name>NoseLeg</object-name><property>gear/compression-m</property></animation>
      <animation><type>spin</type><object-name>NoseWheel</object-name><property>gear/rollspeed-ms</property></animation>
      <animation><type>select</type><object-name>Junk</object-name></animation>
      <animation><name>DoorGroup</name><object-name>Door</object-name></animation>
      <animation><type>rotate</type><object-name>DoorGroup</object-name><property>gear/door</property></animation>
      <animation><type>alpha-test</type><object-name>Door</object-name></animation>
      <animation><type>rotate</type><object-name>Nothing</object-name></animation>
    </PropertyList>`,
    'Models/gear.ac': 'AC3Db',
  };

  it('stacks the animations of an object innermost first: the first declared wraps the others', () => {
    const model = loadModel('Models/gear.xml', repo(files));
    const stacks = animationStacks(model, () => tree);
    const object = name => stacks.objects.find(item => item.name === name);
    expect(object('NoseLeg')).toMatchObject({ path: 'NoseLeg', index: 1, stack: [2, 1, 0], frames: [0, 0, 0],
      removedBy: null });
    expect(object('NoseWheel')).toMatchObject({ path: 'NoseLeg/NoseWheel', stack: [3, 2, 1, 0] });
    expect(object('Door').stack).toEqual([5, 6]);
    expect(object('Junk')).toMatchObject({ stack: [], removedBy: 4 });
    expect(object('Blender_exporter').stack).toEqual([]);
    expect(stacks.animations[7]).toBeNull(); // alpha-test makes no group
    expect(stacks.animations[8]).toBeNull(); // nothing found
    expect(stacks.animations[6]).toMatchObject({ groups: 1, placedIn: [0] });
  });

  it('accepts object paths instead of AC3D objects', () => {
    const model = loadModel('Models/gear.xml', repo(files));
    const stacks = animationStacks(model, () => ['NoseLeg/NoseWheel', 'Door']);
    expect(stacks.objects.map(item => [item.path, item.stack])).toEqual([
      ['NoseLeg', [2, 1, 0]], ['NoseLeg/NoseWheel', [3, 2, 1, 0]], ['Door', [5, 6]],
    ]);
  });

  it('reads an animation\'s centre in the frame of the sub-model whose object it wraps', () => {
    const model = loadModel('Models/root.xml', repo({
      'Models/root.xml': `<PropertyList>
        <model><name>Light</name><path>light.ac</path><offsets><x-m>-5</x-m></offsets></model>
        <animation><type>rotate</type><object-name>Bulb</object-name><center><x-m>1</x-m></center><axis><z>1</z></axis>
        </animation>
        <animation><type>rotate</type><object-name>Light</object-name><center><x-m>1</x-m></center><axis><z>1</z></axis>
        </animation>
      </PropertyList>`,
      'Models/light.ac': 'AC3Db',
    }));
    const stacks = animationStacks(model, () => [{ index: 0, type: 'world', name: '', parent: -1 },
      { index: 1, type: 'poly', name: 'Bulb', parent: 0 }]);
    const bulb = stacks.objects.find(item => item.name === 'Bulb');
    expect(bulb.stack).toEqual([0, 1]);
    expect(bulb.frames).toEqual([1, 0]);
    close(model.animations[0].center, [0, -1, 0]); // as if in the root's frame
    close(placeAnimation(model, 0, bulb.frames[0]).center, [0, 4, 0]); // where SimGear turns it
    close(placeAnimation(model, model.animations[1], bulb.frames[1]).center, [0, -1, 0]);
    expect(stacks.instances[1].stack).toEqual([1]);
  });

  it('tells which objects of the exterior show, and why not', () => {
    const exterior = assembleExterior('A-set.xml', repo({
      'A-set.xml': `<PropertyList><sim><model><path>Aircraft/A/Models/a.xml</path></model></sim>
        <options><tips type="bool">false</tips></options></PropertyList>`,
      'Models/a.xml': `<PropertyList><path>a.ac</path>
        <animation><type>select</type><object-name>Tip</object-name><condition><property>options/tips</property>
        </condition></animation>
        <animation><type>select</type><object-name>Door</object-name><condition><property>gear/door</property>
        </condition></animation>
        <animation><type>select</type><object-name>Junk</object-name></animation>
      </PropertyList>`,
      'Models/a.ac': 'AC3Db',
    }));
    const states = objectStates(exterior, () => ['Body', 'Tip', 'Door', 'Junk']);
    expect(states.map(state => [state.path, state.visible])).toEqual([
      ['Body', true], ['Tip', false], ['Door', null], ['Junk', false],
    ]);
    expect(states[1].hiddenBy).toEqual(['animation 0: select']);
    expect(states[3].hiddenBy).toEqual(['animation 2: select without condition']);
  });
});

describe('resolveAxisObjects', () => {
  it('takes centre and axis from the last segment of an AC3D line, in the frame of the animation\'s XML', () => {
    const model = loadModel('Models/door.xml', repo({
      'Models/door.xml': `<PropertyList><path>door.ac</path>
        <animation><type>rotate</type><object-name>Door</object-name><property>doors/open</property></animation>
        <animation><type>translate</type><object-name>Slide</object-name><axis><object-name>Rail</object-name></axis>
        </animation>
        <animation><type>rotate</type><object-name>Flap</object-name><axis><x>1</x></axis></animation>
      </PropertyList>`,
      'Models/door.ac': 'AC3Db',
    }));
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const line = (name, vertices, world = identity) => ({ name, world, vertices: Float64Array.from(vertices),
      surfaces: [{ flags: 0x2, refs: Uint32Array.from([0, 1]) }] });
    const objects = [
      { name: 'Door', world: identity, vertices: new Float64Array(0), surfaces: [] },
      line('Door-axis', [-2, 1, 1, -2, 1, -1]),
      line('Rail', [0, 0, 0, -3, 0, 0], [1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 0, 0, 1]),
    ];
    expect(resolveAxisObjects(model, () => objects)).toBe(2);
    const [door, slide, flap] = model.animations;
    expect(door.axisFrom).toBe('object');
    expect(door.written.center).toEqual([-2, 0, 1]);
    close(door.center, [0, 2, 1]);
    close(door.axis, [1, 0, 0]);
    expect(slide.center).toBeNull();
    close(slide.axis, [0, 1, 0]); // AC3D −x is the nose
    expect(flap.axisFrom).toBeUndefined();
  });
});
