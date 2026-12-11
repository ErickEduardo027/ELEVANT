import { createMonitoringApi } from './monitoringApi.mjs';

// Planificación when the server fails the day's read (10 de diciembre de 2026): the day of createMonitoringApi, with
// GET occ/planning answered by a 500 Problem Details that carries a traceId, as the API's exception handler writes it.
// The page shows its recoverable error, and «Nuevo vuelo» says why it waits instead of staying silent.

/** The W3C trace id of the failed read, as Activity.Current.Id writes it. */
export const PLANNING_FAILURE_TRACE = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

/** The Problem Details of the failed read: a code no area knows, so the screen says the server failed. */
export const PLANNING_SERVER_ERROR = Object.freeze({
  type: 'https://tools.ietf.org/html/rfc9110#section-15.6.1', title: 'Internal Server Error', status: 500,
  code: 'internal_error', traceId: PLANNING_FAILURE_TRACE,
});

/** createMonitoringApi with the day's planning read failing on the server; `planningReads` counts the failed reads. */
export function createPlanningFailureApi(options = {}) {
  const api = createMonitoringApi(options);
  const base = api.handle;
  api.handle = (request, url) => {
    if (request.method() === 'GET' && url.pathname === '/api/v1/occ/planning') {
      api.planningReads += 1;
      return { status: 500, json: PLANNING_SERVER_ERROR };
    }
    return base(request, url);
  };
  return api;
}
