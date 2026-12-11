import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Combobox, { COMBOBOX_MESSAGES, OTHER_OPTION } from './Combobox';
import { LIST_GAP, TOOLTIP_GAP } from './floatingPlacement';
import { LanguageScope } from '../i18n/LanguageScope';
import { resetLanguageForTests } from '../i18n/languageStore';

afterEach(() => { cleanup(); act(() => resetLanguageForTests('es')); vi.restoreAllMocks(); });

const options = [
  { value: 'RAMP-AC', label: 'Aire acondicionado', hint: 'RAMP-AC' },
  { value: 'RAMP-TOW', label: 'Remolque de aeronaves', hint: 'RAMP-TOW' },
  { value: 'RAMP-STAIRS', label: 'Escaleras móviles', hint: 'RAMP-STAIRS' },
];

// Agents as Cobertura will list them: those who can cover first, those who cannot with what they lack.
const agents = [
  { value: 'a1', label: 'Ana Ruiz', hint: '06:00–14:00', keywords: ['A-1023'], group: 'Disponibles' },
  { value: 'a2', label: 'Juan Pérez', hint: '06:00–14:00', group: 'No disponibles', disabled: true,
    reason: ['Le falta: licencia de conducir (más de 2 posiciones).', 'Permiso X vencido el 08-dic.'] },
  { value: 'a3', label: 'Lucía Núñez', hint: '14:00–22:00', keywords: ['A-2040'], group: 'Disponibles' },
  { value: 'a4', label: 'Pedro Gómez', group: 'No disponibles', disabled: true },
];
const JUAN_REASONS = 'Le falta: licencia de conducir (más de 2 posiciones). Permiso X vencido el 08-dic.';

function Harness({ onChange = () => {}, initial = '', ...props }) {
  const [value, setValue] = useState(initial);
  return <Combobox id="service" label="Servicio" value={value} options={options}
    onChange={next => { setValue(next); onChange(next); }} hint="Elige uno." {...props} />;
}

const field = (name = 'Servicio') => screen.getByRole('combobox', { name });
const optionTexts = () => screen.getAllByRole('option').map(option => option.textContent);
const optionValues = () => screen.getAllByRole('option').map(option => option.dataset.value);
// The live region that announces the list's notices: present from the start, outside the list (useCombobox).
const notice = () => document.querySelector('[data-combobox-notice]');
const rect = (left, top, width, height) => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
});

describe('Combobox: search', () => {
  it('filters by label or code ignoring accents and always offers «Otro»', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = field();
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveAccessibleDescription('Elige uno.');

    await user.type(input, 'movil');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(optionTexts()).toEqual(['Escaleras móviles RAMP-STAIRS', 'Otro']);

    await user.clear(input);
    await user.type(input, 'tow');
    expect(optionTexts()).toEqual(['Remolque de aeronaves RAMP-TOW', 'Otro']);

    await user.clear(input);
    await user.type(input, 'zzz');
    expect(notice()).toHaveTextContent('Sin coincidencias con «zzz». Elige «Otro» para escribirlo.');
    expect(screen.getByRole('option', { name: 'Otro' })).toBeInTheDocument();
  });

  it('finds every word in any order, in the label, the hint or a keyword such as the employee number', async () => {
    const user = userEvent.setup();
    render(<Harness id="agent" label="Agente" options={agents} allowOther={false} />);
    const input = field('Agente');
    await user.type(input, 'perez JUAN');
    expect(optionValues()).toEqual(['a2']);
    await user.clear(input);
    await user.type(input, 'nunez');
    expect(optionValues()).toEqual(['a3']);
    await user.clear(input);
    await user.type(input, 'a-1023');
    expect(optionValues()).toEqual(['a1']);
    // The shift in the hint, typed with a plain hyphen.
    await user.clear(input);
    await user.type(input, '06:00-14');
    expect(optionValues()).toEqual(['a1', 'a2']);
  });

  it('renders hundreds of options only while open, and filters them', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 600 }, (_, index) => ({ value: `opt-${index}`, label: `Opción ${index}` }));
    render(<Harness id="many" label="Opción" options={many} allowOther={false} />);
    // Closed, the list exists (the field controls it) but holds no option.
    expect(screen.getByRole('listbox', { hidden: true })).toBeInTheDocument();
    expect(screen.queryAllByRole('option', { hidden: true })).toHaveLength(0);
    await user.click(field('Opción'));
    expect(screen.getAllByRole('option')).toHaveLength(600);
    await user.type(field('Opción'), '599');
    expect(optionTexts()).toEqual(['Opción 599']);
  });
});

