// CN-56: «OCC devolvió tu operación» showed only its title. The notice has no reason field and must not gain one
// (ADR-0039), so the screen takes OCC's reason from the operations kept on the device: only on the newest «devolvió»
// notice of each operation and only while that operation is still Returned there. Any other one asks to open it.
const React = require('react');
const renderer = require('react-test-renderer');
const mockGetNotifications = jest.fn();
const mockGetCached = jest.fn();
const mockPush = jest.fn();

jest.mock('@elevant/api-client', () => ({}));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm, data) => require('crypto').createHash('sha256').update(data, 'utf8').digest('hex'),
}));
jest.mock('expo-router', () => ({
  router: { push: (...args) => mockPush(...args), replace: jest.fn() },
  useFocusEffect: callback => require('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('../src/services/mobile-service-error', () => ({ MobileServiceError: class MobileServiceError extends Error {} }));
jest.mock('../src/services/mobile-change-feed', () => ({ subscribeMobileChanges: () => () => {} }));
jest.mock('../src/utils/foreground-interval', () => ({ startForegroundInterval: () => () => {} }));
jest.mock('../src/utils/session-navigation', () => ({ resetToLogin: jest.fn() }));
jest.mock('../src/services/operational-communication', () => ({
  getOperationalNotifications: (...args) => mockGetNotifications(...args),
  setOperationalNotificationRead: jest.fn(),
}));
jest.mock('../src/services/assigned-operations', () => ({
  getCachedAssignedOperations: (...args) => mockGetCached(...args),
}));

const NotificationsScreen = require('../src/app/notifications').default;

const RETURNED = '70000000-0000-4000-8000-000000000001';
const APPROVED = '70000000-0000-4000-8000-000000000002';
const UNCACHED = '70000000-0000-4000-8000-000000000003';
const REASON = 'Falta la foto del calzo delantero.';

function notice(id, operationId, kind, occurredAt) {
  return { id, operationId, operationCode: `OP-${id.slice(-2)}`, stationCode: 'PUJ', kind,
    sourceId: id, occurredAt, readAt: null };
}

function cachedOperation(id, status, review) {
  return { operation: { id, status }, review };
}

async function render() {
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(NotificationsScreen)); });
  await renderer.act(async () => {});
  return tree;
}

function texts(tree) {
  return tree.root.findAll(node => typeof node.type === 'string' && node.props.children !== undefined)
    .flatMap(node => [node.props.children].flat())
    .filter(child => typeof child === 'string');
}

function cards(tree) {
  return tree.root.findAll(node => node.type === 'View' && [node.props.style].flat(2).some(style => style?.borderRadius === 14));
}

function cardText(card) {
  return card.findAll(node => node.type === 'Text').map(node => [node.props.children].flat().join('')).join(' | ');
}

beforeEach(() => {
  mockGetNotifications.mockReset();
  mockGetCached.mockReset();
  mockPush.mockReset();
});

test('the newest returned notice shows the reason while the operation is still Returned; older ones ask to open it', async () => {
  mockGetNotifications.mockResolvedValue({ hasMore: false, notifications: [
    notice('80000000-0000-4000-8000-000000000011', RETURNED, 'operation_returned', '2026-12-01T10:00:00Z'),
    notice('80000000-0000-4000-8000-000000000012', RETURNED, 'operation_returned', '2026-12-01T12:00:00Z'),
    notice('80000000-0000-4000-8000-000000000013', RETURNED, 'operation_submitted', '2026-12-01T11:00:00Z'),
  ] });
  mockGetCached.mockResolvedValue({ source: 'cache', operations: [
    cachedOperation(RETURNED, 'Returned', { submissionId: 'x', revisionNumber: 2, status: 'Returned', returnReason: REASON }),
  ] });

  const tree = await render();
  const [older, newest, submitted] = cards(tree).map(cardText);

  expect(newest).toContain(`Motivo: ${REASON}`);
  expect(older).toContain('Abre la operación para ver el motivo.');
  expect(older).not.toContain('Motivo:');
  expect(submitted).not.toContain('Motivo:');
  expect(submitted).not.toContain('Abre la operación para ver el motivo.');
  expect(texts(tree).filter(text => text.startsWith('Motivo:'))).toHaveLength(1);
});

test('no reason once the operation left Returned or when the device keeps no copy of it', async () => {
  mockGetNotifications.mockResolvedValue({ hasMore: false, notifications: [
    notice('80000000-0000-4000-8000-000000000021', APPROVED, 'operation_returned', '2026-12-01T10:00:00Z'),
    notice('80000000-0000-4000-8000-000000000022', UNCACHED, 'operation_returned', '2026-12-01T10:00:00Z'),
  ] });
  mockGetCached.mockResolvedValue({ source: 'cache', operations: [
    cachedOperation(APPROVED, 'PendingReview', { submissionId: 'x', revisionNumber: 2, status: 'Returned', returnReason: REASON }),
  ] });

  const tree = await render();

  expect(cards(tree).map(cardText).every(text => text.includes('Abre la operación para ver el motivo.'))).toBe(true);
  expect(texts(tree).some(text => text.startsWith('Motivo:'))).toBe(false);
});

test('an unreadable device copy still lists the notice, and ABRIR keeps opening the operation', async () => {
  mockGetNotifications.mockResolvedValue({ hasMore: false, notifications: [
    notice('80000000-0000-4000-8000-000000000031', RETURNED, 'operation_returned', '2026-12-01T10:00:00Z'),
  ] });
  mockGetCached.mockRejectedValue(new Error('storage'));

  const tree = await render();
  expect(cardText(cards(tree)[0])).toContain('Abre la operación para ver el motivo.');

  const open = tree.root.findAll(node => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function')
    .find(node => node.findAll(child => child.props.children === 'ABRIR').length > 0);
  await renderer.act(async () => { open.props.onPress(); });
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/flight/[id]', params: { id: RETURNED } });
});

// CN-69: the landing notice said «Cambió tu vuelo: revisa posición y horario». Its source is derived from the arrival leg
// (FlightLegAgentNotices.SourceId), so the tablet recognises it from the arrival it keeps and says the flight landed.
describe('CN-69 landing notice', () => {
  const LANDED_OP = '70000000-0000-4000-8000-000000000069';
  const ARRIVAL = '72000000-0000-7000-8000-000000000001';
  // What .NET derives for ARRIVAL and «landed» (computed with System.Guid from the same SHA-256 bytes).
  const LANDED_SOURCE = '199f03c5-95e3-e285-8ec6-e1fe3654167d';

  function flightNotice(id, sourceId) {
    return { ...notice(id, LANDED_OP, 'flight_changed', '2026-11-30T20:24:00Z'), sourceId };
  }

  function landedOperation(arrival) {
    return { operation: { id: LANDED_OP, status: 'InProgress' }, review: null,
      turnaround: { station: { ianaTimeZone: 'America/Santo_Domingo' }, stand: { code: 'A11' }, arrival } };
  }

  test('derives the same source as ELEVANT', () => {
    const { flightNoticeSourceIdFromDigest } = require('../src/features/assigned-operations/flight-notices');
    const digest = require('crypto').createHash('sha256').update(`flight-leg:${ARRIVAL}:landed`, 'utf8').digest('hex');
    expect(flightNoticeSourceIdFromDigest(digest)).toBe(LANDED_SOURCE);
  });

  test('the landing says «Tu vuelo aterrizó» with the stand and the ATA; other flight changes keep their title', async () => {
    mockGetNotifications.mockResolvedValue({ hasMore: false, notifications: [
      flightNotice('80000000-0000-4000-8000-000000000041', LANDED_SOURCE.toUpperCase()),
      flightNotice('80000000-0000-4000-8000-000000000042', '90000000-0000-4000-8000-000000000042'),
    ] });
    mockGetCached.mockResolvedValue({ source: 'cache', operations: [
      landedOperation({ id: ARRIVAL, actualAt: '2026-11-30T20:23:00Z' }),
    ] });

    const tree = await render();
    const [landing, moved] = cards(tree).map(cardText);

    expect(landing).toContain('Tu vuelo aterrizó');
    expect(landing).toContain('A11 · ATA 16:23');
    expect(landing).not.toContain('Cambió tu vuelo');
    expect(moved).toContain('Cambió tu vuelo: revisa posición y horario');
    expect(moved).not.toContain('aterrizó');
  });

  test('without the operation on the device the landing keeps the general title', async () => {
    mockGetNotifications.mockResolvedValue({ hasMore: false, notifications: [
      flightNotice('80000000-0000-4000-8000-000000000051', LANDED_SOURCE),
    ] });
    mockGetCached.mockResolvedValue({ source: 'cache', operations: [] });

    const tree = await render();
    expect(cardText(cards(tree)[0])).toContain('Cambió tu vuelo: revisa posición y horario');
  });
});
