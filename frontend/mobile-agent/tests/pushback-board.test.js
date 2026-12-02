// CN-68: once the agent records the push-back, the board moves at once. «Próximo movimiento» stops counting down to
// the departure, the departure shows its actual time (ATD) from the push-back and the ground time stops there. The
// leg's own actual time from ELEVANT is the take-off on the runway (the push-back plus the taxi), so the push-back
// wins while it is recorded, as on the Service Order. A push-back still in the device's queue moves the board too.
const React = require('react');
const renderer = require('react-test-renderer');

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@elevant/api-client', () => ({
  FLIGHT_REPORT_MILESTONES: [
    { code: 'BLOCK_ON', phase: 'arrival', label: 'Bloqueo' },
    { code: 'BOARDING', phase: 'departure', label: 'Abordaje' },
    { code: 'PUSHBACK', phase: 'pushback', label: 'Push-back' },
  ],
}));

const {
  boardTurnaround,
  groundTimeMinutes,
  nextEvent,
  pushbackAt,
} = require('../src/features/assigned-operations/flight-status');
const { boardMilestones } = require('../src/features/assigned-operations/pushback-recorded');
const { OperationHero } = require('../src/components/operation-hero');

const OPERATION_ID = '70000000-0000-4000-8000-000000000068';
// The Copa run of 2 December: ATA 16:23, STD 16:48, push-back at 16:55 (PUJ, UTC−4).
const ATA = '2026-12-02T20:23:00.000Z';
const STD = '2026-12-02T20:48:00.000Z';
const PUSHBACK = '2026-12-02T20:55:00.000Z';
const TAKEOFF = '2026-12-02T21:00:00.000Z';
const NOW = Date.parse('2026-12-02T20:56:00.000Z');

const airports = { PTY: { iataCode: 'PTY', name: 'Tocumen' }, PUJ: { iataCode: 'PUJ', name: 'Punta Cana' } };
const leg = (flightNumber, origin, destination, times) => ({ flightNumber, origin: airports[origin],
  destination: airports[destination], estimatedAt: null, actualAt: null, ...times });

