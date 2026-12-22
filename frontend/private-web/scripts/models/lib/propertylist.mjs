// FlightGear's PropertyList XML, read as data (plan «Modelos 3D v2», scripts/models/lib/fgxml.mjs): a small XML reader
// of our own (no dependencies) and the property tree that SimGear's readProperties (simgear/props/props_io.cxx) builds
// from it, with its rules:
//   - an element is the child (name, index) of its parent; the index is its `n` attribute or, without one, the count
//     of same-named siblings read so far in that element (counters start at 0 in every element, so the children of a
//     file merge, index by index, into the ones an `include` already put there);
//   - `include="file"` reads the file into the node first (into the root for <PropertyList include=…>), then the
//     element's own children; `omit-node="y"` moves the node's children up to its parent, after the parent's own;
//   - `alias="path"` links the node to another one (the path is relative to the node itself), read when it is used;
//   - `type` (bool, int, long, float, double, string; unspecified by default) sets how a leaf's text is stored;
//   - text is kept only for leaves; comments, processing instructions and the document type are skipped; CDATA is
//     text; the five XML entities and character references are decoded.
// Conditions (simgear/props/condition.cxx) are read into plain objects and evaluated with three values: true, false
// or null when a property they need is unknown. Nothing is executed: Nasal blocks are text like any other. Pure.

const XML_ENTITIES = Object.freeze({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });

/** Decode the five XML entities and character references; anything else is kept as written. */
export function decodeEntities(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][\w.-]*);/g, (whole, body) => {
    if (body[0] !== '#') return XML_ENTITIES[body] ?? whole;
    const code = body[1] === 'x' || body[1] === 'X'
      ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    const valid = Number.isInteger(code) && code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}

const latin1 = bytes => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
};

/**
 * The text of an XML file from its bytes, as expat reads it: UTF-8 unless the declaration names ISO-8859-1 (Latin-1)
 * or US-ASCII, UTF-16 with its byte-order mark, and without a byte-order mark. A string is returned as it is.
 */
