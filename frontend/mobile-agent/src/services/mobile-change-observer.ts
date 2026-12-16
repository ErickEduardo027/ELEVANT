import type { AccountChangeListResponse } from '@elevant/api-client';

export interface MobileChangeContext {
  readonly sessionId: string;
  readonly accountId: string;
  readonly accessToken: string;
}

interface AppStateSource {
  currentState: string | null | undefined;
  addEventListener(event: 'change', listener: (state: string) => void): { remove(): void };
}

/** The part of a SignalR HubConnection the observer uses; the event only says «something changed». */
export interface MobileChangeHub {
  readonly state: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  on(event: 'ChangedV1', listener: () => void): void;
  onreconnected(listener: () => void): void;
}

/**
 * Where a page of the feed starts: after a cursor, at the account's present (`from: 'latest'`, the first read of a
 * session: every screen reads its data through REST anyway) or, for an account with no change yet, at its beginning.
 */
export type MobileChangeStart = { readonly after: string } | { readonly from: 'latest' } | Record<string, never>;

/**
 * Every resource a screen of the tablet listens to. When the first read of a session failed (no signal) or a hint arrived
 * while it was on its way, a change made before the anchor would never be announced: the anchor announces these once,
 * so each screen re-reads through REST.
 */
export const MOBILE_CHANGE_RESOURCES: readonly string[] = [
  'ramp_operations', 'notifications', 'operation_messages', 'ramp_schedule', 'hr_shifts', 'hr_permits',
  'hr_qualifications', 'attendance_draft',
];

interface MobileChangeObserverOptions {
  appState: AppStateSource;
  hubs?: readonly MobileChangeHub[];
  getContext(): Promise<MobileChangeContext>;
  getChanges(context: MobileChangeContext, start: MobileChangeStart): Promise<AccountChangeListResponse>;
  onChanges(resources: readonly string[]): void;
  pollMs?: number;
  /** What an anchor that may have skipped changes announces; by default every resource the tablet listens to. */
  catchUpResources?: readonly string[];
}

/**
 * Foreground REST reconciliation, woken at once by SignalR while the app is open; no claim of
 * Android push while closed. The HTTP cursor, not the socket, acknowledges each change.
 */
export function createMobileChangeObserver({ appState, hubs = [], getContext, getChanges,
  onChanges, pollMs = 25_000, catchUpResources = MOBILE_CHANGE_RESOURCES }: MobileChangeObserverOptions) {
  let running = false;
  let foreground = appState.currentState !== 'background';
  let identity: string | undefined;
  let cursor: string | undefined;
  // Whether a page of this session has been read, so the feed position is known even when the account has no change.
  let anchored = false;
  // Whether a read of this session failed before the anchor: what changed meanwhile is announced once on anchoring.
  let missed = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  let subscription: { remove(): void } | undefined;
  let active: Promise<void> | undefined;
  let dirty = false;
  const starting = new Set<MobileChangeHub>();

  function connectHubs() {
    for (const hub of hubs) {
      if (!running || !foreground || starting.has(hub) || hub.state !== 'Disconnected') continue;
      starting.add(hub);
      void hub.start().catch(() => {}).finally(() => starting.delete(hub));
    }
  }

  function disconnectHubs() {
    for (const hub of hubs) void hub.stop().catch(() => {});
  }

  async function reconcile(): Promise<void> {
    if (!running || !foreground) return;
    if (active) { dirty = true; return active; }
    active = (async () => {
      do {
        dirty = false;
        try {
          const context = await getContext();
          if (!running || !foreground) return;
          const requestIdentity = `${context.accountId}:${context.sessionId}`;
          if (identity !== requestIdentity) {
            identity = requestIdentity; cursor = undefined; anchored = false; missed = false;
          }
          let page: AccountChangeListResponse;
          do {
            let start: MobileChangeStart = {};
            if (cursor) start = { after: cursor };
            else if (!anchored) start = { from: 'latest' };
            const anchoring = !anchored;
            page = await getChanges(context, start);
            const current = await getContext();
            if (!running || !foreground ||
                `${current.accountId}:${current.sessionId}` !== requestIdentity) return;
            // The anchor skips what changed before the head: after a failed read, or with a hint that arrived meanwhile,
            // every screen re-reads once.
            if (anchoring && (missed || dirty)) {
              missed = false;
              onChanges(catchUpResources);
            } else if (page.changes.length > 0) onChanges([...new Set(page.changes.map(item => item.resource))]);
            // An empty page from the present carries the account's head; any other one repeats the cursor it was given.
            if (page.nextCursor) cursor = page.nextCursor;
            anchored = true;
          } while (page.hasMore && running && foreground);
        } catch {
          // A missing session or transient network failure does not acknowledge a page.
          if (!anchored) missed = true;
          return;
        }
      } while (dirty && running && foreground);
    })();
    try { await active; } finally { active = undefined; }
  }

  return {
    reconcile,
    /** A session just began (CN-47/54): connect the hubs and read the feed now instead of waiting for the poll. */
    kick(): Promise<void> {
      if (!running) return Promise.resolve();
      connectHubs();
      return reconcile();
    },
    async start() {
      if (running) return;
      running = true;
      foreground = appState.currentState !== 'background';
      subscription = appState.addEventListener('change', state => {
        const wasForeground = foreground;
        foreground = state === 'active';
        if (foreground && !wasForeground) { connectHubs(); void reconcile(); }
        if (!foreground && wasForeground) disconnectHubs();
      });
      for (const hub of hubs) {
        hub.on('ChangedV1', () => { void reconcile(); });
        hub.onreconnected(() => { void reconcile(); });
      }
      connectHubs();
      interval = setInterval(() => { if (foreground) { connectHubs(); void reconcile(); } }, pollMs);
      await reconcile();
    },
    async stop() {
      running = false;
      if (interval) clearInterval(interval);
      subscription?.remove();
      disconnectHubs();
      identity = undefined;
      cursor = undefined;
      anchored = false;
      missed = false;
    },
  };
}
