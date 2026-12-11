import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageScope } from '../../../i18n/LanguageScope';
import { createTranslator, resetLanguageForTests } from '../../../i18n/languageStore';
import LayerScopeField, {
  LayerOrigin, LayerResetField, layerOriginOf, layerStatusWords, offersLayerScope,
} from './LayerScopeField';
import { layerSavingMessages } from './layerSavingMessages';

// Capas en la cuenta (Erick, 10 December 2026): where the layers of an OCC map are kept, as its menus say it, over the
// `layers.saving` OccMap shares (core/mapLayerPreferences.js).

const NOTHING = Object.freeze({ screen: false, general: false });
const GENERAL_ONLY = Object.freeze({ screen: false, general: true });
const BOTH = Object.freeze({ screen: true, general: true });

function savingOf(overrides = {}) {
  return { screen: 'monitoreo', scoped: true, scope: 'screen', setScope: vi.fn(), reset: vi.fn(), status: 'saved',
    reason: null, account: true, origins: {}, resettable: BOTH, ...overrides };
}

const status = () => screen.getByRole('status');

// Every leaf of a message tree as `a.b.c`.
function leafPaths(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, value]) => (value !== null && typeof value === 'object'
    ? leafPaths(value, `${prefix}${key}.`)
    : [`${prefix}${key}`]));
}

afterEach(() => {
  cleanup();
  act(() => resetLanguageForTests('es'));
});

describe('the words of where the layers are kept', () => {
  it('Spanish and English carry the same keys, all words', () => {
    expect(Object.keys(layerSavingMessages)).toEqual(['es', 'en']);
    const spanish = leafPaths(layerSavingMessages.es);
    expect(leafPaths(layerSavingMessages.en)).toEqual(spanish);
    for (const language of ['es', 'en']) {
      const t = createTranslator(layerSavingMessages, language);
      for (const path of spanish) expect(t(path), `${language} ${path}`).toMatch(/\S/);
    }
  });
});