export function decodeXml(input) {
  if (typeof input === 'string') return input.replace(/^﻿/, '');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  const head = latin1(bytes.subarray(0, 256)).trimStart();
  const encoding = /^<\?xml[^>]*?\bencoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  if (/^(iso[-_ ]?8859[-_ ]?1|latin[-_ ]?1|l1|us-ascii|ascii|windows-1252|cp1252)$/.test(encoding)) return latin1(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

/** A malformed XML text; `line` is where the reader stopped. */
export class XmlError extends Error {
  constructor(message, line) {
    super(`${message} (line ${line})`);
    this.name = 'XmlError';
    this.line = line;
  }
}

const NAME = /[A-Za-z_:][-\w.:]*/y;
const SPACE = /\s*/y;
const ATTRIBUTE = /([A-Za-z_:][-\w.:]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

/**
 * Read an XML text as events: `start(name, attributes, line)` with the attributes as [name, value] pairs in their
 * order, `text(text)` (any number of times, entities decoded) and `end(name)`. Line ends are normalised to \n.
 * Throws XmlError when the text is not well formed.
 */
export function readXml(source, { start, text, end }) {
  const xml = decodeXml(source).replace(/\r\n?/g, '\n');
  const length = xml.length;
  const open = [];
  let at = 0;
  let line = 1;
  let rooted = false;
  const move = to => {
    for (let k = at; k < to; k += 1) if (xml.charCodeAt(k) === 10) line += 1;
    at = to;
  };
  const fail = message => { throw new XmlError(message, line); };
  // A comment's text starts after «<!--» (XML 1.0 §2.5): «<!-->» opens one, as expat reads it (AS350's LightPack.xml).
  const skipPast = (token, what, from = at) => {
    const end = xml.indexOf(token, from);
    if (end < 0) fail(`unterminated ${what}`);
    move(end + token.length);
  };
  while (at < length) {
    const lt = xml.indexOf('<', at);
    const stop = lt < 0 ? length : lt;
    if (stop > at) {
      const raw = xml.slice(at, stop);
      if (open.length > 0) text?.(decodeEntities(raw));
      else if (raw.trim() !== '') fail('text outside the root element');
      move(stop);
      if (lt < 0) break;
    }
    if (xml.startsWith('<!--', at)) skipPast('-->', 'comment', at + 4);
    else if (xml.startsWith('<![CDATA[', at)) {
      const end = xml.indexOf(']]>', at + 9);
      if (end < 0) fail('unterminated CDATA section');
      if (open.length === 0) fail('CDATA outside the root element');
      text?.(xml.slice(at + 9, end));
      move(end + 3);
    } else if (xml.startsWith('<?', at)) skipPast('?>', 'processing instruction');
    else if (xml.startsWith('<!', at)) {
      // <!DOCTYPE …>, with its internal subset in brackets.
      let k = at + 2;
      let depth = 0;
      for (; k < length; k += 1) {
        const c = xml[k];
        if (c === '[') depth += 1;
        else if (c === ']') depth -= 1;
        else if (c === '>' && depth <= 0) break;
      }
      if (k >= length) fail('unterminated declaration');
      move(k + 1);
    } else if (xml.startsWith('</', at)) {
      NAME.lastIndex = at + 2;
      const name = NAME.exec(xml)?.[0];
      if (!name) fail('bad end tag');
      SPACE.lastIndex = NAME.lastIndex;
      SPACE.exec(xml);
      if (xml[SPACE.lastIndex] !== '>') fail(`bad end tag </${name}`);
      const expected = open.pop();
      if (expected !== name) fail(expected ? `</${name}> closes <${expected}>` : `</${name}> closes nothing`);
      move(SPACE.lastIndex + 1);
      end?.(name);
    } else {
      NAME.lastIndex = at + 1;
      const name = NAME.exec(xml)?.[0];
      if (!name) fail('bad start tag');
      let k = NAME.lastIndex;
      const attributes = [];
      let closed = false;
      for (;;) {
        SPACE.lastIndex = k;
        SPACE.exec(xml);
        k = SPACE.lastIndex;
        if (xml.startsWith('/>', k)) {
          closed = true;
          k += 2;
          break;
        }
        if (xml[k] === '>') {
          k += 1;
          break;
        }
        ATTRIBUTE.lastIndex = k;
        const match = ATTRIBUTE.exec(xml);
        if (!match) fail(`bad attribute in <${name}>`);
        if (attributes.some(([key]) => key === match[1])) fail(`attribute ${match[1]} twice in <${name}>`);
        attributes.push([match[1], decodeEntities((match[2] ?? match[3]).replace(/[\t\n]/g, ' '))]);
        k = ATTRIBUTE.lastIndex;
      }
      if (open.length === 0) {
        if (rooted) fail(`a second root element <${name}>`);
        rooted = true;
      }
      const tagLine = line;
      move(k);
      start?.(name, attributes, tagLine);
      if (closed) end?.(name);
      else open.push(name);
    }
  }
  if (open.length > 0) fail(`<${open.at(-1)}> is not closed`);
  if (!rooted) fail('no root element');
}

// ── Numbers as SimGear reads them ─────────────────────────────────────────────────────────────────────────────────

/** C's atoi: the leading integer of a text, 0 without one. */
export function atoi(text) {
  const match = /^\s*([+-]?\d+)/.exec(String(text));
  return match ? Number.parseInt(match[1], 10) : 0;
}

/** C's atof: the leading number of a text, 0 without one. */
export function atof(text) {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(String(text));
  return match ? Number.parseFloat(match[1]) : 0;
}

/** A number written as a whole number text (spaces allowed), or null. */
export function strictNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const text = String(value).trim();
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ? Number(text) : null;
}

/** SimGear's bool of a value: true, a non-zero number, or the text "true" or a non-zero leading integer. */
export function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (value === undefined || value === null) return false;
  return value === 'true' || atoi(value) !== 0;
}

// ── The property tree ─────────────────────────────────────────────────────────────────────────────────────────────

const PATH_PART = /^([^[\]]+)(?:\[(\d+)\])?$/;

/** One node of a property tree: a name, an index among its same-named siblings, children, and a value or an alias. */
export class PropNode {
  constructor(name = '', index = 0, parent = null) {
    this.name = name;
    this.index = index;
    this.parent = parent;
    /** In the order they were made (SimGear's getChild(i)). */
    this.children = [];
    /** string | number | boolean, or undefined when the node has no value. */
    this.value = undefined;
    /** SimGear's type of the value: "none", "unspecified", "string", "bool", "int", "long", "float", "double"… */
    this.type = 'none';
    /** The path this node is an alias of, relative to the node itself; null when it is not one. */
    this.alias = null;
    /** "file:line" of the element that last wrote it. */
    this.where = null;
  }

  get root() {
    let node = this;
    while (node.parent) node = node.parent;
    return node;
  }

  /** The child (name, index); made when `create` and missing. */
  getChild(name, index = 0, create = false) {
    const found = this.children.find(child => child.name === name && child.index === index);
    if (found || !create) return found ?? null;
    const child = new PropNode(name, index, this);
    this.children.push(child);
    return child;
  }

  /** The children named `name`, by index (SimGear's getChildren). */
  getChildren(name) {
    return this.children.filter(child => child.name === name).sort((a, b) => a.index - b.index);
  }

  removeChild(node) {
    const at = this.children.indexOf(node);
    if (at >= 0) this.children.splice(at, 1);
    node.parent = null;
  }

  /**
   * The node at a property path ("a/b[2]/c", "/root/…", "..", "."; an index defaults to 0), or null. Missing nodes
   * are made when `create`.
   */
  getNode(path, create = false) {
    const text = String(path).trim();
    let node = text.startsWith('/') ? this.root : this;
    for (const part of text.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') {
        node = node.parent;
        if (!node) return null;
        continue;
      }
      const match = PATH_PART.exec(part.trim());
      if (!match) return null;
      node = node.getChild(match[1], match[2] === undefined ? 0 : Number(match[2]), create);
      if (!node) return null;
    }
    return node;
  }

  /** The node an alias leads to (itself when it is no alias), or null when the chain is broken or loops. */
  target() {
    let node = this;
    const seen = new Set();
    while (node.alias !== null) {
      if (seen.has(node)) return null;
      seen.add(node);
      node = node.getNode(node.alias);
      if (!node) return null;
    }
    return node;
  }

  /** Whether the node (through its alias) has a value. */
  hasValue(path) {
    const node = path === undefined ? this : this.getNode(path);
    return Boolean(node) && node.target()?.value !== undefined;
  }

  clearValue() {
    this.value = undefined;
    this.type = 'none';
  }

  /** Store a leaf's text by its type, as SimGear's PropsVisitor::endElement does. */
  setText(text, type = 'unspecified') {
    if (type === 'bool') this.value = toBool(text);
    else if (type === 'int' || type === 'long') this.value = atoi(text);
    else if (type === 'float' || type === 'double') this.value = atof(text);
    else this.value = text;
    this.type = type;
  }

  /** Its value through the alias (undefined when none). */
  get resolved() {
    return this.target()?.value;
  }

  /** The value as text ("" without one). */
  getString() {
    const value = this.resolved;
    if (value === undefined) return '';
    return typeof value === 'string' ? value : String(value);
  }

  /** The value as a number (0 without one; text as atof). */
  getNumber() {
    const value = this.resolved;
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value === undefined ? 0 : atof(value);
  }

  /** The value as a bool. */
  getBool() {
    return toBool(this.resolved);
  }

  /** The text at a path, `fallback` when there is no such node. */
  string(path, fallback = '') {
    const node = this.getNode(path);
    return node ? node.getString() : fallback;
  }

  /** The number at a path, `fallback` when there is no such node (an empty element reads 0, as in SimGear). */
  number(path, fallback = 0) {
    const node = this.getNode(path);
    return node ? node.getNumber() : fallback;
  }

  /** The bool at a path, `fallback` when there is no such node. */
  bool(path, fallback = false) {
    const node = this.getNode(path);
    return node ? node.getBool() : fallback;
  }

  /**
   * A plain copy: a leaf gives its value (numeric text as a number), a node with children an object by child name
   * (an array when the name repeats, by index). Aliases are followed.
   */
  toJSON() {
    if (this.children.length === 0) {
      const value = this.resolved;
      if (typeof value !== 'string') return value ?? null;
      return strictNumber(value) ?? value;
    }
    const out = {};
    const names = [...new Set(this.children.map(child => child.name))];
    for (const name of names) {
      const group = this.getChildren(name).map(child => child.toJSON());
      out[name] = group.length === 1 ? group[0] : group;
    }
    return out;
  }
}

