// CN-53: with airplane mode switched on and off during «Confirmar completado», the service stayed «REGISTRANDO…» for
// good. Leaving the operation's screen (the badge opens «Sincronización», the split view on the home screen) aborted the
// wait but kept the busy state of the start, the services, the hand-off and the correction. Back on the screen every
// button answers again, and the late answer of a request the screen stopped waiting for changes nothing of a newer one.
// The screen is real; its services are doubles, as in flight-screen-notices.test.js.
const React = require('react');
const renderer = require('react-test-renderer');
const mockGetAssigned = jest.fn();
const mockStart = jest.fn();
const mockTransition = jest.fn();
const mockSubmit = jest.fn();
const mockReopen = jest.fn();
/** The navigation focus of the screen: a test leaves it and comes back, as expo-router does. */
const mockFocus = { focused: true, effects: new Set() };

jest.mock('@elevant/api-client', () => ({
  ElevantApiError: class ElevantApiError extends Error {},
}));
jest.mock('../src/config/elevant-api', () => ({
  createMobileAgentApiClient: jest.fn(),
  isMobileAgentNetworkError: jest.fn(() => false),
}));
jest.mock('../src/storage/mobile-session', () => ({
  MobileSessionStorageError: class MobileSessionStorageError extends Error {},
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), canDismiss: jest.fn(() => true), dismissAll: jest.fn() },
  useLocalSearchParams: () => ({ id: '70000000-0000-4000-8000-000000000005' }),
  // Runs on focus and cleans up on blur, or when its callback changes while focused.
  useFocusEffect: callback => require('react').useEffect(() => {
    const effect = { callback, cleanup: mockFocus.focused ? callback() : undefined };
    mockFocus.effects.add(effect);
    return () => {
      mockFocus.effects.delete(effect);
      effect.cleanup?.();
    };
  }, [callback]),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null), setItem: jest.fn(async () => {}), removeItem: jest.fn(async () => {}),
}));
jest.mock('../src/services/flight-report', () => ({
  subscribeFlightReport: listener => { listener({ items: [], revisions: {} }); return () => {}; },
}));
jest.mock('../src/services/mobile-change-feed', () => ({ subscribeMobileChanges: () => () => {} }));
jest.mock('../src/components/flight-report/connection-badge', () => ({ ConnectionBadge: () => null }));
jest.mock('../src/components/documents/operation-documents', () => ({ DocumentsPanel: () => null, WalkaroundCard: () => null }));
jest.mock('../src/components/documents/charter-card', () => ({ CharterCard: () => null }));
jest.mock('../src/components/flight-report/flight-report-panel', () => ({
  FlightReportPanel: () => null, FlightDataCard: () => null, DeviationAction: () => null,
}));
jest.mock('../src/components/attendance-draft-card', () => ({ AttendanceDraftCard: () => null }));
jest.mock('../src/components/ramp-operation-charges-card', () => ({ RampOperationChargesCard: () => null }));
jest.mock('../src/services/assigned-operations', () => ({
  getAssignedOperations: (...args) => mockGetAssigned(...args),
}));
jest.mock('../src/services/ramp-operation-submission', () => ({
  readRampOperationPendingSubmission: jest.fn(async () => null),
  submitRampOperation: (...args) => mockSubmit(...args),
}));
jest.mock('../src/services/ramp-operation-correction', () => ({
  readPendingRampCorrection: jest.fn(async () => false),
  reopenRampOperationCorrection: (...args) => mockReopen(...args),
}));
jest.mock('../src/services/mobile-auth', () => ({
  MobileServiceError: jest.requireActual('../src/services/mobile-service-error').MobileServiceError,
}));
jest.mock('../src/services/ramp-operation-start', () => ({
  startAssignedRampOperation: (...args) => mockStart(...args),
}));
jest.mock('../src/services/ramp-operation-service-execution', () => ({
  transitionRampOperationService: (...args) => mockTransition(...args),
}));
jest.mock('../src/services/ramp-operation-checklist', () => ({
  getRampOperationChecklist: jest.fn(async () => ({ fromCache: false, checklist: { status: 'Submitted' } })),
}));
jest.mock('../src/services/ramp-incidents', () => ({ countUnsentRampIncidents: jest.fn(async () => 0) }));

const { Alert } = require('react-native');
const Screen = require('../src/app/flight/[id]').default;

const operationId = '70000000-0000-4000-8000-000000000005';
const serviceId = '73000000-0000-4000-8000-000000000001';

function assigned(status, serviceStatus) {
  return { operation: { id: operationId, status,
    plannedStartAt: null, plannedEndAt: null, actualStartAt: status === 'Assigned' ? null : '2026-10-05T14:05:00Z',
    actualEndAt: null },
  assignment: { id: '70000000-0000-4000-8000-000000000006', assignmentRole: 'Agente', position: null,
    assignedAt: '2026-10-05T10:00:00Z' },
  services: serviceStatus ? [{ id: serviceId, lineNumber: 1, serviceDefinitionId: serviceId, code: 'BAGGAGE',
    name: 'Equipaje', contractedQuantity: 1, executedQuantity: serviceStatus === 'Completed' ? 1 : 0,
    billingUnit: 'operation', status: serviceStatus }] : [],
  review: null,
  turnaround: { operationCode: 'EV-001', operationDate: '2026-10-05',
    station: { code: 'PUJ', name: 'Punta Cana', ianaTimeZone: 'America/Santo_Domingo' },
    airline: { name: 'ELEVANT Demo Airlines' }, arrival: null, departure: null,
    stand: null, aircraft: null } };
}

