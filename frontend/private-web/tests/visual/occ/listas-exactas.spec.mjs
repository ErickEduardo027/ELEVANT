import { LISTAS_PATHS, agentName, createListasExactasApi } from './fixtures/listasExactasApi.mjs';
import { SCREEN_VIEWPORTS, occRgb, openOccScreen } from './occScreen.mjs';
import { shoot } from '../support/map.mjs';
import { expect, test } from '../support/test.mjs';

// The exact lists of AVIAM Web (lane L2, 10 de diciembre de 2026) in Chrome: the «Supervisor» field of the ramp agents'
// directory (/admin-occ/users › «Perfiles operativos», RampProfilesPanel), the exact Combobox
// (src/components/Combobox.jsx) inside the OCC frame, with a synthetic session and a stubbed API
// (fixtures/listasExactasApi.mjs), in the two windows of the presentation:
// - the open list hangs from its field (with the suite's reduced motion, as with Windows animations off: before the fix
//   of floatingPlacement.js it was drawn at the top left corner of the window);
// - an agent is found by name or by employee number and chosen with Enter;
// - an option that cannot be chosen says why beside the list (never over it), under the pointer and under the arrows,
//   and neither a click nor Enter chooses it; a list opened right onto such an option shows its reason level with it
//   at once (before the list was placed ahead of its tooltip, the reason stayed by the window's top left corner);
// - a text that names nobody stays in the field with «Elige una opción de la lista.» and «Guardar perfil» waits on the
//   field without sending anything; once Esc takes that text away, the field still says what to choose.
// The other converted lists (the agent of the Gestión Humana forms, the time zone of «Estaciones») are the same
// component behind other sessions (Gestión Humana, the superadministrator); their vitest suites cover them.
// Screenshots for review go to test-results/visual as listas-exactas-{state}-{width}.png.

const PAGE = '/admin-occ/users';
const REASONS = Object.freeze({
  self: 'Es el agente que editas: nadie se supervisa a sí mismo.',
  inactive: 'Su perfil está inactivo: solo un agente activo puede supervisar.',
  cycle: 'Depende de este agente en la cadena de supervisión: elegirlo cerraría un ciclo.',
});
const DANGER = occRgb('--occ-danger');

// Two boxes on screen share no pixel.
const apart = (one, other) => one.x + one.width <= other.x + 0.5 || other.x + other.width <= one.x + 0.5
  || one.y + one.height <= other.y + 0.5 || other.y + other.height <= one.y + 0.5;
// A box entirely inside the window.
const inside = (box, viewport) => box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= viewport.width + 0.5
  && box.y + box.height <= viewport.height + 0.5;
