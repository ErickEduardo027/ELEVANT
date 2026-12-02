// N10 and N9 (D-N10, D-N9): the tablet writes a turnaround's route as the stops the aircraft makes, in order, with the
// station where the agent works between them («BWI → PUJ → BWI»), and the assignment's role in Spanish.
// N13 (D-N13): a service change ELEVANT confirmed reads as one natural sentence with the tapped time at the station.
const {
  assignmentRoleLabel,
  operationDisplayStatus,
  operationRouteDescription,
  operationRouteStops,
  serviceChangeSentence,
} = require('../src/features/assigned-operations/presentation');
const { deviceDisplayStatus } = require('../src/features/assigned-operations/device-display-status');

const airports = {
  BWI: { id: '72000000-0000-4000-8000-000000000001', iataCode: 'BWI', icaoCode: 'KBWI',
    name: 'Baltimore/Washington International' },
  PUJ: { id: '72000000-0000-4000-8000-000000000002', iataCode: 'PUJ', icaoCode: 'MDPC', name: 'Punta Cana' },
  MIA: { id: '72000000-0000-4000-8000-000000000003', iataCode: 'MIA', icaoCode: 'KMIA', name: 'Miami International' },
};

function leg(flightNumber, origin, destination) {
  return { id: '71000000-0000-4000-8000-000000000001', flightNumber, origin: airports[origin],
    destination: airports[destination], scheduledAt: '2026-11-16T23:30:00.000Z', estimatedAt: null, actualAt: null };
}

function operation({ arrival = null, departure = null } = {}) {
  return {
    operation: { id: '70000000-0000-4000-8000-000000000001', status: 'Assigned', plannedStartAt: null,
      plannedEndAt: null, actualStartAt: null, actualEndAt: null },
    assignment: { id: '70000000-0000-4000-8000-000000000002', agentId: '70000000-0000-4000-8000-000000000003',
      assignmentRole: 'primary', position: null, assignedAt: '2026-11-16T12:00:00.000Z' },
    services: [],
    review: null,
    milestones: [],
    turnaround: {
      id: '70000000-0000-4000-8000-000000000004', operationCode: 'EV-001', operationDate: '2026-11-16',
      status: 'Planned',
      station: { id: '20000000-0000-4000-8000-000000000003', code: 'PUJ', name: 'Punta Cana',
        ianaTimeZone: 'America/Santo_Domingo' },
      airline: { id: '20000000-0000-4000-8000-000000000004', iataCode: 'WN', icaoCode: 'SWA', name: 'Southwest' },
      aircraft: null, stand: null, arrival, departure,
    },
  };
}

const turnaround = operation({ arrival: leg('WN9001', 'BWI', 'PUJ'), departure: leg('WN9002', 'PUJ', 'BWI') });
const onward = operation({ arrival: leg('WN9001', 'BWI', 'PUJ'), departure: leg('WN9002', 'PUJ', 'MIA') });
const arrivalOnly = operation({ arrival: leg('WN9001', 'BWI', 'PUJ') });
const departureOnly = operation({ departure: leg('WN9002', 'PUJ', 'MIA') });
const withoutFlights = operation();

describe('the route as the aircraft flies it (N10, D-N10)', () => {
  test('a turnaround reads where the aircraft comes from, the station and where it goes next', () => {
    // «BWI ✈ BWI» hid the station where the agent works.
    expect(operationRouteStops(turnaround)).toEqual([
      { code: 'BWI', kind: 'origin' },
      { code: 'PUJ', kind: 'station' },
      { code: 'BWI', kind: 'destination' },
    ]);
  });

  test('the next destination is the departure’s, not the arrival’s origin', () => {
    expect(operationRouteStops(onward).map(stop => stop.code)).toEqual(['BWI', 'PUJ', 'MIA']);
  });

  test('a missing leg is left out instead of putting the station in its place', () => {
    expect(operationRouteStops(arrivalOnly)).toEqual([
      { code: 'BWI', kind: 'origin' },
      { code: 'PUJ', kind: 'station' },
    ]);
    expect(operationRouteStops(departureOnly)).toEqual([
      { code: 'PUJ', kind: 'station' },
      { code: 'MIA', kind: 'destination' },
    ]);
    expect(operationRouteStops(withoutFlights)).toEqual([{ code: 'PUJ', kind: 'station' }]);
  });

  test('the spoken route says where the aircraft arrives from and where it leaves for', () => {
    expect(operationRouteDescription(turnaround)).toBe('llega de BWI a PUJ y sale hacia BWI');
    expect(operationRouteDescription(onward)).toBe('llega de BWI a PUJ y sale hacia MIA');
    expect(operationRouteDescription(arrivalOnly)).toBe('llega de BWI a PUJ');
    expect(operationRouteDescription(departureOnly)).toBe('sale de PUJ hacia MIA');
    expect(operationRouteDescription(withoutFlights)).toBe('estación PUJ, ruta por confirmar');
  });
});

