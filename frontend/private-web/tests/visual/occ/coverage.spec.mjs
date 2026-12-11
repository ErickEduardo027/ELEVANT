import { addDays, formatBusinessDate } from '../../../src/services/businessDay.js';
import { COVERAGE_IDS, FREE_AGENT, UNAVAILABLE_AGENTS, createCoverageApi } from './fixtures/coverageApi.mjs';
import { API_PATHS, createScreensApi } from './fixtures/screensApi.mjs';
import { SCREEN_VIEWPORTS, occRgb, openOccScreen } from './occScreen.mjs';
import { shoot } from '../support/map.mjs';
import { expect, test } from '../support/test.mjs';

// Cobertura de posiciones (PR U6, step c; 10 de diciembre de 2026) in Chrome: template C of the design («Mesa de
// trabajo») with a synthetic OCC session and a stubbed API, in the two windows of the presentation. The toolbar holds
// the title and the date; «Terminal y vista» switches the terminal and the view; the board of the terminal and the
// coverages of the day sit at the left and the form at the right from 1280 px. The API is the one since 10-dic
// (fixtures/coverageApi.mjs: what explains each choice, a refusal because another seat has just covered A4, and
// «Liberar»); the configuration, the forbidden view and the last test use screensApi.mjs's, which answers as an API
// before 10-dic. «Agente» is a list to type in (OccComboboxField): a spec types the name and presses Enter.
// Screenshots for review go to test-results/visual as cobertura-{state}-{width}.png. Nothing is ever written.

const PAGE = '/admin-occ/position-coverage';
// The light key of the primary action (--occ-primary). A button changes its colours through a short transition, so a
// screenshot waits until the key shows this one.
const PRIMARY_KEY = occRgb('--occ-primary');
const SIETE = FREE_AGENT.name;

// The row of a stand, found by the plate of its code (A1 is not A10 or A11).
const rowOf = (page, table, code) => table.getByRole('row')
  .filter({ has: page.locator('[data-occ-plate]', { hasText: new RegExp(`^${code}$`) }) });

// A board's legend (contratos 2.4): in its header, on the line of its title, with the shape and the word of each mark.
async function expectLegend(region, title, name, entries) {
  const legend = region.getByRole('list', { name });
  await expect(legend.getByRole('listitem')).toHaveText(entries.map(([word]) => word));
  const shapes = await legend.getByRole('listitem').evaluateAll(items => items.map(item => item.querySelector('svg').dataset.shape));
  expect(shapes).toEqual(entries.map(([, shape]) => shape));
  const legendBox = await legend.boundingBox();
  const titleBox = await region.getByRole('heading', { name: title }).boundingBox();
  expect(Math.abs((legendBox.y + legendBox.height / 2) - (titleBox.y + titleBox.height / 2))).toBeLessThan(4);
}

async function openCoverage(page, isolation, viewport, { api = createCoverageApi(), path = PAGE } = {}) {
  const main = await openOccScreen(page, isolation, { path, api, viewport });
  await expect(main.getByText('Cargando la cobertura de posiciones…')).toHaveCount(0);
  const form = main.getByRole('form', { name: 'Asignar posiciones' });
  await expect(form).toBeVisible();
  // The date of the board on screen: the station's today unless a link says another.
  const date = await main.getByLabel('Fecha', { exact: true }).inputValue();
  return { api, main, form, date, agents: form.getByRole('combobox', { name: 'Agente', exact: true }) };
}

// Chooses an agent as OCC does: types the name and presses Enter; the field then shows it.
async function chooseAgent(field, name) {
  await field.fill(name);
  await field.press('Enter');
  await expect(field).toHaveValue(name);
}

// The open list of a field of the form, the options of one of its groups, one option by its name, and the list's
// foot («¿Falta alguien?»), drawn while the list of «Agente» is open.
const listOf = form => form.getByRole('listbox');
const optionsOf = (form, group) => listOf(form).getByRole('group', { name: group }).getByRole('option');
const optionNamed = (form, name) => listOf(form).getByRole('option', { name: new RegExp(`^${name}`) });
const footerOf = form => form.locator('[data-combobox-footer]');

