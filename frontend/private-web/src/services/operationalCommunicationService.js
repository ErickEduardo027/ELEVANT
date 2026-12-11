import { ElevantApiError } from '@elevant/api-client';
import { createPrivateWebApiClient } from '../config/elevantApiClient';
import { handleUnauthorizedResponse, readSession } from '../features/auth/authService';
import { problemMessage } from './problemMessages';

function client() {
  return createPrivateWebApiClient({ getAccessToken: () => readSession()?.token });
}

function safeError(error) {
  if (error?.name === 'AbortError') return error;
  if (error instanceof ElevantApiError) {
    if (error.status === 401) {
      handleUnauthorizedResponse({ status: 401 });
      return new Error('La sesión expiró. Inicia sesión nuevamente.');
    }
    if (error.status === 403) return Object.assign(new Error('No tienes acceso a esta conversación o notificación.'), { status: 403 });
    if (error.status === 404) return new Error('La operación ya no está disponible para tu cuenta.');
    if (error.status === 409) return new Error('El mensaje entró en conflicto. Actualiza la conversación.');
  }
  // 10-dic: only a call without an answer asks to check the connection; a 5xx says the server failed, with its reference.
  return Object.assign(new Error(problemMessage(error, {}, { register: 'tu',
    fallback: 'No fue posible completar la solicitud. Comprueba la conexión e intenta nuevamente.' })),
  typeof error?.status === 'number' ? { status: error.status } : {});
}

async function guarded(request) {
  try { return await request(); } catch (error) { throw safeError(error); }
}

export const loadOperationalConversations = (stationId, { signal } = {}) =>
  guarded(() => client().getOperationalConversations(stationId, { signal }));

export const loadOperationalMessages = (operationId, { signal } = {}) =>
  guarded(() => client().getOperationalMessages(operationId, { signal }));

export const sendOperationalMessage = (operationId, content, idempotencyKey, { signal } = {}) =>
  guarded(() => client().sendOperationalMessage(operationId, { content }, idempotencyKey, undefined, { signal }));

export const loadOperationalNotifications = ({ signal } = {}) =>
  guarded(() => client().getOperationalNotifications({ signal }));

export const setOperationalNotificationRead = (notificationId, read, { signal } = {}) =>
  guarded(() => client().setOperationalNotificationRead(notificationId, read, { signal }));

// On-screen alerts of Human Resources, Contracts and Finance (ADR-0019).
export const loadDepartmentNotifications = ({ signal } = {}) =>
  guarded(() => client().getDepartmentNotifications({ signal }));

export const setDepartmentNotificationRead = (notificationId, read, { signal } = {}) =>
  guarded(() => client().setDepartmentNotificationRead(notificationId, read, { signal }));
