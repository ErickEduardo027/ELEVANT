// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  PropNode, XmlError, atof, atoi, compareValues, conditionProperties, decodeEntities, decodeXml, evaluateCondition,
  parsePropertyList, readCondition, readPropertyList, readXml,
} from './propertylist.mjs';

// An in-memory repository: includes resolve relative to the including file, like FlightGear's first try.
const repo = files => ({
  load(file) {
    if (!(file in files)) throw new Error(`${file} is not in the repository`);
    return files[file];
  },
  include(ref, from) {
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    const path = `${dir}${ref}`;
    return path in files ? path : null;
  },
});

describe('readXml', () => {
  it('skips comments, processing instructions and the document type, and reads CDATA and entities as text', () => {
    const events = [];
    readXml(`﻿<?xml\tversion="1.0" encoding="UTF-8"?>
<!DOCTYPE PropertyList [ <!ENTITY x "y"> ]>
<!-- a comment with <tags> -->
<PropertyList a='1 &amp; 2'>
  <x>&lt;a&gt; &#65;&#x42; &unknown;</x><!-- -->
  <nasal><![CDATA[ if (a < b) { print("<x>"); } ]]></nasal>
  <empty/>
</PropertyList>`, {
      start: (name, attributes) => events.push(['start', name, attributes]),
      text: text => (text.trim() ? events.push(['text', text]) : null),
      end: name => events.push(['end', name]),
    });
    expect(events).toEqual([
      ['start', 'PropertyList', [['a', '1 & 2']]],
      ['start', 'x', []], ['text', '<a> AB &unknown;'], ['end', 'x'],
      ['start', 'nasal', []], ['text', ' if (a < b) { print("<x>"); } '], ['end', 'nasal'],
      ['start', 'empty', []], ['end', 'empty'],
      ['end', 'PropertyList'],
    ]);
  });

  it('refuses text that is not well formed, telling the line', () => {
    expect(() => readXml('<a>\n<b></a>', {})).toThrow(XmlError);
    expect(() => readXml('<a>\n<b></a>', {})).toThrow(/line 2/);
    expect(() => readXml('<a></a><b/>', {})).toThrow(/second root/);
    expect(() => readXml('<a x="1" x="2"/>', {})).toThrow(/twice/);
    expect(() => readXml('<a><!-- open', {})).toThrow(/unterminated comment/);
  });

  it('reads a comment from after its «<!--», so «<!-->» opens one (FGMEMBERS/AS350 LightPack.xml)', () => {
    const events = [];
    readXml('<a><!--><b/><--><c/></a>', { start: name => events.push(name) });
    expect(events).toEqual(['a', 'c']);
  });

  it('decodes Latin-1 when the declaration says so, UTF-8 otherwise', () => {
    const latin = Uint8Array.from([...Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>'), 0xe9, ...Buffer.from('</a>')]);
    expect(decodeXml(latin)).toContain('<a>é</a>');
    expect(decodeXml(new TextEncoder().encode('<a>é</a>'))).toBe('<a>é</a>');
    expect(decodeEntities('&quot;&apos;&#0;&#xD800;')).toBe('"\'&#0;&#xD800;'.replace('&#0;', '\u0000'));
  });
});

describe('numbers as SimGear reads them', () => {
  it('reads the leading number like atoi and atof', () => {
    expect(atoi('12abc')).toBe(12);
    expect(atoi(' -3.9')).toBe(-3);
    expect(atoi('x')).toBe(0);
    expect(atof('1.5e2m')).toBe(150);
    expect(atof('.5')).toBe(0.5);
    expect(atof('')).toBe(0);
  });

  it('compares numbers as numbers and anything else as text', () => {
    expect(compareValues('10', 9)).toBe(1);
    expect(compareValues('abc', 'abd')).toBe(-1);
    expect(compareValues(1.0001, 1, 0.01)).toBe(0);
    expect(compareValues(true, 1)).toBe(0);
  });
});

describe('readPropertyList', () => {
  it('numbers same-named children, honours n= and keeps counting after it', () => {
    const root = parsePropertyList(`<PropertyList>
      <a>p</a><a n="5">q</a><a>r</a>
      <b n="2">x</b><b n="0">y</b><b>z</b>
    </PropertyList>`);
    expect(root.getChildren('a').map(node => [node.index, node.getString()])).toEqual([[0, 'p'], [5, 'q'], [6, 'r']]);
    expect(root.getChildren('b').map(node => [node.index, node.getString()])).toEqual([[0, 'y'], [2, 'x'], [3, 'z']]);
    expect(root.string('a[5]')).toBe('q');
  });

  it('reads a root include first and merges the file\'s own children into it index by index', () => {
    const root = readPropertyList('Models/main.xml', repo({
      'Models/base.xml': `<PropertyList>
        <animation><type>rotate</type><property>/a</property></animation>
        <animation><type>spin</type></animation>
        <x>1</x><kept>yes</kept>
      </PropertyList>`,
      'Models/main.xml': `<PropertyList include="base.xml">
        <animation><object-name>Wheel</object-name></animation>
        <x>2</x>
      </PropertyList>`,
    }));
    const animations = root.getChildren('animation');
    expect(animations).toHaveLength(2);
    expect(animations[0].toJSON()).toEqual({ type: 'rotate', property: '/a', 'object-name': 'Wheel' });
    expect(animations[1].string('type')).toBe('spin');
    expect(root.number('x')).toBe(2);
    expect(root.string('kept')).toBe('yes');
  });

  it('reads an element include into the element, then the element\'s own children', () => {
    const root = readPropertyList('main.xml', repo({
      'params.xml': '<PropertyList><a>1</a><b>1</b></PropertyList>',
      'main.xml': '<PropertyList><params include="params.xml"><b>2</b><c>3</c></params><gone include="nope.xml"/></PropertyList>',
    }));
    expect(root.getNode('params').toJSON()).toEqual({ a: 1, b: 2, c: 3 });
    expect(root.getNode('gone')).not.toBeNull();
  });

  it('moves an omit-node element\'s children into its parent after the parent\'s own', () => {
    const root = readPropertyList('main.xml', repo({
      'common.xml': `<PropertyList>
        <animation><type>spin</type></animation><animation><type>select</type></animation><path>x.ac</path>
      </PropertyList>`,
      'main.xml': `<PropertyList>
        <animation><type>rotate</type></animation>
        <main include="common.xml" omit-node="y"/>
        <animation><type>translate</type></animation>
      </PropertyList>`,
    }));
    expect(root.getChild('main')).toBeNull();
    expect(root.getChildren('animation').map(node => node.string('type'))).toEqual(['rotate', 'spin', 'select', 'translate']);
    expect(root.string('path')).toBe('x.ac');
    expect(() => parsePropertyList('<PropertyList><a omit-node="yes"/></PropertyList>')).toThrow(/not y or n/);
  });

  it('follows aliases, relative to the node, when they are read', () => {
    const root = parsePropertyList(`<PropertyList>
      <options><sharklet type="bool">1</sharklet></options>
      <sim><multiplay><generic><int n="12" alias="/options/sharklet"/></generic></multiplay></sim>
      <engine><params><n1>42</n1></params><settings><speed alias="../../params/n1"/></settings></engine>
      <loop alias="/loop"/>
    </PropertyList>`);
    expect(root.getNode('sim/multiplay/generic/int[12]').getBool()).toBe(true);
    expect(root.getNode('/engine/settings/speed').getNumber()).toBe(42);
    root.getNode('engine/params/n1').value = '43';
    expect(root.number('engine/settings/speed')).toBe(43);
    expect(root.getNode('loop').target()).toBeNull();
    expect(root.getNode('loop').hasValue()).toBe(false);
  });

  it('stores a leaf by its type and keeps text only for leaves', () => {
    const root = parsePropertyList(`<PropertyList>
      <b type="bool">true</b><c type="bool">0</c><i type="int">12.7abc</i><d type="double">2.5e1</d>
      <s type="string"> 007 </s><u>  padded  </u>
      <parent>lost text<child>1</child>more lost text</parent>
    </PropertyList>`);
    expect(root.getNode('b').resolved).toBe(true);
    expect(root.getNode('c').resolved).toBe(false);
    expect(root.getNode('i').resolved).toBe(12);
    expect(root.getNode('d').resolved).toBe(25);
    expect(root.string('s')).toBe(' 007 ');
    expect(root.string('u')).toBe('  padded  ');
    expect(root.getNode('parent').hasValue()).toBe(false);
    expect(root.getNode('parent').toJSON()).toEqual({ child: 1 });
  });

  it('refuses a root other than PropertyList and includes nested without end', () => {
    expect(() => parsePropertyList('<Other/>')).toThrow(/not <PropertyList>/);
    expect(() => readPropertyList('a.xml', repo({ 'a.xml': '<PropertyList include="a.xml"/>' }))).toThrow(/32 deep/);
  });

  it('walks paths with indices, "..", and makes nodes on request', () => {
    const root = new PropNode();
    root.getNode('a/b[2]/c', true).setText('7', 'int');
    expect(root.number('/a/b[2]/c')).toBe(7);
    expect(root.getNode('a/b[2]/c/../../b[2]/c').getNumber()).toBe(7);
    expect(root.getNode('a/b[1]')).toBeNull();
    expect(root.number('missing', -1)).toBe(-1);
  });
});

describe('conditions', () => {
  const tree = parsePropertyList(`<PropertyList>
    <options><sharklet type="bool">true</sharklet><engine>cfm</engine><count>3</count></options>
  </PropertyList>`);
  const lookup = path => {
    const node = tree.getNode(path);
    return node && node.hasValue() ? node.resolved : undefined;
  };
  const condition = xml => readCondition(parsePropertyList(`<PropertyList><condition>${xml}</condition></PropertyList>`)
    .getChild('condition'));

  it('reads and evaluates properties, not, and, or and comparisons', () => {
    expect(evaluateCondition(condition('<property>options/sharklet</property>'), lookup)).toBe(true);
    expect(evaluateCondition(condition('<not><property>options/sharklet</property></not>'), lookup)).toBe(false);
    expect(evaluateCondition(condition(`<equals><property>options/engine</property><value>cfm</value></equals>`), lookup))
      .toBe(true);
    expect(evaluateCondition(condition(`<greater-than><property>options/count</property><value>2.5</value></greater-than>`),
      lookup)).toBe(true);
    expect(evaluateCondition(condition(`<less-than-equals><property>options/count</property><value>2</value>
      </less-than-equals>`), lookup)).toBe(false);
    expect(evaluateCondition(condition(`<or><property>options/missing</property><property>options/sharklet</property></or>`),
      lookup)).toBe(true);
  });

  it('ANDs the children of <condition> and says null when a property it needs is unknown', () => {
    expect(evaluateCondition(condition('<property>options/sharklet</property><property>gear/down</property>'), lookup))
      .toBeNull();
    expect(evaluateCondition(condition('<not><property>options/sharklet</property></not><property>gear/down</property>'),
      lookup)).toBe(false);
    expect(evaluateCondition(condition('<equals><property>gear/down</property></equals>'), lookup)).toBe(false);
    expect(evaluateCondition(condition('<expression><sum><value>1</value></sum></expression>'), lookup)).toBeNull();
    expect(evaluateCondition(null, lookup)).toBe(true);
  });

  it('lists the properties a condition reads', () => {
    expect(conditionProperties(condition(`<property>a</property><or><equals><property>b</property><value>1</value>
      </equals><not><property>a</property></not></or>`))).toEqual(['a', 'b']);
  });
});