/**
 * Copy a node's value and children onto another node, merging children by name and index (SimGear's copyProperties).
 * An alias is copied as the value it reads; a destination alias receives the value at its target.
 */
export function copyProperties(source, destination) {
  const value = source.resolved;
  if (value !== undefined) {
    const into = destination.target() ?? destination;
    into.value = value;
    into.type = source.target()?.type ?? source.type;
  }
  for (const child of source.children) copyProperties(child, destination.getChild(child.name, child.index, true));
  return destination;
}

const flag = (value, line) => {
  if (value === 'y') return true;
  if (value === 'n') return false;
  throw new XmlError(`flag value "${value}" is not y or n`, line);
};

/**
 * Read a PropertyList file into a node (a new root by default), following its includes.
 * @param {string} file The file, as `io` names it.
 * @param {{ load(file: string): (string | Uint8Array), include(ref: string, from: string): (string | null) }} io
 *   `load` reads a file (and throws when it cannot); `include` resolves an `include` attribute written in `from` to
 *   a file `load` can read, or null when there is none (the caller records why; the include is then skipped).
 * @param {PropNode} [into]
 * @returns {PropNode}
 */
export function readPropertyList(file, io, into = new PropNode(), depth = 0) {
  if (depth > 32) throw new Error(`${file}: includes nested more than 32 deep`);
  const states = [];
  let data = '';
  const include = (ref, node) => {
    const target = io.include(ref, file);
    if (target !== null) readPropertyList(target, io, node, depth + 1);
  };
  readXml(io.load(file), {
    start(name, attributes, line) {
      const attribute = key => attributes.find(([k]) => k === key)?.[1];
      if (states.length === 0) {
        if (name !== 'PropertyList') throw new XmlError(`root element <${name}>, not <PropertyList>`, line);
        const ref = attribute('include');
        if (ref !== undefined) include(ref, into);
        states.push({ node: into, type: 'unspecified', omit: false, hasChildren: false, counters: new Map() });
        data = '';
        return;
      }
      const state = states.at(-1);
      state.hasChildren = true;
      const n = attribute('n');
      let index;
      if (n !== undefined) {
        index = atoi(n);
        state.counters.set(name, Math.max(state.counters.get(name) ?? 0, index + 1));
      } else {
        index = state.counters.get(name) ?? 0;
        state.counters.set(name, index + 1);
      }
      const node = state.node.getChild(name, index, true);
      node.where = `${file}:${line}`;
      let type = 'unspecified';
      let omit = false;
      for (const [key, value] of attributes) {
        if (key === 'alias') node.alias = value.trim();
        else if (key === 'include') include(value, node);
        else if (key === 'omit-node') omit = flag(value, line);
        else if (key === 'type') {
          type = value;
          node.clearValue();
        }
      }
      states.push({ node, type, omit, hasChildren: false, counters: new Map() });
      data = '';
    },
    text(chunk) {
      if (states.at(-1).node.children.length === 0) data += chunk;
    },
    end() {
      const state = states.pop();
      if (states.length === 0) return; // <PropertyList> itself
      if (!state.hasChildren && state.node.alias === null) state.node.setText(data, state.type);
      if (state.omit) {
        const parent = states.at(-1);
        for (const child of [...state.node.children]) {
          const index = parent.counters.get(child.name) ?? 0;
          parent.counters.set(child.name, index + 1);
          copyProperties(child, parent.node.getChild(child.name, index, true));
        }
        parent.node.removeChild(state.node);
      }
      data = '';
    },
  });
  return into;
}

