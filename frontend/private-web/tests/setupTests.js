import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

globalThis.__nextRouterMock = {
  push: href => {
    window.history.pushState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  },
  replace: href => {
    window.history.replaceState({}, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  },
  refresh: () => {}, back: () => {}, forward: () => {},
};

// Next 16 syncs a native history call made with Next's own shape (`null` state, «Native History API») into
// usePathname and useSearchParams, without a request for the route (useAppSearchParams: `shallow`). The mock below
// reads the location on popstate, so such a call announces itself the same way. Calls with any other state (the
// tests' own `replaceState({}, …)`) stay silent, as before. Tests in the node environment have no window.
for (const method of typeof window === 'undefined' ? [] : ['pushState', 'replaceState']) {
  const native = window.history[method].bind(window.history);
  window.history[method] = (state, unused, url) => {
    native(state, unused, url);
    if (state == null) window.dispatchEvent(new PopStateEvent('popstate'));
  };
}

vi.mock('next/navigation', async () => {
  const React = await import('react');
  const subscribe = listener => {
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  };
  const usePath = () => React.useSyncExternalStore(
    subscribe, () => window.location.pathname, () => '/',
  );
  const useSearch = () => React.useSyncExternalStore(
    subscribe, () => window.location.search, () => '',
  );
  return {
    useRouter: () => globalThis.__nextRouterMock,
    usePathname: usePath,
    useSearchParams: () => new URLSearchParams(useSearch()),
    useParams: () => ({}),
  };
});
