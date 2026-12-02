const { createMobileChangeObserver } = require('../src/services/mobile-change-observer');

const context = (sessionId = 'session-a', accountId = 'account-a') => ({ sessionId, accountId, accessToken: 'secret' });
const change = (resource, cursor) => ({ eventId: 'event-a', resource, resourceId: 'resource-a', cursor });

function fixture() {
  const listeners = [];
  const appState = { currentState: 'active', addEventListener: jest.fn((name, listener) => {
    listeners.push(listener);
    return { remove: jest.fn() };
  }) };
  const getContext = jest.fn().mockResolvedValue(context());
  const getChanges = jest.fn().mockResolvedValue({ changes: [], nextCursor: null, hasMore: false });
  const onChanges = jest.fn();
  const observer = createMobileChangeObserver({ appState, getContext, getChanges, onChanges });
  return { observer, appState, listeners, getContext, getChanges, onChanges };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('drains the account feed, reconciles on foreground and polls only while active', async () => {
  const f = fixture();
  f.getChanges.mockResolvedValueOnce({ changes: [change('notifications', 'c1')], nextCursor: 'c1', hasMore: true });
  f.getChanges.mockResolvedValueOnce({ changes: [change('operation_messages', 'c2')], nextCursor: 'c2', hasMore: false });
  await f.observer.start();
  expect(f.getChanges).toHaveBeenNthCalledWith(1, expect.objectContaining({ sessionId: 'session-a' }),
    { from: 'latest' });
  expect(f.getChanges).toHaveBeenNthCalledWith(2, expect.anything(), { after: 'c1' });
  expect(f.onChanges).toHaveBeenCalledWith(['notifications']);
  expect(f.onChanges).toHaveBeenCalledWith(['operation_messages']);
  f.listeners[0]('background');
  await jest.advanceTimersByTimeAsync(25_000);
  expect(f.getChanges).toHaveBeenCalledTimes(2);
  f.listeners[0]('active');
  await f.observer.reconcile();
  expect(f.getChanges).toHaveBeenNthCalledWith(3, expect.anything(), { after: 'c2' });
  await f.observer.stop();
});

test('resets the cursor when a different account logs in', async () => {
  const f = fixture();
  f.getChanges.mockResolvedValueOnce({ changes: [change('notifications', 'c1')], nextCursor: 'c1', hasMore: false });
  await f.observer.start();
  f.getContext.mockResolvedValue(context('session-b', 'account-b'));
  await f.observer.reconcile();
  expect(f.getChanges).toHaveBeenNthCalledWith(2, expect.objectContaining({ accountId: 'account-b' }),
    { from: 'latest' });
  await f.observer.stop();
});

test('does not advance on offline failure and retries with the same cursor', async () => {
  const f = fixture();
  f.getChanges.mockResolvedValueOnce({ changes: [change('notifications', 'c1')], nextCursor: 'c1', hasMore: false });
  await f.observer.start();
  f.getChanges.mockRejectedValueOnce(new Error('offline'));
  await f.observer.reconcile();
  await jest.advanceTimersByTimeAsync(25_000);
  expect(f.getChanges).toHaveBeenNthCalledWith(2, expect.anything(), { after: 'c1' });
  expect(f.getChanges).toHaveBeenNthCalledWith(3, expect.anything(), { after: 'c1' });
  await f.observer.stop();
});

test('does not publish a response from a session that was replaced in flight', async () => {
  const f = fixture();
  let resolve;
  f.getChanges.mockReturnValue(new Promise(done => { resolve = done; }));
  const started = f.observer.start();
  await Promise.resolve();
  f.getContext.mockResolvedValue(context('session-b', 'account-b'));
  resolve({ changes: [change('notifications', 'c1')], nextCursor: 'c1', hasMore: false });
  await started;
  expect(f.onChanges).not.toHaveBeenCalled();
  await f.observer.stop();
});

function hub() {
  const handlers = {};
  return {
    state: 'Disconnected', handlers,
    start: jest.fn(function start() { this.state = 'Connected'; return Promise.resolve(); }),
    stop: jest.fn(function stop() { this.state = 'Disconnected'; return Promise.resolve(); }),
    on: jest.fn((event, listener) => { handlers[event] = listener; }),
    onreconnected: jest.fn(listener => { handlers.reconnected = listener; }),
  };
}

test('a SignalR ChangedV1 wakes the REST cursor at once and hubs sleep in background', async () => {
  const listeners = [];
  const appState = { currentState: 'active', addEventListener: jest.fn((name, listener) => {
    listeners.push(listener);
    return { remove: jest.fn() };
  }) };
  const operations = hub();
  const getChanges = jest.fn().mockResolvedValue({ changes: [], nextCursor: null, hasMore: false });
  const onChanges = jest.fn();
  const observer = createMobileChangeObserver({ appState, hubs: [operations],
    getContext: jest.fn().mockResolvedValue(context()), getChanges, onChanges });
  await observer.start();
  expect(operations.start).toHaveBeenCalledTimes(1);
  getChanges.mockResolvedValueOnce({ changes: [change('ramp_operations', 'c1')], nextCursor: 'c1', hasMore: false });
  operations.handlers.ChangedV1();
  await observer.reconcile();
  expect(onChanges).toHaveBeenCalledWith(['ramp_operations']);
  listeners[0]('background');
  expect(operations.stop).toHaveBeenCalled();
  listeners[0]('active');
  expect(operations.start).toHaveBeenCalledTimes(2);
  await observer.stop();
  expect(operations.stop).toHaveBeenCalledTimes(2);
});

// CN-47/54: the first read of a session starts at the account's present and keeps the head an empty page carries, so
// a change that comes after it is read with its cursor and none is skipped.
test('the first read of a session asks from latest and anchors on the head of an empty page', async () => {
  const f = fixture();
  f.getChanges.mockResolvedValueOnce({ changes: [], nextCursor: 'head', hasMore: false });
  await f.observer.start();
  expect(f.getChanges).toHaveBeenNthCalledWith(1, expect.anything(), { from: 'latest' });
  expect(f.onChanges).not.toHaveBeenCalled();
  f.getChanges.mockResolvedValueOnce({ changes: [change('ramp_operations', 'c1')], nextCursor: 'c1', hasMore: false });
  await f.observer.reconcile();
  expect(f.getChanges).toHaveBeenNthCalledWith(2, expect.anything(), { after: 'head' });
  expect(f.onChanges).toHaveBeenCalledTimes(1);
  expect(f.onChanges).toHaveBeenCalledWith(['ramp_operations']);
  f.getChanges.mockResolvedValueOnce({ changes: [], nextCursor: 'c1', hasMore: false });
  await f.observer.reconcile();
  expect(f.getChanges).toHaveBeenNthCalledWith(3, expect.anything(), { after: 'c1' });
  await f.observer.stop();
});

test('an account with no change yet reads from the beginning after its first empty page', async () => {
  const f = fixture();
  await f.observer.start();
  f.getChanges.mockResolvedValueOnce({ changes: [change('notifications', 'c1')], nextCursor: 'c1', hasMore: false });
  await f.observer.reconcile();
  expect(f.getChanges.mock.calls.map(call => call[1])).toEqual([{ from: 'latest' }, {}]);
  expect(f.onChanges).toHaveBeenCalledTimes(1);
  expect(f.onChanges).toHaveBeenCalledWith(['notifications']);
  await f.observer.stop();
});

test('a failed first read keeps asking from latest, and a new session starts from latest again', async () => {
  const f = fixture();
  f.getChanges.mockRejectedValueOnce(new Error('offline'));
  await f.observer.start();
  f.getChanges.mockResolvedValueOnce({ changes: [], nextCursor: 'head-a', hasMore: false });
  await f.observer.reconcile();
  f.getContext.mockResolvedValue(context('session-b', 'account-a'));
  await f.observer.reconcile();
  expect(f.getChanges.mock.calls.map(call => call[1])).toEqual([{ from: 'latest' }, { from: 'latest' },
    { from: 'latest' }]);
  await f.observer.stop();
});

test('kick connects the hubs and reads the feed at once after a sign-in, without waiting for the poll', async () => {
  const listeners = [];
  const appState = { currentState: 'active', addEventListener: jest.fn((name, listener) => {
    listeners.push(listener);
    return { remove: jest.fn() };
  }) };
  const operations = hub();
  operations.start.mockImplementationOnce(() => Promise.reject(new Error('no session')));
  const getContext = jest.fn().mockRejectedValue(new Error('no session'));
  const getChanges = jest.fn().mockResolvedValue({ changes: [], nextCursor: 'head', hasMore: false });
  const observer = createMobileChangeObserver({ appState, hubs: [operations], getContext, getChanges,
    onChanges: jest.fn() });
  await observer.start();
  await Promise.resolve();
  expect(getChanges).not.toHaveBeenCalled();
  expect(operations.state).toBe('Disconnected');
  getContext.mockResolvedValue(context());
  await observer.kick();
  expect(operations.start).toHaveBeenCalledTimes(2);
  expect(getChanges).toHaveBeenCalledTimes(1);
  expect(getChanges).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-a' }),
    { from: 'latest' });
  await observer.stop();
  await observer.kick();
  expect(getChanges).toHaveBeenCalledTimes(1);
});

