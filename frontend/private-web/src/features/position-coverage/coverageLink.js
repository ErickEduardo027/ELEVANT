// The address of «Cobertura de posiciones» with what it opens on (10 de diciembre de 2026): `?date=` (the station's
// day, yyyy-mm-dd), `?terminal=` (a terminal's code, as master data writes it) and `?agent=` (the agent the form starts
// with). The console's «Nadie cubre posiciones hoy» and Planificación's «Asignar mentor en Cobertura de posiciones»
// write it, and CoverageRoute reads it. A value the screen cannot use is left out, so the screen opens as it always did:
// today at the station, terminal A, nobody chosen.

export const COVERAGE_PATH = '/admin-occ/position-coverage';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// MasterDataRules.TerminalCode: 1 to 16 letters, digits or hyphens, upper case («A», «FBO»).
const TERMINAL = /^[A-Z0-9](?:[A-Z0-9-]{0,14}[A-Z0-9])?$/;
// An agent's id as the API writes it (a UUID); the screen only compares it with the board's.
const AGENT = /^[0-9A-Za-z-]{1,64}$/;

/** Whether `value` is a day of the calendar written yyyy-mm-dd («2026-02-30» is not). */
export function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE.test(value) || value.startsWith('0000-')) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const terminalOf = value => {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return TERMINAL.test(code) ? code : '';
};
const agentOf = value => {
  const id = typeof value === 'string' ? value.trim() : '';
  return AGENT.test(id) ? id : '';
};

/**
 * The link to «Cobertura de posiciones» for a day, a terminal and an agent, each optional: only what the screen can
 * use is written, «/admin-occ/position-coverage?date=2026-12-10&terminal=A&agent=…».
 */
export function coverageHref({ date, terminal, agentId } = {}) {
  const query = new URLSearchParams();
  if (isCalendarDate(date)) query.set('date', date);
  const code = terminalOf(terminal);
  if (code) query.set('terminal', code);
  const agent = agentOf(agentId);
  if (agent) query.set('agent', agent);
  const text = query.toString();
  return text ? `${COVERAGE_PATH}?${text}` : COVERAGE_PATH;
}

/**
 * What a link asks the screen to open on, from the page's search parameters (useSearchParams): `{ date, terminal,
 * agentId }`, each '' when the link does not say it or says something the screen cannot use.
 */
export function readCoverageLink(searchParams) {
  const get = key => (typeof searchParams?.get === 'function' ? searchParams.get(key) : null);
  const date = get('date');
  return { date: isCalendarDate(date) ? date : '', terminal: terminalOf(get('terminal')), agentId: agentOf(get('agent')) };
}