const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`);
// The accessible name of an option that cannot be chosen. Chrome reads its hidden note as a block of its own, so it may
// put a space before the comma.
const unavailableName = (name, reason) => new RegExp(`^${literal(name)} ?, no se puede elegir: ${literal(reason)}$`);

// The commands sent to the directory: the stub accepts none, and no step of the spec may send one.
const profileCommands = isolation => isolation.requests.filter(entry => entry.kind === 'api' && entry.method !== 'GET'
  && new URL(entry.url).pathname.startsWith(LISTAS_PATHS.rampProfiles));

// Opens the directory and the profile of Lucía, whose supervisor field lists everyone: Ana, Carla and Óscar can
// supervise her; Inés is inactive, Lucía is herself and Marco reports to her.
async function openSupervisorField(page, isolation, viewport) {
  const main = await openOccScreen(page, isolation, { path: PAGE, api: createListasExactasApi(), viewport });
  await main.getByRole('tab', { name: 'Perfiles operativos' }).click();
  const row = main.getByRole('listitem').filter({ hasText: agentName('lucia') });
  await row.getByRole('button', { name: 'Editar perfil operativo' }).click();
  const form = main.locator('form').filter({ has: page.getByRole('heading', { name: 'Editar perfil operativo' }) });
  await expect(form).toBeVisible();
  const field = form.getByRole('combobox', { name: 'Supervisor' });
  await field.scrollIntoViewIfNeeded();
  await expect(field).toHaveValue('Sin supervisor');
  return {
    form, field,
    listbox: form.getByRole('listbox', { name: 'Supervisor' }),
    popup: form.locator('[data-combobox-popup]'),
    tooltip: form.getByRole('tooltip'),
    option: key => form.getByRole('option', { name: new RegExp(`^${literal(agentName(key))}`) }),
  };
}

// The open list hangs from its field: as wide as it, 4 px under it, or 4 px over it when there is no room under it
// (src/components/floatingPlacement.js), and inside the window.
async function expectListAtField({ field, popup }, viewport) {
  await expect(popup).toHaveAttribute('data-side', /^(below|above)$/);
  const side = await popup.getAttribute('data-side');
  const [fieldBox, popupBox] = await Promise.all([field.boundingBox(), popup.boundingBox()]);
  expect(Math.abs(popupBox.x - fieldBox.x), 'the list starts where its field starts').toBeLessThan(1);
  expect(Math.abs(popupBox.width - fieldBox.width), 'the list as wide as its field').toBeLessThan(1);
  if (side === 'below') {
    expect(Math.abs(popupBox.y - (fieldBox.y + fieldBox.height + 4)), 'the list 4 px under its field').toBeLessThan(2);
  } else {
    expect(Math.abs(popupBox.y + popupBox.height - (fieldBox.y - 4)), 'the list 4 px over its field').toBeLessThan(2);
  }
  expect(inside(popupBox, viewport), 'the list inside the window').toBe(true);
}

// The tooltip shows `reason` beside the open list, level with the option it explains, never over the list, inside the
// window.
async function expectReasonBesideList({ tooltip, popup }, anchor, reason, viewport) {
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('No se puede elegir');
  await expect(tooltip).toContainText(reason);
  const [tooltipBox, popupBox, anchorBox] = await Promise.all([tooltip.boundingBox(), popup.boundingBox(),
    anchor.boundingBox()]);
  expect(apart(tooltipBox, popupBox), 'the tooltip beside the list, never over it').toBe(true);
  if (['end', 'start'].includes(await tooltip.getAttribute('data-side'))) {
    expect(Math.abs(tooltipBox.y - anchorBox.y), 'the tooltip level with its option').toBeLessThan(2);
  }
  expect(inside(tooltipBox, viewport), 'the tooltip inside the window').toBe(true);
  expect(inside(popupBox, viewport), 'the list inside the window').toBe(true);
}

for (const viewport of SCREEN_VIEWPORTS) {
  test.describe(`Listas exactas at ${viewport.width}×${viewport.height}`, () => {
    test('the supervisor is found by name or number and chosen with Enter', async ({ page, isolation }, testInfo) => {
      const opened = await openSupervisorField(page, isolation, viewport);
      const { field, listbox, option } = opened;
      await expect(field).toHaveAttribute('placeholder', 'Busca por nombre o número de empleado');
      // By name, without its accents: one agent matches, and Enter takes him.
      await field.fill('oscar nunez');
      await expect(listbox.getByRole('option')).toHaveCount(1);
      await expect(option('oscar')).toHaveAccessibleName(`${agentName('oscar')} VIS-RA-105`);
      await expectListAtField(opened, viewport);
      await shoot(page, testInfo, `listas-exactas-busqueda-${viewport.width}`);
      await field.press('Enter');
      await expect(field).toHaveValue(agentName('oscar'));
      await expect(listbox).toBeHidden();
      // By employee number.
      await field.fill('vis-ra-106');
      await expect(listbox.getByRole('option')).toHaveCount(1);
      await field.press('Enter');
      await expect(field).toHaveValue(agentName('carla'));
      // Several partial matches: Enter takes none of them and says how many match.
      await field.fill('prueba');
      await field.press('Enter');
      await expect(field).toHaveAccessibleDescription('6 opciones coinciden con «prueba»: elige una de la lista.');
      await expect(listbox).toBeVisible();
      await field.press('Escape');
      await expect(field).toHaveValue(agentName('carla'));
      expect(profileCommands(isolation)).toEqual([]);
    });

    test('an option that cannot be chosen says why, under the pointer and under the arrows', async ({ page, isolation }, testInfo) => {
      const opened = await openSupervisorField(page, isolation, viewport);
      const { form, field, listbox, tooltip, option } = opened;
      // The full name of someone who cannot supervise her opens the list right on him, the first time it opens: his
      // reason is beside the list, level with him, at once.
      await field.fill(agentName('marco'));
      await expect(listbox.getByRole('option')).toHaveCount(1);
      await expectListAtField(opened, viewport);
      await expectReasonBesideList(opened, option('marco'), REASONS.cycle, viewport);
      await field.press('Escape');
      await expect(listbox).toBeHidden();
      await expect(field).toHaveValue('Sin supervisor');

      await form.getByRole('button', { name: 'Mostrar opciones de Supervisor' }).click();
      await expect(listbox).toBeVisible();
      await expectListAtField(opened, viewport);
      // «Sin supervisor» first, then who can supervise and who cannot, under their headings.
      await expect(listbox.getByRole('group', { name: 'Pueden supervisar' }).getByRole('option')).toHaveCount(3);
      await expect(listbox.getByRole('group', { name: 'No se pueden elegir' }).getByRole('option')).toHaveCount(3);
      await expect(option('marco')).toHaveAttribute('aria-disabled', 'true');
      await expect(option('marco')).toHaveAccessibleName(unavailableName(`${agentName('marco')} VIS-RA-103`, REASONS.cycle));

      // The pointer on Marco, who reports to Lucía: the reason beside the list.
      await option('marco').hover();
      await expectReasonBesideList(opened, option('marco'), REASONS.cycle, viewport);
      await shoot(page, testInfo, `listas-exactas-motivo-raton-${viewport.width}`);
      // A tap on him shows the reason too, and chooses nothing.
      await option('marco').click({ force: true });
      await expect(listbox).toBeVisible();
      await expect(tooltip).toContainText(REASONS.cycle);
      await field.press('Escape');
      await expect(listbox).toBeHidden();
      await expect(field).toHaveValue('Sin supervisor');

      // The arrows: each option that cannot be chosen says why as the keyboard reaches it; Enter chooses none.
      await page.mouse.move(0, 0);
      await field.press('ArrowDown');
      await expect(listbox).toBeVisible();
      await expectListAtField(opened, viewport);
      await expect(tooltip).toBeHidden();
      await field.press('End');
      await expect(field).toHaveAttribute('aria-activedescendant', await option('marco').getAttribute('id'));
      await expectReasonBesideList(opened, option('marco'), REASONS.cycle, viewport);
      await field.press('ArrowUp');
      await expect(tooltip).toContainText(REASONS.self);
      await field.press('ArrowUp');
      await expect(field).toHaveAttribute('aria-activedescendant', await option('ines').getAttribute('id'));
      await expectReasonBesideList(opened, option('ines'), REASONS.inactive, viewport);
      await shoot(page, testInfo, `listas-exactas-motivo-teclado-${viewport.width}`);
      await field.press('Enter');
      await expect(listbox).toBeVisible();
      await expect(field).toHaveValue('Sin supervisor');
      // Óscar can supervise her: no reason to show, and Enter takes him.
      await field.press('ArrowUp');
      await expect(tooltip).toBeHidden();
      await field.press('Enter');
      await expect(field).toHaveValue(agentName('oscar'));
      expect(profileCommands(isolation)).toEqual([]);
    });

    test('free text names nobody: the field says so and the save waits on it', async ({ page, isolation }, testInfo) => {
      const { form, field, listbox, popup } = await openSupervisorField(page, isolation, viewport);
      // The notice is seen in the list and said by the field's live region, there before it (not a role="status").
      const notice = form.locator('[data-combobox-notice]');
      await expect(notice).toHaveAttribute('aria-live', 'polite');
      await expect(notice).toHaveText('');
      await field.fill('Pedro Inventado');
      await expect(notice).toHaveText('Sin coincidencias con «Pedro Inventado».');
      await expect(popup.getByText('Sin coincidencias con «Pedro Inventado».')).toBeVisible();
      await expect(listbox.getByRole('option')).toHaveCount(0);
      await field.press('Tab');
      // The text stays, marked, with what to do: it is not cleared, and it is no supervisor.
      await expect(field).toHaveValue('Pedro Inventado');
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAccessibleDescription('Elige una opción de la lista.');
      const alert = form.getByRole('alert');
      await expect(alert).toHaveText('Elige una opción de la lista.');
      await expect(alert).toHaveCSS('color', DANGER);
      await expect(field).toHaveCSS('border-top-color', DANGER);
      await shoot(page, testInfo, `listas-exactas-texto-libre-${viewport.width}`);
      // «Guardar perfil» sends nothing: it takes the person back to the field.
      await form.getByRole('button', { name: 'Guardar perfil' }).click();
      await expect(field).toBeFocused();
      await expect(field).toHaveValue('Pedro Inventado');
      // The list opened again on the text and closed with Esc takes the text and its message away: no one is chosen,
      // and the field still says what to choose, so the save never waits in silence.
      await field.click();
      await expect(popup).toBeVisible();
      await field.press('Escape');
      await expect(field).toHaveValue('');
      await expect(field).toHaveAccessibleDescription('Elige «Sin supervisor» o un agente de la lista.');
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await form.getByRole('button', { name: 'Guardar perfil' }).click();
      await expect(field).toBeFocused();
      expect(profileCommands(isolation)).toEqual([]);
    });
  });
}