describe('the assignment role in Spanish (N9, D-N9)', () => {
  test('the primary agent reads «Agente principal» whatever the casing', () => {
    expect(['primary', 'Primary', 'PRIMARY'].map(assignmentRoleLabel))
      .toEqual(['Agente principal', 'Agente principal', 'Agente principal']);
  });

  test('a role this version does not know is not shown, never as its code', () => {
    expect(assignmentRoleLabel('RampAgent')).toBeNull();
    expect(assignmentRoleLabel('')).toBeNull();
    expect(assignmentRoleLabel('constructor')).toBeNull();
    expect(assignmentRoleLabel('toString')).toBeNull();
    expect(assignmentRoleLabel('__proto__')).toBeNull();
  });
});

describe('a confirmed service change in one natural sentence (N13, D-N13)', () => {
  const PUJ = 'America/Santo_Domingo';
  // 23:59 UTC is 19:59 at Punta Cana.
  const AT = '2026-11-16T23:59:00.000Z';

  test.each([
    ['InProgress', false, 'Aire acondicionado en ejecución desde las 19:59.'],
    ['Completed', false, 'Aire acondicionado: completado a las 19:59.'],
    ['NotPerformed', false, 'Aire acondicionado: no realizado, registrado a las 19:59.'],
    ['Exception', false, 'Aire acondicionado: excepción registrada a las 19:59.'],
    ['InProgress', true, 'Aire acondicionado: corrección abierta a las 19:59. Registra el nuevo resultado.'],
  ])('%s (reopened: %s) reads «%s»', (status, reopened, sentence) => {
    expect(serviceChangeSentence('Aire acondicionado', status, AT, PUJ, reopened)).toBe(sentence);
  });

  test('the time is the station’s, on a 24-hour clock, and one o’clock takes «la»', () => {
    expect(serviceChangeSentence('Equipaje', 'InProgress', '2026-10-05T14:05:00.000Z', PUJ))
      .toBe('Equipaje en ejecución desde las 10:05.');
    expect(serviceChangeSentence('Equipaje', 'Completed', '2026-10-05T05:20:00.000Z', PUJ))
      .toBe('Equipaje: completado a la 01:20.');
    expect(serviceChangeSentence('Equipaje', 'InProgress', '2026-10-05T04:00:00.000Z', PUJ))
      .toBe('Equipaje en ejecución desde las 00:00.');
  });

  test('without a readable time the sentence leaves the time out, never «las —»', () => {
    expect(serviceChangeSentence('Equipaje', 'InProgress', undefined, PUJ)).toBe('Equipaje en ejecución.');
    expect(serviceChangeSentence('Equipaje', 'Completed', 'not a time', PUJ)).toBe('Equipaje: completado.');
    expect(serviceChangeSentence('Equipaje', 'InProgress', null, PUJ, true))
      .toBe('Equipaje: corrección abierta. Registra el nuevo resultado.');
  });
});

