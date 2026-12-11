import { createMonitoringApi } from './fixtures/monitoringApi.mjs';
import { createPlanningFailureApi, PLANNING_FAILURE_TRACE } from './fixtures/planningFailureApi.mjs';
import { SCREEN_VIEWPORTS, openOccScreen } from './occScreen.mjs';
import { mapReady, shoot } from '../support/map.mjs';
import { expect, test } from '../support/test.mjs';

// Planificación as a work table (PR U5, design E.2 template C): the toolbar with «Nuevo vuelo», «Importar vuelos» and
// «Actualizar», the figures of the day, and the four views («Línea de tiempo», «Posiciones», «Tabla», «Mapa»), with the
// synthetic OCC session and the day of fixtures/monitoringApi.mjs (a planning snapshot built from the map flights).
// Photographed at 1920 × 1080 and 1440 × 900: each view, the drawer of a turnaround and «Importar vuelos» (whose
// provider proposals the stub does not serve: the dialog shows its recoverable error, never a provider read).
// A day the server fails to read (fixtures/planningFailureApi.mjs, 10 de diciembre de 2026) leaves «Nuevo vuelo» off,
// and the toolbar says why on its own line instead of a silent disabled button.

const PAGE = '/admin-occ/planning';
const views = page => page.getByRole('group', { name: 'Vistas de planificación' });

async function openPlanning(page, isolation, viewport) {
  const api = createMonitoringApi();
  await openOccScreen(page, isolation, { path: PAGE, api, viewport });
  await expect(page.getByRole('heading', { level: 1, name: 'Planificación Operativa' })).toBeVisible();
  await expect(page.getByTestId('flight-card').first()).toBeVisible();
  return api;
}

test.describe('Planificación as a work table', () => {
  for (const viewport of SCREEN_VIEWPORTS) {
    const size = `${viewport.width}×${viewport.height}`;

    test(`the four views at ${size}`, async ({ page, isolation }, testInfo) => {
      await openPlanning(page, isolation, viewport);
      await shoot(page, testInfo, `u5-planificacion-linea-${viewport.width}`);
      await views(page).getByRole('button', { name: 'Posiciones', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Posiciones del día' })).toBeVisible();
      await shoot(page, testInfo, `u5-planificacion-posiciones-${viewport.width}`);
      await views(page).getByRole('button', { name: 'Tabla', exact: true }).click();
      await expect(page.getByRole('table', { name: 'Escalas del día' })).toBeVisible();
      await shoot(page, testInfo, `u5-planificacion-tabla-${viewport.width}`);
      await views(page).getByRole('button', { name: 'Mapa', exact: true }).click();
      const map = page.getByTestId('occ-map');
      await mapReady(map);
      await expect(map).toHaveAttribute('data-occ-settled', 'true', { timeout: 60_000 });
      await shoot(page, testInfo, `u5-planificacion-mapa-${viewport.width}`);
    });

    test(`the drawer of a turnaround and «Importar vuelos» at ${size}`, async ({ page, isolation }, testInfo) => {
      await openPlanning(page, isolation, viewport);
      await page.getByTestId('flight-card').first().click();
      const drawer = page.getByRole('dialog').first();
      await expect(drawer).toBeVisible();
      await page.waitForTimeout(500);
      await shoot(page, testInfo, `u5-planificacion-cajon-${viewport.width}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: 'Importar vuelos' }).click();
      const dialog = page.getByRole('dialog', { name: 'Importar vuelos del proveedor' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('Cargando vuelos propuestos…')).toBeHidden();
      await shoot(page, testInfo, `u5-planificacion-importar-${viewport.width}`);
    });

    test(`a day the server fails to read says why «Nuevo vuelo» waits at ${size}`, async ({ page, isolation }, testInfo) => {
      const api = createPlanningFailureApi();
      await openOccScreen(page, isolation, { path: PAGE, api, viewport });
      await expect(page.getByRole('heading', { level: 1, name: 'Planificación Operativa' })).toBeVisible();
      // The server failed, so the panel of the day says so and never sends OCC to check the connection (M6).
      const failed = page.getByRole('alert').filter({ hasText: 'No se pudo cargar la planificación operativa.' });
      await expect(failed).toContainText('Falló el servidor; no es su conexión. Intente de nuevo y, si sigue, avise a soporte. '
        + `Referencia para soporte: ${PLANNING_FAILURE_TRACE}.`);
      await expect(failed).not.toContainText('Revise la conexión');
      const reason = 'La planificación del día no se pudo leer: pulse «Actualizar».';
      const create = page.getByRole('button', { name: 'Nuevo vuelo' });
      await expect(create).toBeDisabled();
      await expect(create).toHaveAccessibleDescription(reason);
      await expect(page.getByText(reason, { exact: true })).toBeVisible();
      // The station's today comes with that read, so «Importar vuelos» waits for the same thing: one reason for both,
      // and never a request to choose the station that is already chosen.
      const importFlights = page.getByRole('button', { name: 'Importar vuelos' });
      await expect(importFlights).toBeDisabled();
      await expect(importFlights).toHaveAccessibleDescription(reason);
      expect(api.planningReads).toBeGreaterThan(0);
      await shoot(page, testInfo, `l4-planificacion-lectura-fallida-${viewport.width}`);
    });
  }
});