const returned = () => ({ ...assigned('Returned', 'Completed'), review: {
  submissionId: '78000000-0000-4000-8000-000000000001', revisionNumber: 1, status: 'Returned',
  returnReason: 'Falta la firma de la aerolínea.' } });

/** What the service answers once ELEVANT confirmed «Completado»: the response and the tapped time it sent. */
const completed = occurredAt => ({ state: 'confirmed', occurredAt, response: {
  receiptId: '79000000-0000-4000-8000-000000000001',
  service: { id: serviceId, status: 'Completed', contractedQuantity: 1, executedQuantity: 1, billingUnit: 'operation' } } });

/** A request ELEVANT never answers, or answers when the test says so. */
function hanging() {
  let settle;
  const promise = new Promise(resolve => { settle = resolve; });
  return { promise, settle };
}

function screenText(tree) {
  const collect = node => node == null ? [] : typeof node === 'string' ? [node]
    : Array.isArray(node) ? node.flatMap(collect) : collect(node.children);
  return collect(tree.toJSON()).join(' ');
}

async function render(operation) {
  mockGetAssigned.mockResolvedValue({ source: 'network', operations: [operation] });
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(Screen)); });
  return tree;
}

/** The button with this title, if the screen shows it. */
const button = (tree, title) => tree.root.findAll(node => node.props?.title === title &&
  typeof node.props.onPress === 'function')[0];

/** A tap: a disabled button takes none. */
async function tap(tree, title) {
  const target = button(tree, title);
  expect(target).toBeDefined();
  expect(target.props.disabled).toBeFalsy();
  await renderer.act(async () => { target.props.onPress(); });
}

/** «Servicio completado», then its «CONFIRMAR COMPLETADO» (the quantity proposed is the contracted one). */
async function confirmCompleted(tree) {
  const [choice] = tree.root.findAll(node => node.props?.accessibilityLabel === 'Servicio completado' &&
    typeof node.props.onPress === 'function');
  if (choice) await renderer.act(async () => { choice.props.onPress(); });
  await tap(tree, 'CONFIRMAR COMPLETADO');
}

/** ENTREGAR on the card opens the tablet's sheet (N1); its own ENTREGAR A OCC hands off. */
async function handOff(tree) {
  await tap(tree, 'ENTREGAR A OCC');
  const [sheet] = tree.root.findAll(node => node.type === 'Modal');
  const [confirm] = sheet.findAll(node => node.props?.title === 'ENTREGAR A OCC' && typeof node.props.onPress === 'function');
  await renderer.act(async () => { confirm.props.onPress(); });
}

/** The agent leaves the operation's screen (the badge opens «Sincronización»). */
async function leave() {
  await renderer.act(async () => {
    mockFocus.focused = false;
    for (const effect of mockFocus.effects) {
      const cleanup = effect.cleanup;
      effect.cleanup = undefined;
      cleanup?.();
    }
  });
}

/** …and comes back to it. */
async function comeBack() {
  await renderer.act(async () => {
    mockFocus.focused = true;
    for (const effect of mockFocus.effects) effect.cleanup = effect.callback();
  });
}

let alert;
beforeEach(() => {
  jest.clearAllMocks();
  mockFocus.focused = true;
  mockFocus.effects.clear();
  // The correction asks first in a native dialog; the agent confirms it.
  alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.[1]?.onPress?.());
});

afterEach(() => { alert.mockRestore(); });

test('«Confirmar completado» that never ends answers again once the agent leaves and comes back (CN-53)', async () => {
  mockTransition.mockReturnValue(new Promise(() => {}));
  const tree = await render(assigned('InProgress', 'InProgress'));
  await confirmCompleted(tree);
  expect(mockTransition).toHaveBeenCalledWith(operationId, serviceId, { targetStatus: 'Completed', executedQuantity: 1 },
    expect.objectContaining({ serviceName: 'Equipaje' }));
  expect(button(tree, 'REGISTRANDO…').props.disabled).toBe(true);
  expect(button(tree, 'CONFIRMAR COMPLETADO')).toBeUndefined();

  await leave();
  await comeBack();
  expect(button(tree, 'REGISTRANDO…')).toBeUndefined();
  await tap(tree, 'CONFIRMAR COMPLETADO');
  expect(mockTransition).toHaveBeenCalledTimes(2);
  await renderer.act(async () => tree.unmount());
}, 30_000);

