// CN-38: «Sin señal» means the tablet cannot reach ELEVANT; the probe asks the API's /health, not a Google endpoint.
jest.mock('@react-native-community/netinfo', () => ({ configure: jest.fn() }));

const NetInfo = require('@react-native-community/netinfo');
const { configureElevantReachability, resetReachabilityForTests } = require('../src/synchronization/reachability');

const ORIGINAL_URL = process.env.EXPO_PUBLIC_ELEVANT_API_URL;

beforeEach(() => {
  NetInfo.configure.mockClear();
  resetReachabilityForTests();
});

afterAll(() => {
  if (ORIGINAL_URL === undefined) delete process.env.EXPO_PUBLIC_ELEVANT_API_URL;
  else process.env.EXPO_PUBLIC_ELEVANT_API_URL = ORIGINAL_URL;
});

test('the probe asks ELEVANT /health and does not use the native captive-portal check', () => {
  process.env.EXPO_PUBLIC_ELEVANT_API_URL = 'https://api.elevant.example/';
  expect(configureElevantReachability()).toBe(true);
  expect(NetInfo.configure).toHaveBeenCalledTimes(1);
  const config = NetInfo.configure.mock.calls[0][0];
  expect(config.reachabilityUrl).toBe('https://api.elevant.example/health');
  expect(config.useNativeReachability).toBe(false);
});

test('only a 200 from ELEVANT counts as signal', async () => {
  process.env.EXPO_PUBLIC_ELEVANT_API_URL = 'https://api.elevant.example';
  configureElevantReachability();
  const { reachabilityTest } = NetInfo.configure.mock.calls[0][0];
  await expect(reachabilityTest({ status: 200 })).resolves.toBe(true);
  await expect(reachabilityTest({ status: 503 })).resolves.toBe(false);
});

test('it configures once, before any listener', () => {
  process.env.EXPO_PUBLIC_ELEVANT_API_URL = 'https://api.elevant.example';
  configureElevantReachability();
  configureElevantReachability();
  expect(NetInfo.configure).toHaveBeenCalledTimes(1);
});

test('without an API URL the library default stays', () => {
  delete process.env.EXPO_PUBLIC_ELEVANT_API_URL;
  expect(configureElevantReachability()).toBe(false);
  expect(NetInfo.configure).not.toHaveBeenCalled();
});
