// CN-58/57: an operation OCC returned was a dead end on the tablet: the start card said «Inicio no disponible», «Servicios»
// asked to start it and «Cierre» offered nothing; only a card in «Resumen» opened the correction. One block now offers
// it in the start card, «Servicios» and «Cierre», with OCC's reason, and all of them share the one command.
// The screen is real; its services are doubles, as in flight-screen-busy-reset.test.js.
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

const returned = (serviceStatus = 'Completed') => ({ ...assigned('Returned', serviceStatus), review: {
  submissionId: '78000000-0000-4000-8000-000000000001', revisionNumber: 1, status: 'Returned',
  returnReason: 'Falta la firma de la aerolínea.' } });

function screenText(tree) {
  const collect = node => node == null ? [] : typeof node === 'string' ? [node]
    : Array.isArray(node) ? node.flatMap(collect) : collect(node.children);
  return collect(tree.toJSON()).join(' ');
}

async function render(operation, source = 'network') {
  mockGetAssigned.mockResolvedValue({ source, operations: [operation] });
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


const buttons = (tree, title) => tree.root.findAll(node => node.props?.title === title &&
  typeof node.props.onPress === 'function');
const count = (text, part) => text.split(part).length - 1;

/** ELEVANT reopened the correction: revision 2, back in progress, with OCC's decision kept as history. */
const reopened = () => ({ ...assigned('InProgress', 'Completed'), review: returned().review });

let dialogs;
let alert;
beforeEach(() => {
  jest.clearAllMocks();
  mockFocus.focused = true;
  mockFocus.effects.clear();
  dialogs = [];
  // The correction asks first in a native dialog; each test confirms it when it says so.
  alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, choices) => { dialogs.push(choices); });
});

afterEach(() => { alert.mockRestore(); });

const confirm = async dialog => { await renderer.act(async () => { dialog[1].onPress(); }); };

test('a returned operation offers its correction in the start card, «Servicios» and «Cierre» (CN-58, CN-57)', async () => {
  const tree = await render(returned('InProgress'));
  const text = screenText(tree);
  expect(count(text, 'Devuelta por OCC · Revisión 1')).toBe(3);
  expect(count(text, 'Falta la firma de la aerolínea.')).toBe(3);
  expect(text).toContain('Al abrir la corrección empiezas un checklist nuevo, vacío');
  expect(text).not.toContain('Inicio no disponible');
  expect(text).not.toContain('El estado actual no permite registrar un nuevo inicio.');
  expect(text).not.toContain('Corrección en curso');
  expect(text).not.toContain('Inicia la operación antes de ejecutar sus servicios.');
  expect(text).toContain('Abre la corrección para corregir los servicios.');
  expect(text).not.toContain('ENTREGAR A OCC');
  const open = buttons(tree, 'ABRIR CORRECCIÓN');
  expect(open).toHaveLength(3);
  for (const target of open) expect(target.props.disabled).toBeFalsy();
  await renderer.act(async () => tree.unmount());
}, 30_000);

test('one tap opens the correction once, from whichever place, and the summary keeps OCC\'s reason (CN-58)', async () => {
  const reply = { operationId, status: 'InProgress', revisionNumber: 2 };
  let settle;
  mockReopen.mockReturnValue(new Promise(resolve => { settle = resolve; }));
  const tree = await render(returned());
  // The agent taps the start card's button and, before confirming, the one in «Cierre».
  const [first, , last] = buttons(tree, 'ABRIR CORRECCIÓN');
  await renderer.act(async () => { first.props.onPress(); last.props.onPress(); });
  expect(dialogs).toHaveLength(2);
  await confirm(dialogs[0]);
  expect(mockReopen).toHaveBeenCalledTimes(1);
  // While it goes out, every place shows the one busy state.
  expect(buttons(tree, 'ABRIENDO…')).toHaveLength(3);
  for (const target of buttons(tree, 'ABRIENDO…')) expect(target.props.disabled).toBe(true);
  await confirm(dialogs[1]);
  expect(mockReopen).toHaveBeenCalledTimes(1);

  mockGetAssigned.mockResolvedValue({ source: 'network', operations: [reopened()] });
  await renderer.act(async () => { settle(reply); });
  // The second dialog, confirmed late, finds the correction open and sends nothing.
  await confirm(dialogs[1]);
  expect(mockReopen).toHaveBeenCalledTimes(1);
  const text = screenText(tree);
  expect(count(text, 'Corrección en curso')).toBe(1);
  expect(text).toContain('Falta la firma de la aerolínea.');
  expect(text).toContain('Corrección 2 abierta');
  expect(text).not.toContain('Devuelta por OCC');
  expect(buttons(tree, 'ABRIR CORRECCIÓN')).toHaveLength(0);
  await renderer.act(async () => tree.unmount());
}, 30_000);

test('on the saved copy the correction cannot open, and every place says why (CN-58)', async () => {
  const tree = await render(returned(), 'cache');
  const open = buttons(tree, 'ABRIR CORRECCIÓN');
  expect(open).toHaveLength(3);
  for (const target of open) expect(target.props.disabled).toBe(true);
  expect(count(screenText(tree), 'Para abrir la corrección, actualiza el detalle con señal.')).toBe(3);
  await renderer.act(async () => { open[0].props.onPress(); });
  for (const dialog of dialogs) await confirm(dialog);
  expect(mockReopen).not.toHaveBeenCalled();
  await renderer.act(async () => tree.unmount());
}, 30_000);

test('«Cierre» marks a correction still to open instead of counting hand-off requirements (CN-58)', () => {
  const { operationTabProgress } = require('../src/features/assigned-operations/operation-tabs');
  const requirements = [{ kind: 'checklist', state: 'missing' }];
  const toOpen = operationTabProgress({ requirements, services: [], returned: true, closed: false,
    correctionToOpen: true });
  expect(toOpen.cierre).toEqual({ hint: '!', tone: 'warning', spoken: 'abre la corrección' });
  const open = operationTabProgress({ requirements, services: [], returned: true, closed: false });
  expect(open.cierre.hint).not.toBe('!');
});