// CN-47/54: from the present, the anchor skips what changed before it. When the first read failed (the tablet opened
// without signal) or a hint arrived while it was on its way, the anchor announces every resource once so each screen
// re-reads through REST; an anchor read at once announces nothing.
describe('the anchor announces what it may have skipped (CN-47/54)', () => {
  const { MOBILE_CHANGE_RESOURCES } = require('../src/services/mobile-change-observer');

  test('a first read that failed: the anchor that follows announces every resource once', async () => {
    const f = fixture();
    f.getChanges.mockRejectedValueOnce(new Error('offline'));
    await f.observer.start();
    expect(f.onChanges).not.toHaveBeenCalled();
    f.getChanges.mockResolvedValueOnce({ changes: [], nextCursor: 'head', hasMore: false });
    await f.observer.reconcile();
    expect(f.onChanges).toHaveBeenCalledTimes(1);
    expect(f.onChanges).toHaveBeenCalledWith(MOBILE_CHANGE_RESOURCES);
    expect(MOBILE_CHANGE_RESOURCES).toEqual(expect.arrayContaining(['ramp_operations', 'notifications',
      'operation_messages', 'ramp_schedule', 'attendance_draft']));

    f.getChanges.mockResolvedValueOnce({ changes: [], nextCursor: 'head', hasMore: false });
    await f.observer.reconcile();
    expect(f.onChanges).toHaveBeenCalledTimes(1);
    expect(f.getChanges.mock.calls.map(call => call[1])).toEqual([{ from: 'latest' }, { from: 'latest' },
      { after: 'head' }]);
    await f.observer.stop();
  });

  test('a hint that arrives while the anchor is on its way is announced', async () => {
    const f = fixture();
    let answer;
    f.getChanges.mockReturnValueOnce(new Promise(done => { answer = done; }));
    const started = f.observer.start();
    await Promise.resolve();
    const hinted = f.observer.reconcile();
    answer({ changes: [], nextCursor: 'head', hasMore: false });
    await started;
    await hinted;
    expect(f.onChanges).toHaveBeenCalledWith(MOBILE_CHANGE_RESOURCES);
    await f.observer.stop();
  });

  test('an anchor read at once announces nothing', async () => {
    const f = fixture();
    f.getChanges.mockResolvedValueOnce({ changes: [], nextCursor: 'head', hasMore: false });
    await f.observer.start();
    expect(f.onChanges).not.toHaveBeenCalled();
    await f.observer.stop();
  });
});