/** Read a PropertyList from a text alone (no includes). */
export function parsePropertyList(text, file = '(text)') {
  return readPropertyList(file, {
    load: () => text,
    include: () => null,
  });
}

// ── Conditions ────────────────────────────────────────────────────────────────────────────────────────────────────

const COMPARISONS = new Set(['equals', 'not-equals', 'less-than', 'less-than-equals', 'greater-than',
  'greater-than-equals']);

/** An <expression> (SGExpression) as a plain tree: { op, property? , value?, args? }. */
export function readExpression(node) {
  if (!node) return null;
  if (node.name === 'property') return { op: 'property', property: node.getString().trim() };
  if (node.name === 'value') return { op: 'value', value: node.getNumber() };
  if (node.children.length === 0) return { op: node.name, value: node.hasValue() ? node.toJSON() : null };
  return { op: node.name, args: node.children.map(readExpression) };
}

function readOperand(node) {
  const name = node.name.replace(/^precision-/, '');
  if (name === 'property') return { property: node.getString().trim() };
  if (name === 'value') {
    const value = node.resolved;
    return { value: value === undefined ? '' : value };
  }
  if (name === 'expression') return { expression: readExpression(node.children[0]) };
  return { unsupported: node.name };
}

function readTerm(node) {
  const { name } = node;
  if (name === 'property') return { op: 'property', property: node.getString().trim() };
  if (name === 'not') {
    const term = node.children.map(readTerm).find(Boolean);
    return term ? { op: 'not', term } : null;
  }
  if (name === 'and' || name === 'or') return { op: name, terms: node.children.map(readTerm).filter(Boolean) };
  if (COMPARISONS.has(name)) {
    const [left, right, precision] = node.children;
    if (!left || !right) return { op: name, left: null, right: null };
    return { op: name, left: readOperand(left), right: readOperand(right),
      ...(precision ? { precision: readOperand(precision) } : {}) };
  }
  if (name === 'true' || name === 'false') return { op: name };
  if (name === 'expression') return { op: 'expression', expression: readExpression(node.children[0]) };
  return null; // SimGear ignores what it does not know
}