test('the late answer of a request the screen left changes nothing of the newer one (CN-53)', async () => {
  const first = hanging();
  const second = hanging();
  mockTransition.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const tree = await render(assigned('InProgress', 'InProgress'));
  await confirmCompleted(tree);
  await leave();
  await comeBack();
  await tap(tree, 'CONFIRMAR COMPLETADO');
  expect(button(tree, 'REGISTRANDO…').props.disabled).toBe(true);

  // 14:30 UTC is 10:30 at Punta Cana: the first tap's answer arrives late and shows nothing.
  await renderer.act(async () => { first.settle(completed('2026-10-05T14:30:00.000Z')); });
  expect(button(tree, 'REGISTRANDO…').props.disabled).toBe(true);
  expect(screenText(tree)).not.toContain('completado a las 10:30');

  mockGetAssigned.mockResolvedValue({ source: 'network', operations: [assigned('InProgress', 'Completed')] });
  await renderer.act(async () => { second.settle(completed('2026-10-05T14:35:00.000Z')); });
  expect(button(tree, 'REGISTRANDO…')).toBeUndefined();
  expect(screenText(tree)).toContain('Equipaje: completado a las 10:35.');
  await renderer.act(async () => tree.unmount());
}, 30_000);

test.each([
  ['«Iniciar operación»', () => assigned('Assigned'), mockStart, tree => tap(tree, 'INICIAR OPERACIÓN'),
    'INICIANDO…', 'INICIAR OPERACIÓN'],
  ['the hand-off to OCC', () => assigned('InProgress', 'Completed'), mockSubmit, handOff,
    'ENVIANDO…', 'ENTREGAR A OCC'],
  ['the correction OCC asked for', returned, mockReopen, tree => tap(tree, 'ABRIR CORRECCIÓN'),
    'ABRIENDO…', 'ABRIR CORRECCIÓN'],
])('%s that never ends answers again once the agent leaves and comes back (CN-53)',
  async (_description, operation, service, perform, busyTitle, idleTitle) => {
    service.mockReturnValue(new Promise(() => {}));
    const tree = await render(operation());
    await perform(tree);
    expect(service).toHaveBeenCalledTimes(1);
    expect(button(tree, busyTitle).props.disabled).toBe(true);
    expect(button(tree, idleTitle)).toBeUndefined();

    await leave();
    await comeBack();
    expect(button(tree, busyTitle)).toBeUndefined();
    expect(button(tree, idleTitle).props.disabled).toBeFalsy();
    await perform(tree);
    expect(service).toHaveBeenCalledTimes(2);
    await renderer.act(async () => tree.unmount());
  }, 30_000);

// CN-47/54: an ATA, a stand change or OCC's decision reached the open manifest only with a manual refresh when no change
// hint arrived. The screen re-reads the operation every 45 s while it is on screen, one read at a time.
describe('the periodic re-read of the manifest (CN-47, CN-54)', () => {
  const { OperationDetail } = require('../src/app/flight/[id]');
  const advance = ms => renderer.act(async () => { await jest.advanceTimersByTimeAsync(ms); });

  // jest-expo leaves AppState.currentState as a mock; a tablet in use is in the foreground.
  const { AppState } = require('react-native');
  let previousState;
  beforeEach(() => { previousState = AppState.currentState; AppState.currentState = 'active'; jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); AppState.currentState = previousState; });

  test('every 45 s while on screen, silently, skipping a tick while a read is in flight', async () => {
    const tree = await render(assigned('Assigned'));
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);
    await advance(44_999);
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);

    const slow = hanging();
    mockGetAssigned.mockReturnValueOnce(slow.promise);
    await advance(1);
    expect(mockGetAssigned).toHaveBeenCalledTimes(2);
    expect(screenText(tree)).toContain('INICIAR OPERACIÓN');
    await advance(45_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(2);

    // OCC's change arrives with the read: the screen shows it without a spinner or a manual refresh.
    await renderer.act(async () => { slow.settle({ source: 'network', operations: [assigned('InProgress', 'Pending')] }); });
    expect(screenText(tree)).not.toContain('INICIAR OPERACIÓN');
    mockGetAssigned.mockResolvedValue({ source: 'network', operations: [assigned('InProgress', 'Pending')] });
    await advance(45_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(3);
    await renderer.act(async () => tree.unmount());
  });

  test('stops when the agent leaves the screen and starts again when the agent comes back', async () => {
    const tree = await render(assigned('Assigned'));
    await leave();
    await advance(135_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);
    await comeBack();
    expect(mockGetAssigned).toHaveBeenCalledTimes(2);
    await advance(45_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(3);
    await renderer.act(async () => tree.unmount());
    await advance(90_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(3);
  });

  test('beside the list it runs no interval of its own and re-reads with each tick of the home screen', async () => {
    mockGetAssigned.mockResolvedValue({ source: 'network', operations: [assigned('Assigned')] });
    const element = reloadTick => React.createElement(OperationDetail, { operationId, embedded: true, reloadTick });
    let tree;
    await renderer.act(async () => { tree = renderer.create(element(0)); });
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);
    await advance(135_000);
    expect(mockGetAssigned).toHaveBeenCalledTimes(1);
    await renderer.act(async () => { tree.update(element(1)); });
    expect(mockGetAssigned).toHaveBeenCalledTimes(2);
    await renderer.act(async () => tree.unmount());
  });
});