describe('Combobox: choosing', () => {
  it('navigates with the keyboard and selects with Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = field();
    input.focus();

    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-0');
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-1');
    await user.keyboard('{End}');
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-3');
    await user.keyboard('{PageUp}');
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-0');
    await user.keyboard('{PageDown}');
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-3');
    await user.keyboard('{Home}{Enter}');

    expect(onChange).toHaveBeenCalledWith('RAMP-AC');
    expect(input).toHaveValue('Aire acondicionado');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).not.toHaveAttribute('aria-activedescendant');

    // Opened again, the list starts on the chosen option.
    await user.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-0');
    expect(screen.getByRole('option', { name: /Aire acondicionado/ })).toHaveAttribute('aria-selected', 'true');

    // ArrowUp on a field with nothing chosen starts at the end.
    cleanup();
    render(<Harness />);
    field().focus();
    await user.keyboard('{ArrowUp}');
    expect(field()).toHaveAttribute('aria-activedescendant', 'service-option-3');
  });

  it('selects options and «Otro» with the mouse', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(field());
    // A click opens the list without making any option active, so a stray Enter chooses nothing.
    expect(field()).not.toHaveAttribute('aria-activedescendant');
    await user.click(screen.getByRole('option', { name: /Remolque/ }));
    expect(onChange).toHaveBeenCalledWith('RAMP-TOW');
    expect(field()).toHaveValue('Remolque de aeronaves');

    await user.click(field());
    expect(screen.getByRole('option', { name: /Remolque/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: 'Otro' }));
    expect(onChange).toHaveBeenCalledWith(OTHER_OPTION);
    expect(field()).toHaveValue('Otro');
    // Choosing the option already chosen changes nothing.
    await user.click(field());
    await user.click(screen.getByRole('option', { name: 'Otro' }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('Enter chooses the exact or the single match, never the first of several partial ones', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = field();

    // Every option has an «r»: Enter keeps the list open and says how many match.
    await user.type(input, 'r');
    expect(input).not.toHaveAttribute('aria-activedescendant');
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('3 opciones coinciden con «r»: elige una de la lista.');
    expect(input).toHaveAttribute('aria-invalid', 'true');

    // Typing on clears the message; a single match becomes the active option and Enter chooses it.
    await user.type(input, 'emol');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-activedescendant', 'service-option-0');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('RAMP-TOW');

    // The exact label, in any case and without accents.
    await user.clear(input);
    await user.type(input, 'ESCALERAS MOVILES{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('RAMP-STAIRS');
    expect(input).toHaveValue('Escaleras móviles');
  });

  it('Tab chooses the option the arrows are on, or the exact match; leaving otherwise chooses only the exact match', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<><Harness onChange={onChange} allowOther={false} /><button type="button">Fuera</button></>);
    const input = field();

    await user.type(input, 'ramp');
    await user.keyboard('{ArrowDown}');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('RAMP-AC');
    expect(input).toHaveValue('Aire acondicionado');
    expect(screen.getByRole('button', { name: 'Fuera' })).toHaveFocus();

    // The code is an exact name too.
    await user.clear(input);
    await user.type(input, 'ramp-tow');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('RAMP-TOW');

    // Leaving with the pointer, an exact label is chosen.
    await user.clear(input);
    await user.type(input, '  escaleras   móviles ');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(onChange).toHaveBeenLastCalledWith('RAMP-STAIRS');
    expect(input).toHaveValue('Escaleras móviles');
    expect(input).not.toHaveAttribute('aria-invalid');

    // A single partial match is not chosen by Tab: the text stays and the field says what is wrong.
    await user.clear(input);
    await user.type(input, 'remol');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(input).toHaveValue('remol');
    expect(input).toHaveAccessibleDescription('Elige una opción de la lista.');
  });

  it('keeps a text that names no option, says so with aria-invalid, and leaves the field without a value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<><Harness onChange={onChange} initial="RAMP-AC" /><button type="button">Fuera</button></>);
    const input = field();
    expect(input).toHaveValue('Aire acondicionado');

    await user.clear(input);
    await user.type(input, 'texto libre');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    // Never reverted in silence: the text stays, with the error, and the form no longer has the old value.
    expect(input).toHaveValue('texto libre');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Elige una opción de la lista.');
    expect(screen.getByRole('alert')).toHaveTextContent('Elige una opción de la lista.');
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(input).toHaveAttribute('aria-expanded', 'false');

    // Typing again clears the message; Esc undoes the typing.
    await user.type(input, 'x');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(input).toHaveAccessibleDescription('Elige uno.');
    await user.keyboard('{Escape}');
    expect(input).toHaveValue('');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('a text that names no option never sends the form: Enter opens the list on it again', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(event => event.preventDefault());
    render(
      <form aria-label="Servicio nuevo" onSubmit={onSubmit}>
        <Harness allowOther={false} />
        <button type="submit">Guardar</button>
      </form>,
    );
    const input = field();
    await user.type(input, 'zzz');
    // The toggle judges the text and closes the list; the focus stays in the field.
    await user.click(screen.getByRole('button', { name: 'Mostrar opciones de Servicio' }));
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('Elige una opción de la lista.');
    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(notice()).toHaveTextContent('Sin coincidencias con «zzz».');

    // With an option chosen and the list closed, Enter sends the form as usual.
    await user.clear(input);
    await user.type(input, 'aire acondicionado{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('closes with Escape without propagating and undoes the typing; closed, Escape reaches the page', async () => {
    const user = userEvent.setup();
    const windowEscape = vi.fn();
    const listener = event => { if (event.key === 'Escape') windowEscape(); };
    window.addEventListener('keydown', listener);
    try {
      render(<><Harness /><button type="button">Fuera</button></>);
      const input = field();

      await user.type(input, 'aire');
      await user.keyboard('{Escape}');
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(input).toHaveValue('');
      expect(windowEscape).not.toHaveBeenCalled();

      // A closed list leaves Esc to the dialog or the drawer around the field.
      await user.keyboard('{Escape}');
      expect(windowEscape).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('keydown', listener);
    }
  });

  it('a new value from the caller drops a text that was left in the field', async () => {
    const user = userEvent.setup();
    function Resettable() {
      const [value, setValue] = useState('');
      return <>
        <Combobox id="service" label="Servicio" value={value} options={options} onChange={setValue} allowOther={false} />
        <button type="button" onClick={() => setValue('RAMP-TOW')}>Usar remolque</button>
      </>;
    }
    render(<Resettable />);
    await user.type(field(), 'zzz');
    // Leaving the field for the button judges the text first; the button then sets a value.
    await user.click(screen.getByRole('button', { name: 'Usar remolque' }));
    expect(field()).toHaveValue('Remolque de aeronaves');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(field()).not.toHaveAttribute('aria-invalid');
  });
});

