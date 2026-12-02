// N11 (D-N11, D-S6): the start screen writes its times like the rest of the tablet, on a 24-hour clock and in the
// station's local time: the saved copy's «última actualización» and the windows of «Mis posiciones de hoy». The zone
// comes from the operations the tablet already has; a station it knows no zone for uses AVIAM's calendar.
const React = require('react');
const renderer = require('react-test-renderer');

const mockGetAssigned = jest.fn();
const mockGetOwnCoverage = jest.fn();

jest.mock('@elevant/api-client', () => ({ ElevantApiError: class ElevantApiError extends Error {} }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null), setItem: jest.fn(async () => {}), removeItem: jest.fn(async () => {}),
}));
jest.mock('../src/config/elevant-api', () => ({
  createMobileAgentApiClient: jest.fn(),
  isMobileAgentNetworkError: jest.fn(() => false),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useFocusEffect: callback => require('react').useEffect(callback, [callback]),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: Object.assign(() => null, { glyphMap: {} }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('../src/services/mobile-change-feed', () => ({ subscribeMobileChanges: () => () => {} }));
jest.mock('../src/services/assigned-operations', () => ({
  getAssignedOperations: (...args) => mockGetAssigned(...args),
}));
jest.mock('../src/services/ramp-coverage', () => ({ getOwnCoverage: (...args) => mockGetOwnCoverage(...args) }));
jest.mock('../src/services/mobile-auth', () => ({
  getMobileSession: jest.fn(async () => ({ actor: {
    accountId: '10000000-0000-4000-8000-000000000001', email: 'ramp.agent@dev.elevant.test', displayName: 'Agente de prueba',
    stationScopes: [{ stationId: '20000000-0000-4000-8000-000000000001', stationCode: 'JFK' }],
  } })),
  logoutMobileAgent: jest.fn(),
  readUnsentRecords: jest.fn(async () => null),
  MobileServiceError: jest.requireActual('../src/services/mobile-service-error').MobileServiceError,
}));
jest.mock('../src/utils/app-exit', () => ({ exitApplication: jest.fn() }));
jest.mock('../src/utils/session-navigation', () => ({ resetToLogin: jest.fn() }));
jest.mock('../src/app/flight/[id]', () => ({ OperationDetail: () => null }));
// The header's sync state has its own test (connection-badge.test.js).
jest.mock('../src/components/flight-report/connection-badge', () => ({ ConnectionBadge: () => null }));

const HomeScreen = require('../src/app/home').default;

// A station outside the Dominican Republic: New York is UTC−5 in November, the device is not.
function operation() {
  return {
    operation: { id: '70000000-0000-4000-8000-000000000001', status: 'Assigned', plannedStartAt: '2026-11-17T00:46:00Z',
      plannedEndAt: null, actualStartAt: null, actualEndAt: null },
    assignment: { id: '70000000-0000-4000-8000-000000000002', assignmentRole: 'primary', position: null,
      assignedAt: '2026-11-16T12:00:00Z' },
    services: [],
    review: null,
    turnaround: { operationCode: 'EV-001', operationDate: '2026-11-16',
      station: { code: 'JFK', name: 'John F. Kennedy', ianaTimeZone: 'America/New_York' },
      airline: { name: 'ELEVANT Demo Airlines' }, arrival: null, departure: null, stand: null, aircraft: null },
  };
}

function coverage(id, stationCode) {
  return { id, stationCode, terminalCode: 'T4', stands: ['B21'], startsAt: '2026-11-16T23:00:00Z',
    endsAt: '2026-11-17T07:00:00Z', partner: null, vehicleCode: null, isReinforcement: false };
}

function screenText(tree) {
  const collect = node => node == null ? [] : typeof node === 'string' ? [node]
    : Array.isArray(node) ? node.flatMap(collect) : collect(node.children);
  return collect(tree.toJSON()).join('');
}

async function render() {
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(HomeScreen)); });
  return tree;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAssigned.mockResolvedValue({ source: 'cache', updatedAt: '2026-11-17T00:46:00.000Z', operations: [operation()] });
  mockGetOwnCoverage.mockResolvedValue({ coverages: [coverage('c1', 'JFK')] });
});

test('the saved copy says when it was updated in the station’s time, on a 24-hour clock', async () => {
  const tree = await render();
  expect(screenText(tree)).toMatch(/Sin conexión · última actualización 16 nov\.?,? 19:46/);
  expect(screenText(tree)).not.toMatch(/[ap]\.\s?m\./);
  await renderer.act(async () => tree.unmount());
});

test('«Mis posiciones de hoy» shows each window in its station’s time', async () => {
  mockGetOwnCoverage.mockResolvedValue({ coverages: [coverage('c1', 'JFK'), coverage('c2', 'SDQ')] });
  const tree = await render();
  const text = screenText(tree);
  // JFK: 18:00 to 02:00 in New York. SDQ: no operation names its zone, so AVIAM's calendar (UTC−4).
  expect(text).toContain('Terminal T4 · 18:00–02:00');
  expect(text).toContain('Terminal T4 · 19:00–03:00');
  await renderer.act(async () => tree.unmount());
});

