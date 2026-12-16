import * as Crypto from 'expo-crypto';
import type {
  OperationDocumentKind,
  OperationDocumentsResponse,
  OperationSignatureRole,
  RampCharterResponse,
  RampChecklistAnswerRequest,
  RampExecutionResponse,
  TransitionRampOperationServiceRequest,
} from '@elevant/api-client';
import { createMobileAgentApiClient } from '../config/elevant-api';
import {
  DAMAGE_MARK_REFUSED,
  enqueueFlightReportCommand,
  pendingFor,
  readFlightReportOutbox,
  updateFlightReportItem,
  WALKAROUND_PHOTO_UNAVAILABLE,
  WALKAROUND_PHOTO_UNREADABLE,
  type FlightReportCommand,
  type FlightReportOutboxItem,
  type OperationQueue,
} from '../synchronization/flight-report-outbox';
import { serverNow } from '../synchronization/server-clock';
import { forgetWalkaroundPhoto, keepWalkaroundPhoto, readWalkaroundPhoto } from '../storage/walkaround-photos';
import {
  readLegacyRampCommandsIfCurrent,
  removeLegacyRampCommandIfCurrent,
  removeRampChecklistDraftIfCurrent,
  type LegacyRampCommand,
} from '../storage/mobile-session';
import {
  getMobileSessionIdentity,
  getMobileSessionRequestContext,
  rejectMobileSessionRequest,
  type MobileSessionRequestContext,
} from './mobile-auth';
import { registerCurrentMobileDevice } from './mobile-device';
import { asMobileServiceError, MobileServiceError } from './mobile-service-error';

export type FlightReportSnapshot = Readonly<{
  items: readonly FlightReportOutboxItem[];
  syncing: boolean;
  /** Last server answer per operation, so the screen shows confirmed data before re-reading. */
  confirmed: Readonly<Record<string, RampExecutionResponse>>;
  /** Last forms read or written per operation (ADR-0032). */
  documents: Readonly<Record<string, OperationDocumentsResponse>>;
  /** Last charter read or written per operation (ADR-0033). */
  charters: Readonly<Record<string, RampCharterResponse>>;
  /**
   * How many start, service, charge and checklist commands ELEVANT confirmed per operation since the app started
   * (3-I): a screen re-reads the operation when its number moves.
   */
  revisions: Readonly<Record<string, number>>;
  issue?: MobileServiceError;
}>;

type Listener = (snapshot: FlightReportSnapshot) => void;
const listeners = new Set<Listener>();
let snapshot: FlightReportSnapshot = { items: [], syncing: false, confirmed: {}, documents: {}, charters: {}, revisions: {} };
let running: Promise<void> | null = null;
let again = false;
/** Why the last pass of the queue stopped before its end (no signal, a revoked session…), if it did. */
let lastStop: MobileServiceError | undefined;

/** What happened to a command in the last passes, for the screen that waits for it (3-I). */
type CommandOutcome =
  | Readonly<{ state: 'sent'; result: unknown }>
  | Readonly<{ state: 'blocked'; issue: MobileServiceError }>
  | Readonly<{ state: 'waiting'; issue?: MobileServiceError }>;
const outcomes = new Map<string, CommandOutcome>();
const MAXIMUM_OUTCOMES = 200;
/**
 * CN-53: how long a screen waits for ELEVANT's answer to a command it sent. After it the command shows as saved on the
 * device (it is, with its key) and the queue sends it on its own, however long the queue takes.
 */
export const FLIGHT_REPORT_SCREEN_WAIT_MS = 20_000;
/**
 * CN-53: how many screens wait for each command right now. Only their answers are kept: a command nobody waits for any
 * more (every screen gave up after FLIGHT_REPORT_SCREEN_WAIT_MS, or got its answer) reaches the screens through the queue
 * (the items and the revisions). Counted per waiter, so one screen giving up never takes the answer from another screen
 * that sends the same key again.
 */
const waiters = new Map<string, number>();
/** Accounts whose commands reserved by an older version were already moved into the queue. */
const importedAccounts = new Set<string>();

function publish(change: Partial<FlightReportSnapshot>) {
  snapshot = { ...snapshot, ...change };
  for (const listener of listeners) listener(snapshot);
}