describe('Combobox: groups and disabled options', () => {
  function Agents(props) {
    return <Harness id="agent" label="Agente" options={agents} allowOther={false} {...props} />;
  }

  it('lists options under their group headings, in the order the groups first appear', async () => {
    const user = userEvent.setup();
    render(<Agents />);
    await user.click(field('Agente'));
    expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-labelledby'))
      .map(id => document.getElementById(id).textContent)).toEqual(['Disponibles', 'No disponibles']);
    expect(within(screen.getByRole('group', { name: 'Disponibles' })).getAllByRole('option')
      .map(option => option.dataset.value)).toEqual(['a1', 'a3']);
    // The keyboard follows the order on screen: the available ones first.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /Ana Ruiz/ })).toHaveAttribute('data-active', 'true');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /Lucía Núñez/ })).toHaveAttribute('data-active', 'true');

    // A press on a heading keeps the list open and the focus in the field.
    await user.click(screen.getByText('No disponibles'));
    expect(field('Agente')).toHaveFocus();
    expect(field('Agente')).toHaveAttribute('aria-expanded', 'true');

    // A group with no match is not drawn.
    await user.type(field('Agente'), 'ana');
    expect(screen.getAllByRole('group')).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Disponibles' })).toBeInTheDocument();
  });

  it('a disabled option says why in its accessible name and is never chosen with the pointer or the keyboard', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<><Agents onChange={onChange} /><button type="button">Fuera</button></>);
    await user.click(field('Agente'));
    const juan = screen.getByRole('option', { name: /Juan Pérez/ });
    expect(juan).toHaveAttribute('aria-disabled', 'true');
    expect(juan).toHaveAccessibleName(`Juan Pérez 06:00–14:00, no se puede elegir: ${JUAN_REASONS}`);
    // Without a reason it still says it cannot be chosen.
    expect(screen.getByRole('option', { name: /Pedro Gómez/ }))
      .toHaveAccessibleName('Pedro Gómez, no se puede elegir: No está disponible.');
    // An option that can be chosen is only its label and hint.
    expect(screen.getByRole('option', { name: /Ana Ruiz/ })).toHaveAccessibleName('Ana Ruiz 06:00–14:00');
    expect(screen.getByRole('option', { name: /Ana Ruiz/ })).not.toHaveAttribute('aria-disabled');

    await user.click(juan);
    expect(onChange).not.toHaveBeenCalled();
    expect(field('Agente')).toHaveAttribute('aria-expanded', 'true');

    // The arrows reach it, and Enter on it chooses nothing.
    await user.keyboard('{Home}{ArrowDown}{ArrowDown}');
    expect(field('Agente')).toHaveAttribute('aria-activedescendant', juan.id);
    await user.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    expect(field('Agente')).toHaveAttribute('aria-expanded', 'true');
    // Tab moves on without choosing it.
    await user.tab();
    expect(onChange).not.toHaveBeenCalled();
    expect(field('Agente')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Fuera' })).toHaveFocus();
  });

  it('shows the reason in a tooltip beside the list while the pointer or the keyboard is on the option', async () => {
    const user = userEvent.setup();
    render(<Agents />);
    await user.click(field('Agente'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    await user.hover(screen.getByRole('option', { name: /Juan Pérez/ }));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveAttribute('id', 'agent-reason');
    expect(within(tooltip).getByText('No se puede elegir')).toBeInTheDocument();
    expect(within(tooltip).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Le falta: licencia de conducir (más de 2 posiciones).', 'Permiso X vencido el 08-dic.',
    ]);
    // It floats outside the list, never takes the pointer, and is placed beside the list.
    expect(within(screen.getByRole('listbox')).queryByRole('tooltip')).not.toBeInTheDocument();
    expect(tooltip).toHaveClass('pointer-events-none', 'fixed');
    expect(tooltip).toHaveAttribute('data-side', 'end');

    // An option that can be chosen has none; leaving the list hides it.
    await user.hover(screen.getByRole('option', { name: /Ana Ruiz/ }));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.hover(screen.getByRole('option', { name: /Pedro Gómez/ }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('No se puede elegirNo está disponible.');
    await user.unhover(screen.getByRole('listbox'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    // The keyboard shows it too; a tap (a click) on the option as well.
    await user.keyboard('{End}');
    expect(screen.getByRole('tooltip')).toHaveTextContent('No está disponible.');
    await user.keyboard('{Home}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /Juan Pérez/ }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Permiso X vencido el 08-dic.');
    // Closing the list closes it.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('a list opened onto a disabled option is placed before its tooltip, which stays level with that option', async () => {
    const user = userEvent.setup();
    // Boxes as a browser draws them: the field where it is, the list and the tooltip where their inline style puts
    // them (a box never placed is at the screen's corner), and each option one row further down its list.
    const at = node => ({ left: Number.parseFloat(node.style.left) || 0, top: Number.parseFloat(node.style.top) || 0 });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      if (this.matches('[data-combobox] > div:first-child')) return rect(100, 100, 300, 36);
      if (this.matches('[data-combobox-popup]')) return rect(at(this).left, at(this).top, 300, 200);
      if (this.getAttribute('role') === 'tooltip') return rect(at(this).left, at(this).top, 200, 60);
      if (this.getAttribute('role') === 'option') {
        const popup = this.closest('[data-combobox-popup]');
        const row = [...popup.querySelectorAll('[role="option"]')].indexOf(this);
        return rect(at(popup).left, at(popup).top + 8 + row * 36, 300, 36);
      }
      return rect(0, 0, 0, 0);
    });
    // The record's agent can no longer be chosen (a renewal in Gestión Humana): a click opens the list on him.
    render(<Agents initial="a2" />);
    await user.click(field('Agente'));
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('Permiso X vencido el 08-dic.');
    // The list hangs under its field; Juan Pérez is its third row (Ana and Lucía are listed first, as available).
    const listTop = 136 + LIST_GAP;
    expect(screen.getByRole('listbox').closest('[data-combobox-popup]').style.top).toBe(`${listTop}px`);
    expect(tooltip.style.left).toBe(`${400 + TOOLTIP_GAP}px`);
    expect(tooltip.style.top).toBe(`${listTop + 8 + 2 * 36}px`);
  });

  it('a typed name of a disabled option is refused with its reason', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<><Agents onChange={onChange} initial="a1" /><button type="button">Fuera</button></>);
    const input = field('Agente');
    await user.clear(input);
    await user.type(input, 'juan perez');
    // The exact name makes it the active option, so its reason already shows.
    expect(screen.getByRole('tooltip')).toHaveTextContent('Permiso X vencido el 08-dic.');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(screen.getByRole('alert')).toHaveTextContent(`«Juan Pérez» no se puede elegir: ${JUAN_REASONS}`);
    expect(input).toHaveValue('juan perez');

    // Enter on the single match of a disabled option says why and keeps the list open on it.
    await user.clear(input);
    await user.type(input, 'gomez');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('«Pedro Gómez» no se puede elegir: No está disponible.');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('tooltip')).toHaveTextContent('No está disponible.');

    // Leaving the field on a text that only finds an option that cannot be chosen says why too.
    await user.clear(input);
    await user.type(input, 'pedr');
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('«Pedro Gómez» no se puede elegir: No está disponible.');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    // A text that finds several options, one of them unavailable, says how many match.
    await user.clear(input);
    await user.type(input, '06:00');
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('2 opciones coinciden con «06:00»: elige una de la lista.');
  });
});

