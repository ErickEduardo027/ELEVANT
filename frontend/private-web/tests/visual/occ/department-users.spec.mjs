import {
  DEPARTMENT_USERS_PATHS, DEPARTMENT_USER_IDS, DEPARTMENT_USER_RESET, createDepartmentUsersApi,
} from './fixtures/departmentUsersApi.mjs';
import { occRgb, openOccScreen } from './occScreen.mjs';
import { shoot } from '../support/map.mjs';
import { expect, test } from '../support/test.mjs';

// «Usuarios del departamento» of the Centro de Operaciones (lane L1, 10-dic) in Chrome, with a synthetic OCC session
// and a stubbed API (fixtures/departmentUsersApi.mjs): «Restablecer clave» says everything inside its dialog. Until
// 10-dic the reset always failed with a 500 (the API's Identity had no token provider), and its error went to the page
// behind the dialog's veil while the dialog stayed open, idle, and could be sent again. Screenshots for review go to
// test-results/visual as usuarios-departamento-{state}.png. The stub writes nothing.

const PAGE = '/admin-occ/users';
const VIEWPORT = Object.freeze({ width: 1440, height: 900 });
const PASSWORD = 'Synthetic-Reset!2026x';
// What the dialog adds when no answer says whether the reset was applied (the route takes no Idempotency-Key yet).
const UNCONFIRMED = 'Puede que ya esté asignada. Se actualizó la lista. Si aún no se la ha dado a Rosa Prueba, reenvíela '
  + 'con la misma contraseña; si ya se la dio, pregúntele antes si pudo entrar, porque reenviarla reemplaza la clave que '
  + 'haya elegido.';
// An action the row offers is written in the accent; one it cannot offer, in the muted text.
const ACCENT = occRgb('--occ-accent');
const MUTED = occRgb('--occ-muted');

async function openUsers(page, isolation, options) {
  const api = createDepartmentUsersApi(options);
  const main = await openOccScreen(page, isolation, { path: PAGE, api, viewport: VIEWPORT });
  await expect(main.getByRole('heading', { name: 'Usuarios del departamento', exact: true })).toBeVisible();
  await expect(main.getByText('Cargando usuarios…')).toHaveCount(0);
  return { api, main };
}

// The row of a user, found by the email under its name.
const rowOf = (main, email) => main.getByRole('row').filter({ hasText: email });

/** Whether `locator` is what the window shows at its centre: drawn above the dialog's veil, not under it. */
const onTop = locator => locator.evaluate(element => {
  const box = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
});