// CN-46: a started operation whose aircraft has not reached the stand counts as «Preparando», not «En atención»; the
// «Preparando» tile shows only while one is.
test('the summary counts a started operation before the chocks as «Preparando» (CN-46)', async () => {
  const arrival = { flightNumber: 'EV101', origin: { iataCode: 'BWI' }, destination: { iataCode: 'JFK' },
    scheduledAt: '2026-11-17T00:30:00Z', estimatedAt: '2026-11-17T00:40:00Z', actualAt: null };
  const started = (id, extra = {}) => {
    const item = operation();
    return { ...item, operation: { ...item.operation, id, status: 'InProgress' },
      turnaround: { ...item.turnaround, arrival }, ...extra };
  };
  const returned = operation();
  const tiles = tree => tree.root.findAll(node => node.props.accessible === true &&
    typeof node.props.accessibilityLabel === 'string' && /^[^,]+: \d+$/.test(node.props.accessibilityLabel))
    .map(node => node.props.accessibilityLabel);

  mockGetAssigned.mockResolvedValue({ source: 'cache', updatedAt: '2026-11-17T00:46:00.000Z', operations: [
    started('70000000-0000-4000-8000-0000000000a1'),
    started('70000000-0000-4000-8000-0000000000a2', { milestones: [{ code: 'BLOCK_ON', actualAt: '2026-11-17T00:45:00Z' }] }),
    { ...returned, operation: { ...returned.operation, id: '70000000-0000-4000-8000-0000000000a3', status: 'Returned' } },
  ] });
  let tree = await render();
  expect(tiles(tree)).toEqual(expect.arrayContaining(['Asignadas: 3', 'Preparando: 1', 'En atención: 2']));
  expect(screenText(tree)).toContain('Preparando · avión en ruta');
  await renderer.act(async () => tree.unmount());

  mockGetAssigned.mockResolvedValue({ source: 'cache', updatedAt: '2026-11-17T00:46:00.000Z', operations: [
    started('70000000-0000-4000-8000-0000000000a2', { milestones: [{ code: 'BLOCK_ON', actualAt: '2026-11-17T00:45:00Z' }] }),
  ] });
  tree = await render();
  expect(tiles(tree)).toContain('En atención: 1');
  expect(tiles(tree).some(label => label.startsWith('Preparando'))).toBe(false);
  await renderer.act(async () => tree.unmount());
});

// CN-47/54: a new assignment or an ATA reached the home screen only with a manual refresh when no change hint arrived.
// The list is re-read every 45 s while the screen is shown, one read at a time, and never after it is gone.
test('the list is re-read every 45 s, skipping a tick while a read is in flight, and stops with the screen', async () => {
  // jest-expo leaves AppState.currentState as a mock; a tablet in use is in the foreground.
  const { AppState } = require('react-native');
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers();
  try {
    const advance = ms => renderer.act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    const tree = await render();
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);
    await advance(44_999);
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);

    let settle;
    mockGetAssigned.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
    await advance(1);
    expect(mockGetAssigned).toHaveBeenCalledTimes(2);
    await advance(45_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(2);

    await renderer.act(async () => { settle({ source: 'network', operations: [operation()] }); });
    await advance(45_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(3);

    await renderer.act(async () => tree.unmount());
    await advance(135_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
    AppState.currentState = previousState;
  }
});

// CN-66: the clock notice was cut on «Inicio» because it rendered inside the header's row, next to the pill and the
// avatar. It is now its own full-width line under the header, outside any row.
test('a tablet off by eleven minutes is told so on its own full-width line under the header (CN-66)', async () => {
  const clock = require('../src/synchronization/server-clock');
  clock.resetServerClockForTests();
  const now = Date.now();
  clock.observeServerDate(new Date(now - 11 * 60_000).toUTCString(), now - 100, now);
  try {
    const tree = await render();
    const notice = tree.root.find(node => node.props.testID === 'clock-skew-notice' && typeof node.type === 'string');
    expect(screenText(tree)).toContain('La hora de esta tablet difiere 11 min de ELEVANT');
    const { StyleSheet } = require('react-native');
    expect(StyleSheet.flatten(notice.props.style).alignSelf).toBe('stretch');
    // No ancestor lays it out in a row: it takes the screen's width, not a slot beside the header's controls.
    for (let node = notice.parent; node; node = node.parent) {
      if (typeof node.type !== 'string') continue;
      expect(StyleSheet.flatten(node.props.style)?.flexDirection ?? 'column').not.toBe('row');
    }
    await renderer.act(async () => tree.unmount());
  } finally {
    clock.resetServerClockForTests();
  }
});