function remember(idempotencyKey: string, outcome: CommandOutcome) {
  const key = idempotencyKey.toLowerCase();
  outcomes.delete(key);
  if (!waiters.has(key)) return;
  outcomes.set(key, outcome);
  while (outcomes.size > MAXIMUM_OUTCOMES) outcomes.delete(outcomes.keys().next().value as string);
}

/** CN-53: a screen starts waiting for this command. */
function waitFor(key: string) {
  waiters.set(key, (waiters.get(key) ?? 0) + 1);
}

/** CN-53: a screen stops waiting for this command; once nobody waits, what the queue learns about it is not kept. */
function stopWaiting(key: string) {
  const left = (waiters.get(key) ?? 1) - 1;
  if (left > 0) {
    waiters.set(key, left);
    return;
  }
  waiters.delete(key);
  outcomes.delete(key);
}

/**
 * Whether the queue's run ended within `waitMs` (CN-53). When it did not, it keeps running on its own; a run that fails
 * in time fails here as it did before.
 */
async function flushedWithin(waitMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), waitMs); });
  try {
    return await Promise.race([flushFlightReport().then(() => true as const), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** The queue and its sync state; the listener gets the current value at once. */
export function subscribeFlightReport(listener: Listener) {
  listeners.add(listener);
  listener(snapshot);
  return () => { listeners.delete(listener); };
}

/** The current snapshot, for code that cannot subscribe (the hand-off check, 3-N06). */
export function currentFlightReportSnapshot() {
  return snapshot;
}

export async function refreshFlightReportQueue() {
  const identity = await getMobileSessionIdentity();
  publish({ items: await readFlightReportOutbox(identity.session.actor.accountId) });
}

/** What the queue of this account holds for one operation, read from the device. */
export async function readOperationQueue(operationId: string): Promise<OperationQueue> {
  const identity = await getMobileSessionIdentity();
  const items = await readFlightReportOutbox(identity.session.actor.accountId);
  publish({ items });
  return pendingFor(items, operationId);
}

/**
 * Saves a tap in this account's queue with the session's identity only (S3): it never waits for a renewal, so without
 * signal and with the access token expired the tap is still kept, and it goes out once the session renews. A tap it
 * cannot keep says why (N6): a session that ended is thrown as such (`session_expired`, `unauthenticated`; the queue
 * takes nothing without one, D-N5) and a failure of the device's storage as `storage_unavailable`.
 */
async function enqueue(command: FlightReportCommand) {
  const identity = await getMobileSessionIdentity();
  let items: readonly FlightReportOutboxItem[];
  try {
    items = await enqueueFlightReportCommand(identity.session.actor.accountId, command, Crypto.randomUUID(),
      serverNow());
  } catch {
    throw new MobileServiceError('storage_unavailable');
  }
  publish({ items });
  void flushFlightReport();
}

export type QueuedSend =
  | Readonly<{ state: 'sent'; result: unknown; idempotencyKey: string }>
  | Readonly<{ state: 'queued'; idempotencyKey: string; issue?: MobileServiceError }>;

const sessionFailure = (issue: MobileServiceError) =>
  issue.code === 'unauthenticated' || issue.code === 'forbidden' || issue.code === 'session_expired';

/**
 * Saves a command on the device and sends the queue at once (3-I). Answers ELEVANT's result when it arrived, or that
 * the command waits on the device (no signal, ELEVANT unavailable, an earlier command of the operation still waiting);
 * it then goes out on its own. A refusal is thrown as the error its Problem Details code explains, and with
 * `discardRefused` it leaves the queue: the agent saw it on the screen that sent it. A revoked session is thrown
 * as well. With `idempotencyKey` a command already in the queue is sent again, never a second one. CN-53: the screen
 * waits FLIGHT_REPORT_SCREEN_WAIT_MS at most; a command ELEVANT has not answered by then waits on the device, and a
 * refusal that comes later stays in «Sincronización», since no screen showed it.
 */
export async function sendFlightReportCommand(command: FlightReportCommand, options: Readonly<{
  idempotencyKey?: string; replaces?: string; discardRefused?: boolean;
}> = {}): Promise<QueuedSend> {
  // The command is kept on the device before anything waits for the network or a renewal (S3).
  const identity = await getMobileSessionIdentity();
  const accountId = identity.session.actor.accountId;
  const idempotencyKey = (options.idempotencyKey ?? Crypto.randomUUID()).toLowerCase();
  // The same key sent again: this screen waits for it as well, and an answer kept for nobody is not reused.
  if (!waiters.has(idempotencyKey)) outcomes.delete(idempotencyKey);
  waitFor(idempotencyKey);
  let outcome: CommandOutcome | undefined;
  let finished: boolean;
  try {
    publish({ items: await enqueueFlightReportCommand(accountId, command, idempotencyKey, serverNow(), options.replaces) });
    finished = await flushedWithin(FLIGHT_REPORT_SCREEN_WAIT_MS);
    outcome = outcomes.get(idempotencyKey);
  } finally {
    stopWaiting(idempotencyKey);
  }
  if (!finished && outcome?.state !== 'sent' && outcome?.state !== 'blocked') {
    // CN-53: the queue is still on its way (a connection that hangs after airplane mode, a long run): the command is
    // on the device with its key and goes out on its own; the screen learns the answer from the queue.
    const issue = outcome?.issue;
    if (issue && sessionFailure(issue)) throw issue;
    return { state: 'queued', idempotencyKey, ...(issue ? { issue } : {}) };
  }
  if (outcome?.state === 'sent') return { state: 'sent', result: outcome.result, idempotencyKey };
  if (outcome?.state === 'blocked') {
    if (options.discardRefused) publish({ items: await updateFlightReportItem(accountId, idempotencyKey, 'remove') });
    throw outcome.issue;
  }
  const issue = outcome?.issue ?? lastStop;
  if (issue && sessionFailure(issue)) throw issue;
  return { state: 'queued', idempotencyKey, ...(issue ? { issue } : {}) };
}

/** «Ahora» on a milestone: saved on the device at once, sent when there is signal (ADR-0031). */
export const recordMilestone = (operationId: string, code: string, occurredAt: Date, timeZone?: string) =>
  enqueue({ kind: 'milestone', operationId, code, occurredAt: occurredAt.toISOString(), ...(timeZone ? { timeZone } : {}) });

export const saveFlightData = (operationId: string, data: Omit<Extract<FlightReportCommand, { kind: 'flightData' }>,
  'kind' | 'operationId'>) => enqueue({ kind: 'flightData', operationId, ...data });

/** Reads the forms of the operation; without signal the last copy stays on screen. */
export async function loadOperationDocuments(operationId: string): Promise<OperationDocumentsResponse> {
  const documents = await readWithSession(client => client.getRampOperationDocuments(operationId));
  publish({ documents: { ...snapshot.documents, [operationId]: documents } });
  return documents;
}

/**
 * A signature drawn on the tablet against the content the signer read. Saved on the device and
 * sent with signal; if the form changed meanwhile the server refuses it and it waits in
 * «Sincronización» to be signed again.
 */
export const signDocument = (operationId: string, documentKind: OperationDocumentKind, role: OperationSignatureRole,
  signerName: string, documentSha256: string, strokes: readonly (readonly number[])[], signerIdentification?: string) =>
  enqueue({ kind: 'signature', operationId, documentKind, role, signerName, documentSha256, strokes,
    ...(signerIdentification ? { signerIdentification } : {}) });

/** The charter of the operation: carrier data and the services it can add at the base tariff (ADR-0033). */
export async function loadCharter(operationId: string): Promise<RampCharterResponse> {
  const charter = await readWithSession(client => client.getRampCharter(operationId));
  publish({ charters: { ...snapshot.charters, [operationId]: charter } });
  return charter;
}

/** A service the carrier asks for, priced by Finance's base tariff; saved on the device first. */
export const addCharterService = (operationId: string, serviceDefinitionId: string, quantity: number) =>
  enqueue({ kind: 'charterService', operationId, serviceDefinitionId, quantity });

export const saveCharterDetails = (operationId: string, carrierAddress: string | null, chargesPayableBy: string | null) =>
  enqueue({ kind: 'charterDetails', operationId, carrierAddress, chargesPayableBy });

/** A damage marked on the silhouette, with its photo kept on the device until it is sent. */
export async function markDamage(operationId: string, mark: Readonly<{ x: number; y: number; note: string }>,
  photo?: Readonly<{ uri: string; contentType: 'image/jpeg' | 'image/png' }>) {
  const markId = Crypto.randomUUID();
  const fileUri = photo ? keepWalkaroundPhoto(photo.uri, markId, photo.contentType) : null;
  // 3-N18: the tablet's clock corrected by ELEVANT's, so a tablet that runs ahead is not refused.
  await enqueue({ kind: 'damageMark', operationId, markId, x: mark.x, y: mark.y, note: mark.note.trim(),
    reportedAt: serverNow().toISOString() });
  if (photo && fileUri) await enqueue({ kind: 'damagePhoto', operationId, markId, fileUri, contentType: photo.contentType });
  return markId;
}

/** Sends pending commands in order; a single run at a time, re-run if something arrived meanwhile. */
export function flushFlightReport(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      lastStop = await flushOnce();
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

/** Without signal, or once the session is gone, nothing else can be sent in this pass. */
function stopsTheQueue(issue: MobileServiceError) {
  return issue.code === 'network_unavailable' || issue.code === 'request_timeout' || sessionFailure(issue) ||
    issue.code === 'cancelled' || issue.code === 'device_conflict' || issue.code === 'device_in_use' ||
    issue.code === 'device_revoked' || issue.code === 'storage_unavailable';
}

/** ELEVANT answered «no» (closed operation, impossible time, malformed command): never retried blindly. */
function isRefusal(issue: MobileServiceError) {
  if (issue.code === 'not_found' || issue.code === 'conflict') return true;
  const status = issue.status;
  return status !== undefined && status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 408 &&
    status !== 429;
}

/**
 * The text «Sincronización» shows for a command ELEVANT refused (3-I, 3-F: a released assignment). A photo's «not
 * found» may also be its mark, which ELEVANT does not have.
 */
function refusalMessage(command: FlightReportCommand, issue: MobileServiceError) {
  if (issue.code !== 'not_found') return issue.message;
  return command.kind === 'damagePhoto'
    ? 'ELEVANT no tiene la marca de este daño o la operación ya no está a tu cargo: descarta la foto.'
    : 'Se liberó tu asignación o la operación ya no está a tu cargo.';
}

/** A walk-around mark of an operation, as the key its photo shares. */
function markOf(command: Extract<FlightReportCommand, { kind: 'damageMark' | 'damagePhoto' }>) {
  return `${command.operationId.toLowerCase()}:${command.markId.toLowerCase()}`;
}

const bump = (operationId: string) => ({
  revisions: { ...snapshot.revisions, [operationId]: (snapshot.revisions[operationId] ?? 0) + 1 },
});

type ApiClient = ReturnType<typeof createMobileAgentApiClient>;
type SendContext = Readonly<{ client: ApiClient; installationId: string; sessionId: string; accountId: string }>;

/** The credential one pass (or one read) sends with; a renewal of the same session replaces it once (S3). */
type SessionPass = { context: MobileSessionRequestContext; client: ApiClient; renewed: boolean };
/** Why a request of a pass failed; `stop` when nothing else can go out with the session's credential now. */
type PassFailure = Readonly<{ issue: MobileServiceError; stop: boolean }>;

const clientFor = (context: MobileSessionRequestContext) =>
  createMobileAgentApiClient({ getAccessToken: () => context.accessToken });

/**
 * Runs one request with the pass's credential. ELEVANT's refusal of that credential goes to the session first (S3):
 * when the same session holds a renewed credential the request runs once more with it, and the rest of the pass uses
 * it. A session that ended, or a refused credential that cannot be renewed now (no signal, ELEVANT busy), stops the
 * pass with its failure.
 */
async function withSessionRetry<T>(pass: SessionPass, request: () => Promise<T>):
  Promise<Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; failure: PassFailure }>> {
  for (;;) {
    try {
      return { ok: true, value: await request() };
    } catch (error) {
      const issue = asMobileServiceError(error);
      if (issue.code !== 'unauthenticated' && issue.code !== 'forbidden') {
        return { ok: false, failure: { issue, stop: false } };
      }
      let rejected: boolean | 'retry';
      try {
        rejected = await rejectMobileSessionRequest(pass.context, issue);
      } catch (renewalFailure) {
        return { ok: false, failure: { issue: asMobileServiceError(renewalFailure), stop: true } };
      }
      if (rejected !== 'retry' || pass.renewed) return { ok: false, failure: { issue, stop: true } };
      pass.renewed = true;
      try {
        const renewed = await getMobileSessionRequestContext();
        if (renewed.sessionId !== pass.context.sessionId) {
          return { ok: false, failure: { issue: new MobileServiceError('cancelled'), stop: true } };
        }
        pass.context = renewed;
        pass.client = clientFor(renewed);
      } catch (contextError) {
        return { ok: false, failure: { issue: asMobileServiceError(contextError), stop: true } };
      }
    }
  }
}

/** One read with the session's credential, sent once more when the session renewed a refused one (S3). */
async function readWithSession<T>(read: (client: ApiClient) => Promise<T>): Promise<T> {
  const context = await getMobileSessionRequestContext();
  const pass: SessionPass = { context, client: clientFor(context), renewed: false };
  const outcome = await withSessionRetry(pass, () => read(pass.client));
  if (outcome.ok) return outcome.value;
  throw outcome.failure.issue;
}

/** Sends one command; answers ELEVANT's result and what the snapshot learns from it. */
async function send(item: FlightReportOutboxItem, { client, installationId, sessionId, accountId }: SendContext):
  Promise<Readonly<{ result: unknown; change: Partial<FlightReportSnapshot> }>> {
  const command = item.command;
  const key = item.idempotencyKey;
  switch (command.kind) {
    case 'milestone': {
      const result = await client.recordRampMilestone(command.operationId, command.code, command.occurredAt,
        installationId, key);
      return { result, change: { confirmed: { ...snapshot.confirmed, [command.operationId]: result } } };
    }
    case 'flightData': {
      const result = await client.updateRampFlightData(command.operationId, {
        passengersIn: command.passengersIn, passengersOut: command.passengersOut, mtowKg: command.mtowKg,
        aircraftRegistration: command.aircraftRegistration,
        // 3-B: only a chosen type travels, so a command without it keeps the body (and the hash) of older versions.
        ...(command.aircraftTypeId ? { aircraftTypeId: command.aircraftTypeId } : {}) },
      installationId, key);
      return { result, change: { confirmed: { ...snapshot.confirmed, [command.operationId]: result } } };
    }
    case 'charterService':
    case 'charterDetails': {
      const charter = command.kind === 'charterService'
        ? await client.addRampCharterService(command.operationId, { serviceDefinitionId: command.serviceDefinitionId,
          quantity: command.quantity }, installationId, key)
        : await client.updateRampCharterDetails(command.operationId, { carrierAddress: command.carrierAddress,
          chargesPayableBy: command.chargesPayableBy }, installationId, key);
      return { result: charter, change: { charters: { ...snapshot.charters, [command.operationId]: charter } } };
    }
    case 'signature':
    case 'damageMark': {
      const documents = command.kind === 'signature'
        ? await client.signRampOperationDocument(command.operationId, command.documentKind as OperationDocumentKind,
          command.role as OperationSignatureRole, { signerName: command.signerName, documentSha256: command.documentSha256,
            strokes: command.strokes, ...(command.signerIdentification ? { signerIdentification: command.signerIdentification } : {}) },
          installationId, key)
        : await client.recordRampDamageMark(command.operationId, command.markId, { x: command.x, y: command.y,
          note: command.note, reportedAt: command.reportedAt }, installationId, key);
      return { result: documents, change: { documents: { ...snapshot.documents, [command.operationId]: documents } } };
    }
    case 'damagePhoto': {
      const documents = await client.attachRampDamagePhoto(command.operationId, command.markId,
        await readKeptPhoto(command.fileUri), command.contentType, installationId);
      forgetWalkaroundPhoto(command.fileUri);
      return { result: documents, change: { documents: { ...snapshot.documents, [command.operationId]: documents } } };
    }
    case 'start': {
      // A start an older version reserved has no tapped time: it travels without a body, as it first did.
      const result = await client.startRampOperation(command.operationId, installationId, key, undefined,
        command.occurredAt ? { startedAt: command.occurredAt } : undefined);
      if (result.operation.id.toLowerCase() !== command.operationId.toLowerCase())
        throw new MobileServiceError('malformed_response');
      return { result, change: bump(command.operationId) };
    }
    case 'serviceTransition': {
      const request: TransitionRampOperationServiceRequest = {
        targetStatus: command.targetStatus,
        ...(command.executedQuantity === null ? {} : { executedQuantity: command.executedQuantity }),
        ...(command.note === null ? {} : { note: command.note }),
        ...(command.occurredAt === null ? {} : { occurredAt: command.occurredAt }),
      };
      const result = await client.transitionRampOperationService(command.operationId, command.serviceId, request,
        installationId, key);
      return { result, change: bump(command.operationId) };
    }
    case 'serviceCharge': {
      const result = await client.applyRampServiceCharge(command.operationId, command.serviceId,
        { chargeId: command.chargeId, action: command.action }, installationId, key);
      return { result, change: bump(command.operationId) };
    }
    case 'checklistSubmit': {
      const result = await client.submitRampOperationChecklist(command.operationId, {
        checklistId: command.checklistId,
        answers: command.answers.map(answer => ({ ...answer }) as RampChecklistAnswerRequest),
      }, installationId, key);
      try {
        await removeRampChecklistDraftIfCurrent(sessionId, accountId, command.operationId, command.checklistId);
      } catch {
        // The draft is a convenience; ELEVANT already holds the answers.
      }
      return { result, change: bump(command.operationId) };
    }
    case 'chatMessage': {
      const result = await client.sendOperationalMessage(command.operationId, { content: command.content }, key,
        installationId);
      return { result, change: {} };
    }
  }
}

/** The photo kept on the device for its mark; a copy that cannot be read is not sent again and again (3-N06). */
async function readKeptPhoto(fileUri: string) {
  try {
    return await readWalkaroundPhoto(fileUri);
  } catch {
    throw new MobileServiceError('request_failed', { problemCode: WALKAROUND_PHOTO_UNREADABLE, retryable: false });
  }
}

/**
 * One pass over the queue, first in first out per operation (3-I): without signal or with a revoked session it stops;
 * a photo ELEVANT cannot store now does not hold anything back, and the agent may discard it (3-N06); any other
 * failure holds only the rest of its operation (a refused start too, since nothing of the operation can follow it); a
 * refusal, or a photo the device cannot read, waits in «Sincronización» for the agent. A command whose credential
 * ELEVANT refused goes out once more when the session renews it (S3). Answers why it stopped, if it did.
 */
async function flushOnce(): Promise<MobileServiceError | undefined> {
  let context;
  try { context = await getMobileSessionRequestContext(); } catch (error) { return asMobileServiceError(error); }
  const accountId = context.session.actor.accountId;
  await importLegacyCommands(context.sessionId, accountId);
  const items = await readFlightReportOutbox(accountId);
  if (!items.some(item => item.state === 'pending')) { publish({ items, syncing: false, issue: undefined }); return undefined; }
  publish({ items, syncing: true });
  const pass: SessionPass = { context, client: clientFor(context), renewed: false };
  const registered = await withSessionRetry(pass, () => registerCurrentMobileDevice(pass.context));
  if (!registered.ok) {
    publish({ syncing: false, issue: registered.failure.issue });
    return registered.failure.issue;
  }
  const installationId = registered.value.installationId;
  const held = new Map<string, MobileServiceError | undefined>();
  /** The walk-around marks ELEVANT refused (blocked in the queue or in this pass): their photos are not sent. */
  const refusedMarks = new Set<string>();
  let lastIssue: MobileServiceError | undefined;
  for (const item of items) {
    const operationId = item.command.operationId.toLowerCase();
    if (item.state === 'blocked') {
      if (item.command.kind === 'start' && !held.has(operationId)) held.set(operationId, undefined);
      if (item.command.kind === 'damageMark') refusedMarks.add(markOf(item.command));
      continue;
    }
    if (held.has(operationId)) {
      remember(item.idempotencyKey, { state: 'waiting', issue: held.get(operationId) });
      continue;
    }
    if (item.command.kind === 'damagePhoto' && refusedMarks.has(markOf(item.command))) {
      // ELEVANT would answer «not found»: the photo has no mark to attach to. It waits, explained, to be discarded.
      const issue = new MobileServiceError('conflict', { problemCode: DAMAGE_MARK_REFUSED });
      const next = await updateFlightReportItem(accountId, item.idempotencyKey, 'block', issue.message,
        issue.problemCode);
      remember(item.idempotencyKey, { state: 'blocked', issue });
      publish({ items: next, issue });
      continue;
    }
    const sent = await withSessionRetry(pass, () => send(item, {
      client: pass.client, installationId, sessionId: pass.context.sessionId, accountId,
    }));
    if (sent.ok) {
      const { result, change } = sent.value;
      const next = await updateFlightReportItem(accountId, item.idempotencyKey, 'remove');
      remember(item.idempotencyKey, { state: 'sent', result });
      publish({ items: next, ...change });
      continue;
    }
    const { issue, stop } = sent.failure;
    lastIssue = issue;
    if (stop || stopsTheQueue(issue)) {
      const next = await updateFlightReportItem(accountId, item.idempotencyKey, 'attempt', issue.message,
        issue.problemCode);
      remember(item.idempotencyKey, { state: 'waiting', issue });
      publish({ items: next, syncing: false, issue });
      return issue;
    }
    // A refusal, or a photo the device cannot read: sending it again cannot help, it waits for the agent.
    if (isRefusal(issue) || issue.problemCode === WALKAROUND_PHOTO_UNREADABLE) {
      const next = await updateFlightReportItem(accountId, item.idempotencyKey, 'block',
        refusalMessage(item.command, issue), issue.problemCode, issue.reasons);
      remember(item.idempotencyKey, { state: 'blocked', issue });
      if (item.command.kind === 'start') held.set(operationId, issue);
      if (item.command.kind === 'damageMark') refusedMarks.add(markOf(item.command));
      publish({ items: next, issue });
      continue;
    }
    // ELEVANT could not take it now (5xx, 429, an unreadable answer): it is sent again later. A photo holds nothing
    // back and says so: the agent may discard it in «Sincronización» to hand the operation off without it (3-N06).
    const photo = item.command.kind === 'damagePhoto';
    const waiting = photo ? new MobileServiceError(issue.code, { problemCode: WALKAROUND_PHOTO_UNAVAILABLE }) : issue;
    const next = await updateFlightReportItem(accountId, item.idempotencyKey, 'attempt', waiting.message,
      waiting.problemCode);
    remember(item.idempotencyKey, { state: 'waiting', issue });
    if (!photo) held.set(operationId, issue);
    publish({ items: next, issue });
  }
  publish({ syncing: false, issue: lastIssue });
  return undefined;
}

const SERVICE_TARGETS = new Set(['InProgress', 'Completed', 'NotPerformed', 'Exception']);
const ANSWER_VALUES = new Set(['Ok', 'NotApplicable', 'NotOk']);
const LEGACY_ORDER: Readonly<Record<LegacyRampCommand['kind'], number>> = {
  start: 0, serviceTransition: 1, serviceCharge: 2, checklistSubmit: 3, chatMessage: 4,
};

function parsePayload(payload: string | undefined): Record<string, unknown> | null {
  if (payload === undefined) return null;
  try {
    const value: unknown = JSON.parse(payload);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** A reservation of an older version as the queue command that sends exactly the same body. */
export function commandFromLegacy(entry: LegacyRampCommand): FlightReportCommand | null {
  const operationId = entry.operationId;
  if (entry.kind === 'start') return { kind: 'start', operationId, occurredAt: null };
  if (entry.kind === 'chatMessage')
    return entry.payload ? { kind: 'chatMessage', operationId, content: entry.payload } : null;
  const payload = parsePayload(entry.payload);
  if (!payload) return null;
  if (entry.kind === 'serviceTransition') {
    const targetStatus = payload.targetStatus;
    if (!entry.serviceId || typeof targetStatus !== 'string' || !SERVICE_TARGETS.has(targetStatus)) return null;
    return {
      kind: 'serviceTransition', operationId, serviceId: entry.serviceId,
      targetStatus: targetStatus as Extract<FlightReportCommand, { kind: 'serviceTransition' }>['targetStatus'],
      executedQuantity: typeof payload.executedQuantity === 'number' ? payload.executedQuantity : null,
      note: typeof payload.note === 'string' ? payload.note : null, occurredAt: null,
    };
  }
  if (entry.kind === 'serviceCharge') {
    const { chargeId, action } = payload;
    if (!entry.serviceId || typeof chargeId !== 'string' || (action !== 'Apply' && action !== 'Remove')) return null;
    return { kind: 'serviceCharge', operationId, serviceId: entry.serviceId, chargeId, action };
  }
  const { checklistId, answers } = payload;
  if (typeof checklistId !== 'string' || !Array.isArray(answers) || answers.length === 0) return null;
  const parsed: { itemId: string; value: string; note?: string }[] = [];
  for (const answer of answers) {
    if (typeof answer !== 'object' || answer === null) return null;
    const { itemId, value, note } = answer as Record<string, unknown>;
    if (typeof itemId !== 'string' || typeof value !== 'string' || !ANSWER_VALUES.has(value) ||
      (note !== undefined && typeof note !== 'string')) return null;
    parsed.push({ itemId, value, ...(typeof note === 'string' ? { note } : {}) });
  }
  return { kind: 'checklistSubmit', operationId, checklistId, answers: parsed };
}

/**
 * Moves, once per account, the commands an older version reserved in their own keys (the start, the services, the
 * charges, the checklist and the chat) into the queue with the same key and no tapped time, so their bodies and their
 * receipt hashes are the first ones; then forgets the old reservation. It runs before the first pass sends anything.
 */
async function importLegacyCommands(sessionId: string, accountId: string) {
  const account = accountId.toLowerCase();
  if (importedAccounts.has(account)) return;
  try {
    const legacy = await readLegacyRampCommandsIfCurrent(sessionId, accountId);
    if (legacy.kind !== 'current') return;
    const ordered = [...legacy.commands].sort((left, right) => LEGACY_ORDER[left.kind] - LEGACY_ORDER[right.kind] ||
      transitionRank(left) - transitionRank(right));
    for (const entry of ordered) {
      const command = commandFromLegacy(entry);
      if (!command) continue;
      await enqueueFlightReportCommand(accountId, command, entry.idempotencyKey);
      await removeLegacyRampCommandIfCurrent(sessionId, accountId, entry.storageKey, entry.idempotencyKey);
    }
    importedAccounts.add(account);
  } catch {
    // The reservations stay where they are and the next pass tries again.
  }
}

/** An older version reserved one transition per target status: the service's start goes before its result. */
function transitionRank(entry: LegacyRampCommand) {
  if (entry.kind !== 'serviceTransition') return 0;
  return parsePayload(entry.payload)?.targetStatus === 'InProgress' ? 0 : 1;
}

/** The agent discards a command the server rejected, after reviewing it in «Sincronización». */
export async function discardFlightReportItem(idempotencyKey: string) {
  const identity = await getMobileSessionIdentity();
  const discarded = snapshot.items.find(item => item.idempotencyKey === idempotencyKey);
  if (discarded?.command.kind === 'damagePhoto') forgetWalkaroundPhoto(discarded.command.fileUri);
  publish({ items: await updateFlightReportItem(identity.session.actor.accountId, idempotencyKey, 'remove') });
}

/**
 * The agent sends a command again from «Sincronización». A refused walk-around mark takes along the photo the tablet
 * held back for it: once ELEVANT takes the mark the photo follows it, and if ELEVANT refuses it again the photo waits
 * again, so its card never keeps a refusal that no longer holds.
 */
export async function retryFlightReportItem(idempotencyKey: string) {
  const identity = await getMobileSessionIdentity();
  const accountId = identity.session.actor.accountId;
  let items = await updateFlightReportItem(accountId, idempotencyKey, 'retry');
  const retried = items.find(item => item.idempotencyKey.toLowerCase() === idempotencyKey.toLowerCase())?.command;
  const photos = retried?.kind === 'damageMark'
    ? items.filter(item => item.state === 'blocked' && item.lastCode === DAMAGE_MARK_REFUSED &&
      item.command.kind === 'damagePhoto' && markOf(item.command) === markOf(retried))
    : [];
  for (const photo of photos) items = await updateFlightReportItem(accountId, photo.idempotencyKey, 'retry');
  publish({ items });
  await flushFlightReport();
}

/** Test hook: forgets what the module remembers between tests. */
export function resetFlightReportForTests() {
  snapshot = { items: [], syncing: false, confirmed: {}, documents: {}, charters: {}, revisions: {} };
  outcomes.clear();
  waiters.clear();
  importedAccounts.clear();
  lastStop = undefined;
}

/** Test hook: the commands whose last outcome the module keeps for a screen that waits (CN-53). */
export function flightReportOutcomeKeysForTests(): readonly string[] {
  return [...outcomes.keys()];
}