// The coverage reads the page made, by the date each asked for.
const coverageReads = isolation => isolation.requests.filter(entry => entry.kind === 'api' && entry.method === 'GET'
  && new URL(entry.url).pathname === API_PATHS.coverage).map(entry => new URL(entry.url).searchParams.get('date'));

for (const viewport of SCREEN_VIEWPORTS) {
  test.describe(`Cobertura de posiciones at ${viewport.width}×${viewport.height}`, () => {
    test('board with the form', async ({ page, isolation }, testInfo) => {
      const { api, main, form, agents } = await openCoverage(page, isolation, viewport);
      // What the cycle E2E and the guide press: «Terminal A» by its exact name inside «Terminal y vista».
      const nav = main.getByRole('navigation', { name: 'Terminal y vista' });
      await expect(nav.getByRole('button', { name: 'Terminal A', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(nav.getByRole('button', { name: 'Cobertura', exact: true })).toHaveAttribute('aria-pressed', 'true');
      const board = main.getByRole('region', { name: 'Posiciones de la terminal' });
      const table = board.getByRole('table', { name: 'Posiciones de la terminal' });
      // A header row and the sixteen stands of terminal A.
      await expect(table.getByRole('row')).toHaveCount(17);
      await expect(rowOf(page, table, 'A11')).toContainText('Desactivada');
      await expect(rowOf(page, table, 'AN5')).toContainText('Estrecho');
      await expect(rowOf(page, table, 'A1')).toContainText('Agente de prueba Uno, Agente de prueba Seis');
      await expect(rowOf(page, table, 'A4')).toContainText('Sin agente');
      await expectLegend(board, 'Posiciones de la terminal', 'Atributos y estado',
        [['Atributo', 'hollow-circle'], ['Desactivada', 'slashed-circle']]);

      // The form docked at the right of the lists from 1280 px, from the top of their column: the controls that order
      // them («Ordenar», since G1 of 2026-11-21), over the board.
      const formBox = await main.getByRole('region', { name: 'Asignar posiciones' }).boundingBox();
      const boardBox = await board.boundingBox();
      const orderBox = await main.getByRole('group', { name: 'Ordenar', exact: true }).boundingBox();
      expect(formBox.x).toBeGreaterThan(boardBox.x + boardBox.width);
      expect(orderBox.y + orderBox.height).toBeLessThan(boardBox.y);
      expect(Math.abs(formBox.y - orderBox.y)).toBeLessThan(1);
      // Nothing chosen yet: the button says what is missing, never silent.
      const submit = form.getByRole('button', { name: 'Asignar posiciones' });
      await expect(submit).toBeDisabled();
      await expect(submit).toHaveAccessibleDescription(/Elige un agente\.\s*Elige al menos una posición\./);
      await chooseAgent(agents, SIETE);
      await form.getByRole('button', { name: 'A4', exact: true }).click();
      await form.getByRole('button', { name: 'A7', exact: true }).click();
      await expect(form.getByRole('button', { name: 'A4', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(form.getByText('Posiciones (2/3)')).toBeVisible();
      await expect(form.getByRole('list', { name: 'Condiciones del agente' })).toContainText('Licencia de conducir');
      // The stands someone else covers in Siete's shift, each with who and until when.
      await expect(form.getByRole('list', { name: 'Ya cubiertas en ese horario' }))
        .toContainText('Cubierta por Agente de prueba Uno hasta 14:00');
      await expect(submit).toBeEnabled();
      await expect(submit).toHaveCSS('background-color', PRIMARY_KEY);
      await shoot(page, testInfo, `cobertura-tablero-${viewport.width}`);

      // Further down: the coverages of the day, one item per agent with its own «Liberar».
      const day = main.getByRole('region', { name: 'Coberturas del día' });
      await day.scrollIntoViewIfNeeded();
      const items = day.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Liberar' }) });
      await expect(items).toHaveCount(3);
      const uno = day.getByRole('listitem').filter({ hasText: 'Agente de prueba Uno' });
      await expect(uno).toContainText('VH-07');
      await expect(uno).toContainText('06:00–14:00');
      // «Refuerzo» is also the word of the list's legend: the reinforcement is the item of the list of coverages.
      await expect(day.getByRole('list', { name: 'Coberturas del día' }).getByRole('listitem')
        .filter({ hasText: 'Refuerzo' })).toContainText('12:00–17:00');
      await expectLegend(day, 'Coberturas del día', 'Tipo de cobertura', [['Refuerzo', 'hollow-circle']]);
      await shoot(page, testInfo, `cobertura-coberturas-${viewport.width}`);

      // Terminal B: its bridge stands, and the rule the form states for it. A new form, with nobody chosen: the stands
      // someone covers that day say who and when.
      await nav.getByRole('button', { name: 'Terminal B', exact: true }).click();
      await expect(rowOf(page, board.getByRole('table'), 'B20')).toContainText('Puente');
      await expect(form).toContainText('exige habilitación de puente');
      await expect(agents).toHaveValue('');
      await expect(form.getByRole('button', { name: 'B22', exact: true })).toHaveAccessibleDescription('con puente');
      await expect(form.getByRole('button', { name: 'B20', exact: true }))
        .toHaveAccessibleDescription('con puente Cubierta por Agente de prueba Tres de 06:00 a 14:00');
      await main.evaluate(node => node.scrollTo(0, 0));
      await shoot(page, testInfo, `cobertura-terminal-b-${viewport.width}`);
      // Switching the terminal and choosing stands read nothing again.
      expect(api.readsOf(API_PATHS.coverage)).toBe(1);
    });

    test('the hours typed bring who is available then; «¿Falta alguien?» says who is not', async ({ page, isolation }, testInfo) => {
      const { form, agents, date } = await openCoverage(page, isolation, viewport);
      // The whole shift: only Siete lacks nothing; the others are on shift and lack something, each saying what.
      await agents.click();
      await expect(optionsOf(form, 'Disponibles')).toHaveCount(1);
      await expect(optionsOf(form, 'Disponibles').first()).toContainText(SIETE);
      await expect(optionsOf(form, 'Con turno, les falta algo')).toHaveCount(6);
      await expect(footerOf(form).getByRole('button', { name: '¿Falta alguien? 3 fuera de la lista' })).toBeVisible();
      await agents.press('Escape');

      // 06:00–11:00: Seis is free until his reinforcement at 12:00, and Cinco's shift (14:00–19:00) does not hold it.
      await form.getByLabel('Desde', { exact: true }).fill('06:00');
      await form.getByLabel('Hasta', { exact: true }).fill('11:00');
      await agents.click();
      await expect(optionsOf(form, 'Disponibles')).toHaveCount(2);
      await expect(optionsOf(form, 'Disponibles').nth(0)).toContainText('Agente de prueba Seis');
      await expect(optionsOf(form, 'Disponibles').nth(1)).toContainText(SIETE);
      await expect(optionNamed(form, 'Agente de prueba Cinco')).toHaveCount(0);
      const footer = footerOf(form);
      const missing = footer.getByRole('button', { name: '¿Falta alguien? 4 fuera de la lista para ese horario' });
      await missing.click();
      await expect(missing).toHaveAttribute('aria-expanded', 'true');
      await expect(footer.getByRole('list', { name: 'Agentes que no aparecen' }).getByRole('listitem')).toHaveText([
        'Agente de prueba Cinco · VIS-RA-005: Turno 14:00–19:00: no cubre 06:00–11:00.',
        'Agente de prueba Ocho · VIS-RA-008: Sin turno ese día.',
        'Agente de prueba Nueve · VIS-RA-009: Sin turno: ausencia aprobada ese día.',
        'Agente de prueba Diez · VIS-RA-010: Su turno de noche empezó el día anterior (22:00–06:00 (+1), Terminal A): '
          + `se cubre en la fecha ${formatBusinessDate(addDays(date, -1))}.`,
      ]);
      await expect(footer).toContainText('Los turnos los programa Gestión Humana en «Horarios y disponibilidad»');
      await expect(footer.getByRole('link', { name: 'Abrir Planificación' }))
        .toHaveAttribute('href', `/admin-occ/planning?date=${date}`);
      await shoot(page, testInfo, `cobertura-horario-${viewport.width}`);

      // Seis for those hours, with a stand: nothing is missing.
      await chooseAgent(agents, 'Agente de prueba Seis');
      await form.getByRole('button', { name: 'A8', exact: true }).click();
      await expect(form.getByRole('button', { name: 'Asignar posiciones' })).toBeEnabled();
    });

    test('what an agent lacks, by pointer and by keyboard', async ({ page, isolation }, testInfo) => {
      const { form, agents, date } = await openCoverage(page, isolation, viewport);
      const tooltip = page.getByRole('tooltip');
      // The pointer on Cuatro: the tooltip says what is missing, when it ended, and where it is put right.
      await agents.click();
      const cuatro = optionNamed(form, 'Agente de prueba Cuatro');
      await expect(cuatro).toHaveAttribute('aria-disabled', 'true');
      await cuatro.hover();
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toContainText('No se puede elegir');
      await expect(tooltip).toContainText(`Carnet aeroportuario: venció el ${formatBusinessDate(addDays(date, -3))}.`);
      await expect(tooltip).toContainText('Gestión Humana los registra en «Carnets y permisos aeroportuarios».');
      await shoot(page, testInfo, `cobertura-motivo-${viewport.width}`);
      await agents.press('Escape');
      await expect(tooltip).toHaveCount(0);

      // The keyboard: the arrows reach Uno, who already covers A1–A3 all his shift; Enter does not choose him.
      await agents.press('ArrowDown');
      await agents.press('ArrowDown');
      const active = page.locator(`[id="${await agents.getAttribute('aria-activedescendant')}"]`);
      await expect(active).toContainText('Agente de prueba Uno');
      await expect(active).toHaveAttribute('aria-disabled', 'true');
      await expect(tooltip).toContainText('Ya cubre A1, A2, A3 (06:00–14:00).');
      await expect(tooltip).toContainText('Para sumarle posiciones, libera esa cobertura en «Coberturas del día»');
      // A screen reader hears the same reason on the option itself.
      await expect(active).toContainText('no se puede elegir: Ya cubre A1, A2, A3 (06:00–14:00).');
      await agents.press('Enter');
      await agents.press('Escape');
      await expect(agents).toHaveValue('');
      // A name typed that cannot be chosen says why, in the field.
      await agents.fill('Agente de prueba Cinco');
      await agents.press('Enter');
      await expect(form.getByRole('alert').filter({ hasText: '«Agente de prueba Cinco» no se puede elegir' }))
        .toContainText('Tiene una ausencia aprobada ese día.');
    });

    test('a refused assignment names the stand, the agent and the hours', async ({ page, isolation }, testInfo) => {
      const { api, main, form, agents } = await openCoverage(page, isolation, viewport);
      await chooseAgent(agents, SIETE);
      for (const code of ['A4', 'A7']) await form.getByRole('button', { name: code, exact: true }).click();
      const submit = form.getByRole('button', { name: 'Asignar posiciones' });
      await expect(submit).toBeEnabled();
      // Meanwhile another seat covers A4: the API refuses, the board is read again, and the page says who and until
      // when with its own words, in amber, never the server's title.
      await submit.click();
      const refusal = form.getByRole('alert');
      await expect(refusal).toContainText(`No se asignaron las posiciones A4, A7 a ${SIETE} (06:00–14:00).`);
      await expect(refusal.getByRole('listitem')).toHaveText([
        'A4 ya está cubierta por Agente de prueba Seis hasta 11:00. Si es intencional, marca «Refuerzo»; si no, escribe '
          + 'en «Desde» y «Hasta» otras horas, elige otras posiciones o libera esa cobertura en «Coberturas del día».',
      ]);
      await expect(main.getByText('Unprocessable Entity')).toHaveCount(0);
      // The board read after the refusal: A4 is Seis's, the button says so too, and nothing more was sent.
      const table = main.getByRole('table', { name: 'Posiciones de la terminal' });
      await expect(rowOf(page, table, 'A4')).toContainText('Agente de prueba Seis');
      await expect(submit).toBeDisabled();
      await expect(submit).toHaveAccessibleDescription(/A4 ya está cubierta por Agente de prueba Seis hasta 11:00\./);
      // The reasons sit right above the form's button: both on screen.
      await submit.scrollIntoViewIfNeeded();
      await expect(refusal).toBeInViewport();
      await shoot(page, testInfo, `cobertura-rechazo-${viewport.width}`);
      expect(api.commands).toEqual([API_PATHS.coverage]);
      expect(api.bodies).toEqual([expect.objectContaining({ agentId: FREE_AGENT.agentId, startsAt: null, endsAt: null,
        vehicleCode: null, isReinforcement: false })]);
      expect(api.readsOf(API_PATHS.coverage)).toBe(2);
    });

    test('«Liberar» asks first, then confirms what it released', async ({ page, isolation }, testInfo) => {
      const { api, main, form, agents } = await openCoverage(page, isolation, viewport);
      const day = main.getByRole('region', { name: 'Coberturas del día' });
      const uno = day.getByRole('listitem').filter({ hasText: 'Agente de prueba Uno' });
      await day.scrollIntoViewIfNeeded();
      await uno.getByRole('button', { name: 'Liberar' }).click();
      const dialog = page.getByRole('alertdialog', { name: 'Liberar la cobertura de Agente de prueba Uno' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Agente de prueba Uno deja de cubrir A1, A2, A3 (06:00–14:00). Las operaciones '
        + 'que ya tiene asignadas no cambian.');
      // It starts on «Cancelar»: Enter does not release by mistake.
      await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
      await shoot(page, testInfo, `cobertura-liberar-${viewport.width}`);
      expect(api.commands).toEqual([]);

      await dialog.getByRole('button', { name: 'Liberar', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const done = 'Cobertura de Agente de prueba Uno liberada: A1, A2, A3 (06:00–14:00).';
      await expect(page.getByRole('status').filter({ hasText: done }).first()).toBeVisible();
      await expect(uno).toHaveCount(0);
      await expect(day.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Liberar' }) }))
        .toHaveCount(2);
      expect(api.commands).toEqual([`/api/v1/occ/coverage/${COVERAGE_IDS.uno}/release`]);
      expect(api.released).toEqual([COVERAGE_IDS.uno]);
      await shoot(page, testInfo, `cobertura-liberada-${viewport.width}`);
      // Uno is free now: «Agente» offers him with the others available.
      await agents.click();
      await expect(optionsOf(form, 'Disponibles').filter({ hasText: 'Agente de prueba Uno' })).toHaveCount(1);
    });

    test('a link opens its date, terminal and agent', async ({ page, isolation }, testInfo) => {
      const linked = '2026-11-13';
      const { main, form, agents, date } = await openCoverage(page, isolation, viewport,
        { path: `${PAGE}?date=${linked}&terminal=b&agent=${FREE_AGENT.agentId}` });
      expect(date).toBe(linked);
      expect(coverageReads(isolation)).toEqual([linked]);
      const nav = main.getByRole('navigation', { name: 'Terminal y vista' });
      await expect(nav.getByRole('button', { name: 'Terminal B', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(agents).toHaveValue(SIETE);
      await expect(form).toContainText('Máximo 2 por agente · exige habilitación de puente.');
      await shoot(page, testInfo, `cobertura-enlace-${viewport.width}`);

      // A link to an agent the list does not bring says who and why, and chooses nobody.
      await page.goto(`${PAGE}?date=${linked}&agent=${UNAVAILABLE_AGENTS.ocho.agentId}`);
      await expect(form.getByRole('status').filter({ hasText: 'El enlace pedía a' }))
        .toHaveText('El enlace pedía a Agente de prueba Ocho, que no aparece en la lista: Sin turno ese día.');
      await expect(agents).toHaveValue('');
    });

    test('configuration', async ({ page, isolation }, testInfo) => {
      const { main } = await openCoverage(page, isolation, viewport, { api: createScreensApi('data') });
      const nav = main.getByRole('navigation', { name: 'Terminal y vista' });
      await nav.getByRole('button', { name: 'Configuración', exact: true }).click();
      const attributes = main.getByRole('region', { name: 'Atributos de las posiciones' });
      const table = attributes.getByRole('table', { name: 'Atributos de las posiciones' });
      await expect(table.getByRole('row')).toHaveCount(17);
      await expect(rowOf(page, table, 'A11').getByLabel('Activa')).not.toBeChecked();
      await expect(main.getByRole('region', { name: 'Reglas de la terminal' })).toContainText('Terminal A');
      const combined = main.getByRole('region', { name: 'Posiciones combinadas' });
      await expect(combined.getByRole('button', { name: 'Quitar' })).toHaveCount(2);
      await expect(attributes.getByRole('link', { name: 'Datos maestros' })).toHaveAttribute('href', '/admin-occ/master-data');
      // An edited row offers its «Guardar»; nothing is sent until it is pressed.
      await rowOf(page, table, 'AN2').getByLabel('Activa').uncheck();
      await expect(rowOf(page, table, 'AN2').getByRole('button', { name: 'Guardar' })).toBeVisible();
      await shoot(page, testInfo, `cobertura-configuracion-${viewport.width}`);
    });

    test('forbidden', async ({ page, isolation }, testInfo) => {
      const main = await openOccScreen(page, isolation, { path: PAGE, api: createScreensApi('forbidden'), viewport });
      await expect(main.getByText('Tu acceso no permite ver la cobertura de posiciones de esta estación.')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Reintentar' })).toHaveCount(0);
      await expect(main.getByRole('navigation', { name: 'Terminal y vista' })).toHaveCount(0);
      await expect(main.getByText('Forbidden')).toHaveCount(0);
      await shoot(page, testInfo, `cobertura-sin-permiso-${viewport.width}`);
    });
  });
}

// An API before 10-dic answers the board without what explains each choice: the list still says why each agent cannot
// take the coverage from the board's has-flags, and «¿Falta alguien?» states the list's rule instead of names.
test.describe('Cobertura de posiciones with an API before 10-dic', () => {
  test('the list explains with the board alone', async ({ page, isolation }) => {
    const { form, agents } = await openCoverage(page, isolation, SCREEN_VIEWPORTS[1], { api: createScreensApi('data') });
    await agents.click();
    await expect(listOf(form).getByRole('group', { name: 'Disponibles' })).toHaveCount(0);
    await expect(optionsOf(form, 'Con turno, les falta algo')).toHaveCount(6);
    await footerOf(form).getByRole('button', { name: '¿Falta alguien?', exact: true }).click();
    await expect(footerOf(form)).toContainText('La lista solo trae a los agentes de rampa activos con turno ese día en '
      + 'una terminal activa de la estación.');
    await agents.press('Escape');
    await form.getByLabel('Desde', { exact: true }).fill('06:00');
    await form.getByLabel('Hasta', { exact: true }).fill('11:00');
    await agents.click();
    await expect(optionsOf(form, 'Disponibles')).toHaveCount(1);
    await expect(optionsOf(form, 'Disponibles').first()).toContainText('Agente de prueba Seis');
    await expect(footerOf(form).getByRole('button', { name: '¿Falta alguien? 1 fuera de la lista para ese horario' }))
      .toBeVisible();
  });
});