/**
 * A <condition> as a plain object (its children are AND-ed): { op: "and" | "or", terms }, { op: "not", term },
 * { op: "property", property }, { op: "equals" | "not-equals" | "less-than" | "less-than-equals" | "greater-than" |
 * "greater-than-equals", left, right, precision? } with operands { property } | { value } | { expression },
 * { op: "true" | "false" } or { op: "expression", expression }. Null without a node.
 */
export function readCondition(node) {
  if (!node) return null;
  const terms = node.children.map(readTerm).filter(Boolean);
  return terms.length === 1 ? terms[0] : { op: 'and', terms };
}

/** -1, 0 or 1: numbers when both read as numbers (with an optional precision), text otherwise. */
export function compareValues(a, b, precision) {
  const x = strictNumber(a);
  const y = strictNumber(b);
  if (x !== null && y !== null) {
    const p = precision === undefined ? null : strictNumber(precision);
    if (p !== null && Math.abs(x - y) < p) return 0;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const s = String(a);
  const t = String(b);
  return s < t ? -1 : s > t ? 1 : 0;
}

function operandValue(operand, lookup) {
  if ('property' in operand) return lookup(operand.property);
  if ('value' in operand) return operand.value;
  return undefined; // an expression or something SimGear would refuse: unknown here
}

/**
 * Evaluate a condition: true, false, or null when it depends on a property `lookup` does not know (lookup returns
 * undefined for those). Without a condition, true. An expression is unknown.
 * @param {object | null} condition
 * @param {(path: string) => (string | number | boolean | undefined)} lookup
 * @returns {boolean | null}
 */
export function evaluateCondition(condition, lookup) {
  if (!condition) return true;
  const { op } = condition;
  if (op === 'true') return true;
  if (op === 'false') return false;
  if (op === 'expression') return null;
  if (op === 'property') {
    const value = lookup(condition.property);
    return value === undefined ? null : toBool(value);
  }
  if (op === 'not') {
    const value = evaluateCondition(condition.term, lookup);
    return value === null ? null : !value;
  }
  if (op === 'and' || op === 'or') {
    let unknown = false;
    for (const term of condition.terms) {
      const value = evaluateCondition(term, lookup);
      if (value === (op === 'or')) return value;
      if (value === null) unknown = true;
    }
    return unknown ? null : op === 'and';
  }
  if (COMPARISONS.has(op)) {
    if (!condition.left || !condition.right) return false; // SimGear: an incomplete comparison always fails
    const a = operandValue(condition.left, lookup);
    const b = operandValue(condition.right, lookup);
    const p = condition.precision ? operandValue(condition.precision, lookup) : undefined;
    if (a === undefined || b === undefined || (condition.precision && p === undefined)) return null;
    const c = compareValues(a, b, p);
    if (op === 'equals') return c === 0;
    if (op === 'not-equals') return c !== 0;
    if (op === 'less-than') return c < 0;
    if (op === 'greater-than') return c > 0;
    if (op === 'less-than-equals') return c <= 0;
    return c >= 0;
  }
  return null;
}

/** The property paths a condition (or an expression) reads, in order, once each. */
export function conditionProperties(condition) {
  const out = new Set();
  const walk = item => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) {
      item.forEach(walk);
      return;
    }
    if (typeof item.property === 'string') out.add(item.property);
    for (const key of ['terms', 'term', 'left', 'right', 'precision', 'expression', 'args']) walk(item[key]);
  };
  walk(condition);
  return [...out];
}
