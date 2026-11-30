import NetInfo from '@react-native-community/netinfo';
import { elevantApiBaseUrl } from '../config/api-base-url';

/** How long a reachability probe of ELEVANT may take before the tablet counts it as no signal. */
export const REACHABILITY_REQUEST_TIMEOUT_MS = 15_000;

let configured = false;

/**
 * CN-38: «Sin señal» means the tablet cannot reach ELEVANT, not that a public internet probe failed. NetInfo's default
 * probe asks a Google endpoint, so a tablet on the station's private network (or with DNS that does not resolve public
 * names) showed «Sin señal» while every command reached ELEVANT. The probe now asks the API's anonymous `/health`
 * endpoint, and Android's own captive-portal check is not used. It runs once, before any listener subscribes, because
 * `NetInfo.configure` stops the listeners added before it. Without an API URL the library default stays.
 */
export function configureElevantReachability(): boolean {
  if (configured) return true;
  let baseUrl: string;
  try {
    baseUrl = elevantApiBaseUrl();
  } catch {
    return false;
  }
  NetInfo.configure({
    reachabilityUrl: `${baseUrl}/health`,
    reachabilityMethod: 'GET',
    reachabilityTest: async (response: Response) => response.status === 200,
    reachabilityShortTimeout: 5_000,
    reachabilityLongTimeout: 60_000,
    reachabilityRequestTimeout: REACHABILITY_REQUEST_TIMEOUT_MS,
    useNativeReachability: false,
  });
  configured = true;
  return true;
}

/** Test seam: lets a test configure again from a clean state. */
export function resetReachabilityForTests() {
  configured = false;
}
