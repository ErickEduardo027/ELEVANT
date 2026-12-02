// CN-56: «OCC devolvió tu operación» showed only its title. The notice has no reason field and must not gain one
// (ADR-0039), so the screen takes OCC's reason from the operations kept on the device: only on the newest «devolvió»
// notice of each operation and only while that operation is still Returned there. Any other one asks to open it.
const React = require('react');
const renderer = require('react-test-renderer');
const mockGetNotifications = jest.fn();
const mockGetCached = jest.fn();
const mockPush = jest.fn();

jest.mock('@elevant/api-client', () => ({}));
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