describe('LayerScopeField', () => {
  it('shows nothing where the account keeps nothing: the map lab and a page that gives its own layers', () => {
    expect(offersLayerScope(null)).toBe(false);
    expect(offersLayerScope(savingOf({ screen: 'mapa', scoped: false, status: 'memory', account: false }))).toBe(false);
    expect(offersLayerScope(savingOf())).toBe(true);
    const { container } = render(
      <>
        <LayerScopeField saving={null} />
        <LayerScopeField saving={savingOf({ screen: 'mapa', scoped: false })} />
        <LayerResetField saving={null} />
        <LayerResetField saving={savingOf({ screen: 'mapa', scoped: false })} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(layerOriginOf(null, 'rings')).toBeNull();
    expect(layerOriginOf(savingOf({ scoped: false, origins: { rings: 'screen' } }), 'rings')).toBeNull();
  });

  it('«Guardar cambios en»: two radios, the scope in use checked, a click sets the other', async () => {
    const user = userEvent.setup();
    const saving = savingOf();
    const { rerender } = render(<LayerScopeField saving={saving} />);
    const field = screen.getByRole('group', { name: 'Guardar cambios en' });
    const radios = within(field).getAllByRole('radio');
    expect(radios.map(radio => radio.labels[0].textContent)).toEqual(['Solo esta pantalla', 'Todas las pantallas']);
    expect(radios.map(radio => radio.checked)).toEqual([true, false]);
    expect(new Set(radios.map(radio => radio.name)).size).toBe(1);
    await user.click(within(field).getByRole('radio', { name: 'Todas las pantallas' }));
    expect(saving.setScope).toHaveBeenCalledExactlyOnceWith('general');
    rerender(<LayerScopeField saving={{ ...saving, scope: 'general' }} />);
    expect(within(field).getByRole('radio', { name: 'Todas las pantallas' })).toBeChecked();
  });

  it('says how the choices are kept in every state, with the reason when they stay in this browser', () => {
    const cases = [
      [{ status: 'saved' }, 'Guardado en tu cuenta', false],
      [{ status: 'saved', resettable: NOTHING }, 'Lo que elijas se guarda en tu cuenta', false],
      [{ status: 'saving' }, 'Guardando…', false],
      [{ status: 'loading' }, 'Leyendo tu cuenta…', false],
      [{ status: 'offline', reason: 'network' }, 'Sin conexión: se guardará al volver', true],
      [{ status: 'retrying', reason: 'server' }, 'Error del servidor: se volverá a intentar', true],
      [{ status: 'retrying', reason: 'conflict' }, 'Otra sesión cambió las capas a la vez: se volverá a intentar', true],
      [{ status: 'retrying', reason: 'session' }, 'Renovando tu sesión: se volverá a intentar', true],
      [{ status: 'local', reason: 'unsupported' },
        'Solo en este navegador El servidor todavía no guarda las capas en la cuenta.', true],
      [{ status: 'local', reason: 'unauthorized' },
        'Solo en este navegador La sesión terminó: inicia sesión de nuevo para guardarlas en tu cuenta.', true],
      [{ status: 'local', reason: 'forbidden' },
        'Solo en este navegador Tu cuenta no tiene permiso para guardar capas.', true],
      [{ status: 'local', reason: 'rejected' }, 'Solo en este navegador El servidor no aceptó estas capas.', true],
      [{ status: 'local', reason: 'something new' }, 'Solo en este navegador', true],
      // A simulated user (no account): the choices last while the page is open.
      [{ status: 'memory', account: false }, 'Solo mientras esta página esté abierta', false],
    ];
    for (const [overrides, words, warn] of cases) {
      const { unmount } = render(<LayerScopeField saving={savingOf(overrides)} />);
      // Read out as it changes, as one line.
      expect(status(), overrides.status).toHaveAttribute('aria-live', 'polite');
      expect(status()).toHaveAttribute('aria-atomic', 'true');
      expect(status()).toHaveAttribute('data-layer-status', overrides.status);
      expect(status().textContent, JSON.stringify(overrides)).toBe(words);
      // The amber mark only on a state that needs the eye, never read out.
      const mark = status().querySelector('.bg-occ-warn');
      expect(Boolean(mark), JSON.stringify(overrides)).toBe(warn);
      if (mark) expect(mark).toHaveAttribute('aria-hidden', 'true');
      unmount();
    }
    expect(layerStatusWords({ status: 'saved', resettable: GENERAL_ONLY }).line).toBe('status.saved');
  });

  it('speaks English inside a translated scope', () => {
    act(() => resetLanguageForTests('en'));
    render(
      <LanguageScope>
        <LayerScopeField saving={savingOf({ status: 'local', reason: 'unsupported' })} />
        <LayerOrigin id="origin" origin="general" />
        <LayerResetField saving={savingOf({ scope: 'general', resettable: NOTHING })} />
      </LanguageScope>,
    );
    const field = screen.getByRole('group', { name: 'Save changes to' });
    expect(within(field).getAllByRole('radio').map(radio => radio.labels[0].textContent))
      .toEqual(['This screen only', 'All screens']);
    expect(status().textContent).toBe('Only in this browser The server does not keep the layers in the account yet.');
    expect(document.getElementById('origin')).toHaveTextContent('General');
    expect(screen.getByRole('button', { name: 'Reset all screens' }))
      .toHaveAccessibleDescription('You have chosen no layers: each view shows its own.');
  });
});

describe('LayerOrigin', () => {
  it('names where the value of a key comes from: this screen, the general set or the view', () => {
    const saving = savingOf({ origins: { rings: 'screen', navaids: 'general', daynight: 'nonsense' } });
    expect(['rings', 'navaids', 'daynight', 'route'].map(key => layerOriginOf(saving, key)))
      .toEqual(['screen', 'general', 'default', 'default']);
    render(
      <>
        <LayerOrigin id="a" origin="screen" />
        <LayerOrigin id="b" origin="general" />
        <LayerOrigin id="c" origin="default" />
      </>,
    );
    expect(['a', 'b', 'c'].map(id => document.getElementById(id).textContent))
      .toEqual(['Esta pantalla', 'General', 'Por omisión']);
    // The view's default is the quiet one.
    expect(document.getElementById('c')).toHaveClass('text-occ-faint');
    expect(document.getElementById('a')).toHaveClass('text-occ-muted');
  });
});

describe('LayerResetField', () => {
  it('names the scope, asks in line, and empties that scope only once confirmed', async () => {
    const user = userEvent.setup();
    const saving = savingOf();
    render(<LayerResetField saving={saving} />);
    const trigger = screen.getByRole('button', { name: 'Restablecer esta pantalla' });
    expect(trigger).not.toHaveAttribute('aria-disabled');
    await user.click(trigger);
    // The question replaces the button, names what goes, and the focus waits on «Cancelar».
    const question = screen.getByRole('group', {
      name: '¿Restablecer esta pantalla? Se borran sus elecciones propias y vuelven las generales o las de la vista.',
    });
    expect(screen.queryByRole('button', { name: 'Restablecer esta pantalla' })).not.toBeInTheDocument();
    expect(within(question).getAllByRole('button').map(button => button.textContent)).toEqual(['Cancelar', 'Restablecer']);
    expect(within(question).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.click(within(question).getByRole('button', { name: 'Cancelar' }));
    expect(saving.reset).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Restablecer esta pantalla' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Restablecer esta pantalla' }));
    await user.click(screen.getByRole('button', { name: 'Restablecer' }));
    expect(saving.reset).toHaveBeenCalledExactlyOnceWith('screen');
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restablecer esta pantalla' })).toHaveFocus();
  });

  it('«Todas las pantallas» asks about every choice and empties them all', async () => {
    const user = userEvent.setup();
    const saving = savingOf({ scope: 'general', resettable: GENERAL_ONLY });
    render(<LayerResetField saving={saving} />);
    await user.click(screen.getByRole('button', { name: 'Restablecer todas las pantallas' }));
    expect(screen.getByRole('group')).toHaveAccessibleName('¿Restablecer todas las pantallas? Se borran todas tus '
      + 'elecciones, las generales y las de cada pantalla, y vuelven las de la vista.');
    await user.click(screen.getByRole('button', { name: 'Restablecer' }));
    expect(saving.reset).toHaveBeenCalledExactlyOnceWith('general');
  });

  it('with nothing to reset it stays focusable, dimmed, says why and does nothing', async () => {
    const user = userEvent.setup();
    const saving = savingOf({ resettable: GENERAL_ONLY });
    const { rerender } = render(<LayerResetField saving={saving} />);
    const trigger = screen.getByRole('button', { name: 'Restablecer esta pantalla' });
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    expect(trigger).toBeEnabled();
    expect(trigger).toHaveClass('aria-disabled:text-occ-faint');
    expect(trigger).toHaveAccessibleDescription('Esta pantalla no tiene elecciones propias.');
    expect(screen.getByText('Esta pantalla no tiene elecciones propias.')).toBeVisible();
    await user.click(trigger);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(saving.reset).not.toHaveBeenCalled();
    // The general scope with nothing kept at all.
    rerender(<LayerResetField saving={savingOf({ scope: 'general', resettable: NOTHING })} />);
    expect(screen.getByRole('button', { name: 'Restablecer todas las pantallas' }))
      .toHaveAccessibleDescription('No tienes capas elegidas: cada vista muestra las suyas.');
  });

  it('after the reset the focus stays on «Restablecer», now with nothing to do, and says so', async () => {
    const user = userEvent.setup();
    const saving = savingOf();
    const { rerender } = render(<LayerResetField saving={saving} />);
    await user.click(screen.getByRole('button', { name: 'Restablecer esta pantalla' }));
    await user.click(screen.getByRole('button', { name: 'Restablecer' }));
    expect(screen.getByRole('button', { name: 'Restablecer esta pantalla' })).toHaveFocus();
    // The store emptied the scope: the next render has nothing to reset, and the focus stays where it was.
    rerender(<LayerResetField saving={{ ...saving, resettable: GENERAL_ONLY }} />);
    const trigger = screen.getByRole('button', { name: 'Restablecer esta pantalla' });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    expect(trigger).toHaveAccessibleDescription('Esta pantalla no tiene elecciones propias.');
  });
});