describe('Combobox: the list and its parts', () => {
  it('keeps aria-activedescendant on an existing option, drops it when nothing matches, and always has its listbox', async () => {
    const user = userEvent.setup();
    render(<Harness allowOther={false} />);
    const input = field();
    const listbox = document.getElementById(input.getAttribute('aria-controls'));
    expect(listbox).toHaveAttribute('role', 'listbox');
    expect(listbox).toHaveAttribute('aria-label', 'Servicio');

    await user.type(input, 'zzz');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(input).not.toHaveAttribute('aria-activedescendant');
    await user.keyboard('{ArrowDown}{End}{PageDown}');
    expect(input).not.toHaveAttribute('aria-activedescendant');
    expect(notice()).toHaveTextContent('Sin coincidencias con «zzz».');
  });

  it('announces its notices through a live region there before them, outside the list, and no status of its own', async () => {
    const user = userEvent.setup();
    render(<Harness allowOther={false} />);
    const region = notice();
    // Present and empty before any notice, outside the list that is hidden while closed: a screen reader announces
    // the first notice too, as a change of a region it already knows (one inserted with its text is not announced).
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveAttribute('aria-atomic', 'true');
    expect(region).toBeEmptyDOMElement();
    expect(region.closest('[data-combobox-popup]')).toBeNull();

    await user.type(field(), 'zzz');
    expect(notice()).toBe(region);
    expect(region).toHaveTextContent('Sin coincidencias con «zzz».');
    // The list shows it to the eye; the screen reader hears it once, from the region.
    const popup = screen.getByRole('listbox').closest('[data-combobox-popup]');
    expect(within(popup).getByText('Sin coincidencias con «zzz».')).toHaveAttribute('aria-hidden', 'true');
    // A screen's own status stays the only one: the field adds none.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(region).toBeEmptyDOMElement();
  });

  it('places its list with position fixed under the field', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(field());
    const popup = screen.getByRole('listbox').closest('[data-combobox-popup]');
    expect(popup).toHaveClass('fixed');
    expect(popup).toHaveAttribute('data-side', 'below');
    expect(popup.style.top).toMatch(/px$/);
    expect(popup.style.width).toMatch(/px$/);
  });

  it('a footer stays usable: a press keeps the list open, Tab reaches its controls and Esc comes back to the field', async () => {
    const user = userEvent.setup();
    const windowEscape = vi.fn();
    const listener = event => { if (event.key === 'Escape') windowEscape(); };
    function WithFooter() {
      const [expanded, setExpanded] = useState(false);
      return <>
        <Harness id="agent" label="Agente" options={agents} allowOther={false} footer={<div>
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
            ¿Falta alguien? 1 sin turno
          </button>
          {expanded ? <p>Marta Díaz: sin turno ese día.</p> : null}
        </div>} />
        <button type="button">Fuera</button>
      </>;
    }
    window.addEventListener('keydown', listener);
    try {
      render(<WithFooter />);
      const input = field('Agente');
      await user.click(input);
      const missing = screen.getByRole('button', { name: '¿Falta alguien? 1 sin turno' });
      // The footer is not an option of the list.
      expect(within(screen.getByRole('listbox')).queryByText(/Falta alguien/)).not.toBeInTheDocument();
      await user.click(missing);
      expect(screen.getByText('Marta Díaz: sin turno ese día.')).toBeInTheDocument();
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute('aria-expanded', 'true');

      await user.tab();
      expect(missing).toHaveFocus();
      expect(input).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard('{Escape}');
      expect(input).toHaveFocus();
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(windowEscape).not.toHaveBeenCalled();

      // Out of the footer, the list closes.
      await user.click(input);
      await user.tab();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Fuera' })).toHaveFocus();
      expect(input).toHaveAttribute('aria-expanded', 'false');
    } finally {
      window.removeEventListener('keydown', listener);
    }
  });

  it('with a footer, Tab still chooses the option the arrows are on, or the exact name, and moves on', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<>
      <Harness id="agent" label="Agente" options={agents} allowOther={false} onChange={onChange}
        footer={<button type="button">¿Falta alguien?</button>} />
      <button type="button">Fuera</button>
    </>);
    const input = field('Agente');
    input.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('a3');
    expect(screen.getByRole('button', { name: 'Fuera' })).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'false');

    await user.clear(input);
    await user.type(input, 'ana ruiz');
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith('a1');
    expect(screen.getByRole('button', { name: 'Fuera' })).toHaveFocus();

    // On an option that cannot be chosen there is nothing to choose: Tab goes into the footer.
    await user.click(input);
    await user.keyboard('{End}');
    expect(screen.getByRole('option', { name: /Pedro Gómez/ })).toHaveAttribute('data-active', 'true');
    await user.tab();
    expect(screen.getByRole('button', { name: '¿Falta alguien?' })).toHaveFocus();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('puts data-testid on its text field, and leaves a key that composes a character alone', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness data-testid="service-field" onChange={onChange} allowOther={false} />);
    const input = screen.getByTestId('service-field');
    expect(input).toBe(field());
    await user.type(input, 'remol');
    // Enter that ends an IME composition writes the character: it chooses nothing.
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('RAMP-TOW');
  });

  it('a clearable field clears with its button or an emptied text; another one undoes the emptied text', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<><Harness onChange={onChange} initial="RAMP-AC" clearable /><button type="button">Fuera</button></>);
    await user.click(screen.getByRole('button', { name: 'Borrar la selección de Servicio' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(field()).toHaveValue('');
    expect(field()).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Borrar la selección de Servicio' })).not.toBeInTheDocument();

    await user.type(field(), 'aire acondicionado{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('RAMP-AC');
    await user.clear(field());
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    cleanup();
    onChange.mockClear();
    render(<><Harness onChange={onChange} initial="RAMP-AC" /><button type="button">Fuera</button></>);
    expect(screen.queryByRole('button', { name: /Borrar la selección/ })).not.toBeInTheDocument();
    await user.clear(field());
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveValue('Aire acondicionado');
  });

  it('opens and closes with its button, which takes no focus', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const toggle = screen.getByRole('button', { name: 'Mostrar opciones de Servicio' });
    expect(toggle).toHaveAttribute('tabindex', '-1');
    await user.click(toggle);
    expect(field()).toHaveAttribute('aria-expanded', 'true');
    expect(field()).toHaveFocus();
    await user.click(toggle);
    expect(field()).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Combobox: field', () => {
  it('marks the field invalid and describes the error', () => {
    render(<Harness error="Selecciona un servicio." />);
    const input = field();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Selecciona un servicio.');
    expect(input).toHaveClass('border-status-danger');
    // The form's own error is no alert of the field: the form decides how it announces it.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a required field is announced and marked with an asterisk that is not part of its name', () => {
    render(<Harness required />);
    expect(field()).toHaveAttribute('aria-required', 'true');
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true');
  });

  it('requiredMark={false} announces a required field without the asterisk its unmarked neighbours lack', () => {
    render(<Harness required requiredMark={false} />);
    expect(field()).toHaveAttribute('aria-required', 'true');
    expect(screen.queryByText('*')).not.toBeInTheDocument();
  });

  it('a disabled field does not open, and its hidden input sends nothing', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness disabled name="service" initial="RAMP-TOW" />);
    expect(field()).toBeDisabled();
    expect(field()).toHaveValue('Remolque de aeronaves');
    expect(screen.getByRole('button', { name: 'Mostrar opciones de Servicio' })).toBeDisabled();
    await user.click(field());
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('input[type="hidden"][name="service"]')).toBeDisabled();
  });

  it('with a name, the form receives the chosen value', async () => {
    const user = userEvent.setup();
    render(<form aria-label="Servicio nuevo"><Harness name="service" allowOther={false} /></form>);
    const form = screen.getByRole('form', { name: 'Servicio nuevo' });
    expect(new FormData(form).get('service')).toBe('');
    await user.type(field(), 'remolque de aeronaves');
    await user.tab();
    expect(new FormData(form).get('service')).toBe('RAMP-TOW');
  });

  it('without a label it is named by aria-labelledby, its list too, and its button says what it opens', async () => {
    const user = userEvent.setup();
    render(<>
      <h3 id="unit-heading">Unidad de cobro</h3>
      <Combobox aria-labelledby="unit-heading" value="" options={options} onChange={() => {}} allowOther={false} />
    </>);
    const input = screen.getByRole('combobox', { name: 'Unidad de cobro' });
    expect(input.id).not.toBe('');
    await user.click(input);
    expect(screen.getByRole('listbox', { name: 'Unidad de cobro' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mostrar opciones' })).toBeInTheDocument();
  });

  it('says there is nothing to choose with emptyText, and addresses the person as usted when asked', async () => {
    const user = userEvent.setup();
    render(<Harness options={[]} allowOther={false} emptyText="No hay agentes con turno ese día." />);
    const region = notice();
    expect(region).toBeEmptyDOMElement();
    await user.click(field());
    // The region was there before the list opened on nothing, so the text is announced.
    expect(notice()).toBe(region);
    expect(region).toHaveTextContent('No hay agentes con turno ese día.');
    expect(screen.queryAllByRole('option')).toHaveLength(0);

    cleanup();
    render(<><Harness register="usted" allowOther={false} /><button type="button">Fuera</button></>);
    await user.type(field(), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(screen.getByRole('alert')).toHaveTextContent(COMBOBOX_MESSAGES.usted.notInList);
    expect(COMBOBOX_MESSAGES.usted.notInList).toBe('Elija una opción de la lista.');
  });

  it('speaks the language of a translated screen, and Spanish outside one whatever the account chose', async () => {
    const user = userEvent.setup();
    act(() => resetLanguageForTests('en'));
    // Agentes de rampa under /admin-occ/users: the OCC frame's LanguageScope, in the English the account chose.
    render(<LanguageScope><Harness label="Supervisor" options={agents} allowOther={false} />
      <button type="button">Outside</button></LanguageScope>);
    expect(screen.getByRole('button', { name: 'Show the options of Supervisor' })).toBeInTheDocument();
    await user.type(field('Supervisor'), 'zzz');
    expect(notice()).toHaveTextContent('No option matches “zzz”.');
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.getByRole('alert')).toHaveTextContent(COMBOBOX_MESSAGES.en.notInList);
    expect(COMBOBOX_MESSAGES.en.notInList).toBe('Choose an option from the list.');
    // English has no tú or usted: `register` only applies to the Spanish.
    cleanup();
    render(<LanguageScope><Harness label="Supervisor" options={agents} allowOther={false} register="usted" /></LanguageScope>);
    await user.click(field('Supervisor'));
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('option', { name: /Juan Pérez/ })).toHaveAccessibleName(
      'Juan Pérez 06:00–14:00, cannot be chosen: Le falta: licencia de conducir (más de 2 posiciones). Permiso X vencido el 08-dic.');

    // Outside a LanguageScope (a screen not translated yet) it stays in Spanish.
    cleanup();
    render(<><Harness label="Supervisor" options={agents} allowOther={false} /><button type="button">Fuera</button></>);
    expect(screen.getByRole('button', { name: 'Mostrar opciones de Supervisor' })).toBeInTheDocument();
    await user.type(field('Supervisor'), 'zzz');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(screen.getByRole('alert')).toHaveTextContent(COMBOBOX_MESSAGES.tu.notInList);
  });

  it('keeps the field when the window loses the focus', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = field();
    await user.type(input, 'zzz');
    // Another application takes the focus: the field still holds it here, and nothing is judged.
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });
});