// CN-46: «Iniciar operación» does not put the aircraft on the stand. Until the chocks the started operation reads
// «Preparando», with what it waits for; from the «Bloqueo» or any milestone on it is «En atención».
describe('the started operation reads «Preparando» until the chocks (CN-46)', () => {
  const started = (legs, milestones = []) => {
    const item = operation(legs);
    return { ...item, operation: { ...item.operation, status: 'InProgress' }, milestones };
  };
  const arrival = (times = {}) => ({ ...leg('UA1512', 'BWI', 'PUJ'), ...times });

  test('an arrival with only its schedule is «Preparando · por llegar»', () => {
    expect(operationDisplayStatus(started({ arrival: arrival() })))
      .toEqual({ label: 'Preparando · por llegar', tone: 'blue', preparing: true });
  });

  test('an arrival with an estimate is «Preparando · avión en ruta»', () => {
    expect(operationDisplayStatus(started({ arrival: arrival({ estimatedAt: '2026-11-16T23:40:00.000Z' }) })).label)
      .toBe('Preparando · avión en ruta');
  });

  test('a landed aircraft without the «Bloqueo» is «Preparando · esperando calzos»', () => {
    const item = started({ arrival: arrival({ actualAt: '2026-11-16T23:35:00.000Z' }) });
    expect(operationDisplayStatus(item)).toEqual({ label: 'Preparando · esperando calzos', tone: 'blue', preparing: true });
  });

  test('from the «Bloqueo» or any other milestone it is «En atención»', () => {
    const landed = { arrival: arrival({ actualAt: '2026-11-16T23:35:00.000Z' }) };
    expect(operationDisplayStatus(started(landed, [{ code: 'BLOCK_ON' }])))
      .toEqual({ label: 'En atención', tone: 'orange', preparing: false });
    expect(operationDisplayStatus(started({ arrival: arrival() }, [{ code: 'WALKAROUND_START' }])).label).toBe('En atención');
  });

  test('an operation that only departs is «En atención» from its start', () => {
    expect(operationDisplayStatus(started({ departure: leg('UA1513', 'PUJ', 'BWI') })).label).toBe('En atención');
  });

  test('every other status keeps its own label and tone, whatever the flight', () => {
    const item = started({ arrival: arrival() });
    for (const [status, label, tone] of [
      ['Assigned', 'Asignada', 'blue'], ['PendingReview', 'Pendiente de revisión', 'orange'],
      ['Returned', 'Devuelta', 'red'], ['Approved', 'Aprobada', 'green'],
    ]) {
      expect(operationDisplayStatus({ ...item, operation: { ...item.operation, status } }))
        .toEqual({ label, tone, preparing: false });
    }
  });
});

// CN-46: the «Bloqueo» the agent just recorded ends «Preparando» at once, whether it still waits in the device's queue
// or ELEVANT confirmed it before the next read of the operation; a refused one or another operation's does not.
describe('a milestone recorded on the device ends «Preparando» at once (CN-46)', () => {
  const landed = () => {
    const item = operation({ arrival: { ...leg('UA1512', 'BWI', 'PUJ'), actualAt: '2026-11-16T23:35:00.000Z' } });
    return { ...item, operation: { ...item.operation, status: 'InProgress' }, milestones: [] };
  };
  const milestone = (operationId, state = 'pending') => ({
    idempotencyKey: `key-${operationId}-${state}`, state, attempts: 0, createdAt: '2026-11-16T23:40:00.000Z',
    command: { kind: 'milestone', operationId, code: 'BLOCK_ON', occurredAt: '2026-11-16T23:40:00.000Z' },
  });

  test('a «Bloqueo» waiting in the queue reads «En atención»', () => {
    const item = landed();
    expect(deviceDisplayStatus(item, { items: [milestone(item.operation.id.toUpperCase())], confirmed: {} }))
      .toEqual({ label: 'En atención', tone: 'orange', preparing: false });
  });

  test('a «Bloqueo» ELEVANT confirmed before the next read reads «En atención»', () => {
    const item = landed();
    const confirmed = { [item.operation.id]: { milestones: [{ code: 'BLOCK_ON' }] } };
    expect(deviceDisplayStatus(item, { items: [], confirmed }).label).toBe('En atención');
  });

  test('a refused «Bloqueo» or one of another operation keeps «Preparando · esperando calzos»', () => {
    const item = landed();
    const other = '70000000-0000-4000-8000-000000000999';
    expect(deviceDisplayStatus(item, { items: [milestone(item.operation.id, 'blocked'), milestone(other)],
      confirmed: { [other]: { milestones: [{ code: 'BLOCK_ON' }] } } }).label).toBe('Preparando · esperando calzos');
  });
});