function operation({ milestones = [], departureActualAt = null } = {}) {
  return {
    operation: { id: OPERATION_ID, status: 'InProgress', plannedStartAt: ATA, plannedEndAt: null,
      actualStartAt: ATA, actualEndAt: null, passengersIn: 148, passengersOut: 155, mtowKg: 78000 },
    milestones,
    assignment: { id: '70000000-0000-4000-8000-000000000069', assignmentRole: 'primary', position: null,
      assignedAt: ATA },
    services: [],
    review: null,
    turnaround: {
      operationCode: 'PUJ-20261202-002', operationDate: '2026-12-02',
      station: { code: 'PUJ', name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo' },
      airline: { name: 'COPA AIRLINES', iataCode: 'CM', icaoCode: 'CMP' },
      arrival: leg('CM9001', 'PTY', 'PUJ', { scheduledAt: '2026-12-02T20:28:00.000Z', actualAt: ATA }),
      departure: leg('CM9002', 'PUJ', 'PTY', { scheduledAt: STD, actualAt: departureActualAt }),
      stand: null, aircraft: null,
    },
  };
}

const withPushback = [{ code: 'BLOCK_ON', actualAt: ATA }, { code: 'PUSHBACK', actualAt: PUSHBACK }];

describe('the board after the push-back', () => {
  test('before the push-back it still counts down to the departure', () => {
    expect(nextEvent(operation({ milestones: [{ code: 'BLOCK_ON', actualAt: ATA }] }), NOW))
      .toMatchObject({ text: 'Salida prevista hace 8 min' });
  });

  test('the push-back ends the countdown and becomes the departure’s actual time', () => {
    const recorded = operation({ milestones: withPushback });
    expect(nextEvent(recorded, NOW)).toBeNull();
    expect(pushbackAt(recorded.milestones)).toBe(PUSHBACK);
    expect(boardTurnaround(recorded).departure.actualAt).toBe(PUSHBACK);
    // The ground time stops at the push-back: 16:23 → 16:55.
    expect(groundTimeMinutes(boardTurnaround(recorded))).toBe(32);
    // ELEVANT's view is not changed.
    expect(recorded.turnaround.departure.actualAt).toBeNull();
  });

  test('the push-back wins over the take-off time ELEVANT stamps on the leg', () => {
    const departed = operation({ milestones: withPushback, departureActualAt: TAKEOFF });
    expect(boardTurnaround(departed).departure.actualAt).toBe(PUSHBACK);
    // Without a push-back the leg's time stays.
    expect(boardTurnaround(operation({ departureActualAt: TAKEOFF })).departure.actualAt).toBe(TAKEOFF);
  });

  test('a push-back still in the device’s queue counts with the time the agent recorded it', () => {
    const items = [
      { state: 'pending', command: { kind: 'milestone', operationId: OPERATION_ID.toUpperCase(), code: 'PUSHBACK',
        occurredAt: PUSHBACK } },
      { state: 'blocked', command: { kind: 'milestone', operationId: OPERATION_ID, code: 'BOARDING',
        occurredAt: ATA } },
      { state: 'pending', command: { kind: 'milestone', operationId: OPERATION_ID, code: 'BLOCK_ON',
        occurredAt: '2026-12-02T20:30:00.000Z' } },
    ];
    const milestones = boardMilestones([{ code: 'BLOCK_ON', actualAt: ATA }], items, OPERATION_ID);
    // ELEVANT's time wins for a code it has; a refused milestone is left out.
    expect(milestones).toEqual([{ code: 'BLOCK_ON', actualAt: ATA }, { code: 'PUSHBACK', actualAt: PUSHBACK }]);
  });

  test('a push-back ELEVANT confirmed keeps the board once it left the queue and before the next read', () => {
    // The queue is empty and ELEVANT's last read has no push-back yet: only the confirmed answer carries it.
    const confirmed = [{ code: 'BLOCK_ON', actualAt: ATA }, { code: 'PUSHBACK', actualAt: PUSHBACK }];
    const milestones = boardMilestones([{ code: 'BLOCK_ON', actualAt: ATA }], [], OPERATION_ID, confirmed);
    expect(milestones).toEqual([{ code: 'BLOCK_ON', actualAt: ATA }, { code: 'PUSHBACK', actualAt: PUSHBACK }]);
    const recorded = operation({ milestones });
    expect(nextEvent(recorded, NOW)).toBeNull();
    expect(boardTurnaround(recorded).departure.actualAt).toBe(PUSHBACK);
    // The confirmed time wins over the one of a queue entry still pending.
    const queued = [{ state: 'pending', command: { kind: 'milestone', operationId: OPERATION_ID, code: 'PUSHBACK',
      occurredAt: '2026-12-02T20:59:00.000Z' } }];
    expect(boardMilestones([], queued, OPERATION_ID, confirmed)).toContainEqual({ code: 'PUSHBACK', actualAt: PUSHBACK });
  });
});

describe('the hero', () => {
  const texts = tree => tree.root.findAll(node => node.type === 'Text' && typeof node.props.children === 'string')
    .map(node => node.props.children);

  async function render(milestones) {
    let tree;
    await renderer.act(async () => {
      tree = renderer.create(React.createElement(OperationHero, {
        operation: operation({ milestones }), now: NOW, checklist: 'submitted', requirements: [], started: true,
      }));
    });
    return tree;
  }

  test('shows the ATD, «Push-back registrado» and the ground time up to the push-back', async () => {
    const shown = texts(await render(withPushback));
    expect(shown).toContain('ATD 16:55');
    expect(shown).toContain('+7 min');
    expect(shown).toContain('Push-back registrado');
    expect(shown).toContain('32 min');
    expect(shown.some(text => /^Salida prevista hace|^Sale en/.test(text))).toBe(false);
  });

  test('before the push-back it shows the countdown and no ATD', async () => {
    const shown = texts(await render([{ code: 'BLOCK_ON', actualAt: ATA }]));
    expect(shown.some(text => text.startsWith('ATD'))).toBe(false);
    expect(shown).toContain('Salida prevista hace 8 min');
    expect(shown).toContain('25 min');
  });
});
