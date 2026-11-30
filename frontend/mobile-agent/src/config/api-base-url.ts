function validateBaseUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError('EXPO_PUBLIC_ELEVANT_API_URL must be an absolute URL.');
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new TypeError(
      'EXPO_PUBLIC_ELEVANT_API_URL cannot contain credentials, query parameters, or fragments.',
    );
  }

  const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '10.0.2.2']);
  const developmentLoopback =
    __DEV__ && parsed.protocol === 'http:' && loopbackHosts.has(parsed.hostname);
  if (parsed.protocol !== 'https:' && !developmentLoopback) {
    throw new TypeError('EXPO_PUBLIC_ELEVANT_API_URL must use HTTPS.');
  }

  return value.replace(/\/$/, '');
}

/**
 * The validated ELEVANT API base URL of this build, without a trailing slash. Throws when it is missing or unsafe.
 * Kept free of the API client so the connection probe (CN-38) can read it without loading the client.
 */
export function elevantApiBaseUrl(value: string | undefined = process.env.EXPO_PUBLIC_ELEVANT_API_URL): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError('EXPO_PUBLIC_ELEVANT_API_URL is required to create the ELEVANT API client.');
  }
  return validateBaseUrl(value.trim());
}