test.describe('Usuarios del departamento: «Restablecer clave»', () => {
  test('assigns the temporary password and says in the dialog what happens next', async ({ page, isolation }, testInfo) => {
    const { api, main } = await openUsers(page, isolation);
    // An inactive account: the action stays in its place, disabled, with its reason written under it.
    const inactive = rowOf(main, 'ines.prueba@elevant.test');
    const blocked = inactive.getByRole('button', { name: 'Restablecer clave' });
    await expect(blocked).toBeDisabled();
    await expect(blocked).toHaveCSS('color', MUTED);
    await expect(rowOf(main, 'rosa.prueba@elevant.test').getByRole('button', { name: 'Restablecer clave' }))
      .toHaveCSS('color', ACCENT);
    await expect(blocked).toHaveAccessibleDescription(
      'Reactive la cuenta para restablecer su clave: una cuenta inactiva no puede entrar.');
    await expect(inactive.getByText('Reactive la cuenta para restablecer su clave')).toBeVisible();

    const member = rowOf(main, 'rosa.prueba@elevant.test');
    await member.getByRole('button', { name: 'Restablecer clave' }).click();
    const dialog = page.getByRole('dialog', { name: 'Restablecer clave de Rosa Prueba' });
    await expect(dialog).toContainText('Al restablecerla se cierran las sesiones abiertas de Rosa Prueba');
    const field = dialog.getByLabel('Nueva contraseña temporal', { exact: true });
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription(
      'Al menos 14 caracteres con mayúscula, minúscula, número y símbolo; la ñ y las letras con tilde cuentan como símbolo.');

    // «Ñ» is no upper case for the API: the field says what the password lacks, and nothing is sent.
    await field.fill('Ñandu-2026-seguro');
    await dialog.getByRole('button', { name: 'Restablecer', exact: true }).click();
    await expect(dialog.getByText('La contraseña necesita una mayúscula sin tilde (A-Z). La ñ y las letras con tilde '
      + 'cuentan como símbolo, no como letra.', { exact: true })).toBeVisible();
    await shoot(page, testInfo, 'usuarios-departamento-clave-politica');
    expect(api.resets).toEqual([]);

    await field.fill(PASSWORD);
    await dialog.getByRole('button', { name: 'Restablecer', exact: true }).click();
    const done = dialog.getByRole('status');
    await expect(done).toHaveText('Contraseña temporal asignada a Rosa Prueba. Entréguela por un canal autorizado: deberá '
      + 'cambiarla al entrar. Sus sesiones abiertas se cerraron y, si la cuenta estaba bloqueada por intentos fallidos, '
      + 'quedó desbloqueada.');
    expect(await onTop(done)).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Cerrar', exact: true })).toBeFocused();
    expect(api.resets).toEqual([{ id: DEPARTMENT_USER_IDS.member, body: { temporaryPassword: PASSWORD } }]);
    await shoot(page, testInfo, 'usuarios-departamento-clave-asignada');

    // Closed, the page keeps the notice, and the list read again asks Rosa to change it at her next sign-in.
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(main.getByRole('status').filter({ hasText: 'Contraseña temporal asignada' }))
      .toHaveText('Contraseña temporal asignada a Rosa Prueba. Deberá cambiarla al entrar.');
    await expect(member).toContainText('Pendiente de primer acceso');
    await expect(member.getByRole('button', { name: 'Restablecer clave' })).toBeFocused();
    await shoot(page, testInfo, 'usuarios-departamento-lista');
  });

  test('stays busy while it runs, sends once and shows a server failure inside the dialog', async ({ page, isolation }, testInfo) => {
    const { api, main } = await openUsers(page, isolation, { reset: 'server-error', hold: true });
    await rowOf(main, 'agente.uno@elevant.test').getByRole('button', { name: 'Restablecer clave' }).click();
    const dialog = page.getByRole('dialog', { name: 'Restablecer clave de Agente Prueba Uno' });
    await dialog.getByRole('button', { name: 'Generar contraseña' }).click();
    const field = dialog.getByLabel('Nueva contraseña temporal', { exact: true });
    const generated = await field.inputValue();
    expect(generated).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{16}$/);

    // A double click sends one reset; while it runs nothing in the dialog answers, Escape and Enter included.
    await dialog.getByRole('button', { name: 'Restablecer', exact: true }).dblclick();
    const busy = dialog.getByRole('button', { name: 'Restableciendo…', exact: true });
    await expect(busy).toBeDisabled();
    // Held (aria-disabled), not disabled: Chrome would move the focus of a disabled control to the page behind.
    await expect(busy).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Cancelar', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Generar contraseña', exact: true })).toBeDisabled();
    await expect(field).toHaveAttribute('readonly', '');
    await expect(field).toBeEnabled();
    await expect(dialog).toHaveAttribute('aria-busy', 'true');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(busy).toBeFocused();
    await shoot(page, testInfo, 'usuarios-departamento-clave-ocupado');
    await expect.poll(() => api.resets.length).toBe(1);

    api.releaseReset();
    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText('No se pudo restablecer la clave por un fallo del servidor, no de su conexión. Inténtelo '
      + 'de nuevo en unos minutos; si se repite, avise a soporte.');
    // In the dialog, above its veil, as a failure: the page behind writes no alert of its own, nor the server's title.
    await expect(alert).toHaveAttribute('data-tone', 'danger');
    expect(await onTop(alert)).toBe(true);
    await expect(main.getByRole('alert')).toHaveCount(1);
    await expect(page.getByText('An unexpected error occurred.')).toHaveCount(0);
    await expect(page.getByText(/revise la conexión|no se sabe/i)).toHaveCount(0);
    // The focus goes to the password, which reads the reason first; it stays for the next attempt.
    await expect(field).toBeFocused();
    await expect(field).toHaveAccessibleDescription(/^No se pudo restablecer la clave por un fallo del servidor/);
    await expect(field).toHaveValue(generated);
    await expect(dialog.getByRole('button', { name: 'Restablecer', exact: true })).toBeEnabled();
    await expect(dialog).not.toHaveAttribute('aria-busy', 'true');
    await shoot(page, testInfo, 'usuarios-departamento-clave-error-servidor');
    expect(api.resets).toEqual([{ id: DEPARTMENT_USER_IDS.rampAgent, body: { temporaryPassword: generated } }]);
  });

  test('says when the result is unknown, re-reads the list and keeps the password to send again', async ({ page, isolation }, testInfo) => {
    const { api, main } = await openUsers(page, isolation, { reset: 'gateway-timeout' });
    // The first reset gets no answer at all: the connection drops once the request has left. The next ones reach the
    // stub, which answers as the proxy in front of the API does when the API is late (504).
    const dropped = [];
    await page.route(url => DEPARTMENT_USER_RESET.test(url.pathname), route => {
      if (route.request().method() !== 'POST' || dropped.length > 0) return route.fallback();
      dropped.push(route.request().postDataJSON());
      return route.abort('connectionreset');
    });
    await rowOf(main, 'rosa.prueba@elevant.test').getByRole('button', { name: 'Restablecer clave' }).click();
    const dialog = page.getByRole('dialog', { name: 'Restablecer clave de Rosa Prueba' });
    const field = dialog.getByLabel('Nueva contraseña temporal', { exact: true });
    await field.fill(PASSWORD);
    const reads = api.readsOf(DEPARTMENT_USERS_PATHS.users);
    await field.press('Enter');

    // The reset may have been applied: the dialog says it cannot know, re-reads the list and keeps the password.
    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText('No hubo respuesta del servidor (revise la conexión), así que no se sabe si la clave se '
      + `restableció. ${UNCONFIRMED}`);
    // A warning, not a failure: the password may already be set.
    await expect(alert).toHaveAttribute('data-tone', 'warning');
    expect(await onTop(alert)).toBe(true);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(PASSWORD);
    await expect(dialog.getByRole('button', { name: 'Cancelar', exact: true })).toBeEnabled();
    await expect.poll(() => api.readsOf(DEPARTMENT_USERS_PATHS.users)).toBeGreaterThan(reads);
    expect(dropped).toEqual([{ temporaryPassword: PASSWORD }]);
    await shoot(page, testInfo, 'usuarios-departamento-clave-sin-respuesta');

    // Sent again with the same password, the proxy answers 504 for the API: still unknown, never «falló».
    await field.press('Enter');
    await expect(alert).toHaveText(`El servidor no confirmó el resultado, así que no se sabe si la clave se restableció. ${UNCONFIRMED}`);
    await expect(alert).toHaveAttribute('data-tone', 'warning');
    await expect(field).toBeFocused();
    await expect(page.getByText(/No se pudo restablecer la clave/)).toHaveCount(0);
    expect(api.resets).toEqual([{ id: DEPARTMENT_USER_IDS.member, body: { temporaryPassword: PASSWORD } }]);
  });
});
