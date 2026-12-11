import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFormValidation } from '../../components/formValidation';
import { LanguageScope } from '../../i18n/LanguageScope';
import { resetLanguageForTests } from '../../i18n/languageStore';
import { findLegacyColourClasses } from '../../styles/occLegacyBridge';
import OccField, {
  OCC_CONTROL_KINDS, OccComboboxField, OccSelectField, OccTextField, OccTextareaField, occControlClass,
} from './OccField';

afterEach(() => {
  cleanup();
  resetLanguageForTests();
});

const classesOf = element => element.className.split(/\s+/).filter(Boolean);
const describedBy = element => (element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  .map(id => document.getElementById(id)?.textContent);
// A task later, every mutation observer has been called.
const observersDone = () => new Promise(resolve => { setTimeout(resolve, 0); });
// The live region that announces a combobox's notices (useCombobox: present from the start, not role="status").
const notice = () => document.querySelector('[data-combobox-notice]');

describe('OccField', () => {
  it('names the control by its exact label and describes it with its hint', () => {
    render(<>
      <OccField label="Agente" hint="Solo los agentes con turno en la terminal." className="w-64">
        {control => <select {...control} required><option value="">Elige un agente</option></select>}
      </OccField>
      <OccField id="coverage-vehicle" label="Vehículo">
        {control => <input {...control} />}
      </OccField>
    </>);
    // The label is the name, word for word: no asterisk and no «(obligatorio)», even on a required control.
    const agent = screen.getByRole('combobox', { name: 'Agente' });
    expect(agent).toBeRequired();
    expect(screen.getByText('Agente').tagName).toBe('LABEL');
    expect(screen.getByText('Agente').textContent).toBe('Agente');
    expect(describedBy(agent)).toEqual(['Solo los agentes con turno en la terminal.']);
    expect(agent).not.toHaveAttribute('aria-invalid');
    const field = agent.closest('[data-occ-field]');
    expect(classesOf(field).at(-1)).toBe('w-64');
    expect(screen.getByText('Solo los agentes con turno en la terminal.')).toHaveClass('text-occ-muted');

    // The caller's id is kept; without a hint the control is not described.
    const vehicle = screen.getByLabelText('Vehículo');
    expect(vehicle).toHaveAttribute('id', 'coverage-vehicle');
    expect(vehicle).not.toHaveAttribute('aria-describedby');
    // Two fields never share a generated id.
    expect(agent.id).not.toBe('');
    expect(agent.id).not.toBe(vehicle.id);
  });

  it('an error is an alert of its own, in the red of the OCC, and marks the control invalid', () => {
    const { rerender } = render(
      <OccField label="Motivo" hint="Queda en la auditoría." error="Escribe al menos 8 caracteres.">
        {control => <textarea {...control} />}
      </OccField>,
    );
    const reason = screen.getByRole('textbox', { name: 'Motivo' });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Escribe al menos 8 caracteres.');
    expect(alert.tagName).toBe('P');
    expect(alert).toHaveAttribute('data-occ-field-error');
    expect(classesOf(alert)).toEqual(['text-xs', 'font-medium', 'text-occ-danger']);
    // Never the class of the system's own messages, whose observer would take it away (see the next case).
    expect(alert).not.toHaveClass('form-validation-message');
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    // The hint and the error both describe the control, the hint first.
    expect(describedBy(reason)).toEqual(['Queda en la auditoría.', 'Escribe al menos 8 caracteres.']);
    expect(reason).toHaveAccessibleDescription('Queda en la auditoría. Escribe al menos 8 caracteres.');

    // Fixed, the control is valid again and the message is gone.
    rerender(
      <OccField label="Motivo" hint="Queda en la auditoría.">{control => <textarea {...control} />}</OccField>,
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(reason).not.toHaveAttribute('aria-invalid');
    expect(describedBy(reason)).toEqual(['Queda en la auditoría.']);
  });

  it('keeps its error next to the system validation of app/layout.jsx, and takes it away itself', async () => {
    // FormValidationMessages runs this on every route: its observer removes each `form-validation-message` that none
    // of its own fields names.
    const uninstall = installFormValidation(document);
    try {
      // The observer is at work: a message no field names goes away.
      const orphan = document.createElement('p');
      orphan.id = 'orphan-message';
      orphan.className = 'form-validation-message';
      document.body.append(orphan);
      await observersDone();
      expect(document.getElementById('orphan-message')).toBeNull();

      const { rerender } = render(
        <OccField label="Motivo" error="Escribe al menos 8 caracteres.">{control => <textarea {...control} />}</OccField>,
      );
      await observersDone();
      // Another change of the page calls the observer again.
      document.body.append(document.createElement('div'));
      await observersDone();
      const reason = screen.getByRole('textbox', { name: 'Motivo' });
      expect(screen.getByRole('alert')).toHaveTextContent('Escribe al menos 8 caracteres.');
      expect(reason).toHaveAttribute('aria-invalid', 'true');
      expect(reason).toHaveAccessibleDescription('Escribe al menos 8 caracteres.');

      // Fixed, React removes its own message: nobody took it before, so nothing throws.
      expect(() => rerender(
        <OccField label="Motivo">{control => <textarea {...control} />}</OccField>,
      )).not.toThrow();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(reason).not.toHaveAttribute('aria-describedby');
    } finally {
      uninstall();
    }
  });

  it('the text, select and textarea helpers forward value, onChange and constraints', async () => {
    const onSelect = vi.fn();
    function Form() {
      const [code, setCode] = useState('');
      return (
        <form aria-label="Nueva terminal">
          <OccTextField label="Código" value={code} onChange={event => setCode(event.target.value)} required maxLength={16}
            placeholder="C" controlClassName="w-28 font-mono" className="w-40" aria-describedby="external-note" />
          <OccSelectField label="Tamaño máximo" value="" onChange={event => onSelect(event.target.value)}
            error="Elige un tamaño.">
            <option value="">Sin límite</option>
            <option value="Narrowbody">Fuselaje estrecho</option>
          </OccSelectField>
          <OccTextareaField label="Motivo" defaultValue="" minLength={8} maxLength={2000} disabled />
          <OccTextField label="Fecha" type="date" defaultValue="2026-11-14" />
          <p id="external-note">Nota de la pantalla.</p>
        </form>
      );
    }
    render(<Form />);
    const code = screen.getByRole('textbox', { name: 'Código' });
    await userEvent.type(code, 'C2');
    expect(code).toHaveValue('C2');
    expect(code).toBeRequired();
    expect(code).toHaveAttribute('maxlength', '16');
    expect(code).toHaveAttribute('placeholder', 'C');
    expect(code).toHaveAttribute('type', 'text');
    // The control takes the well and the caller's classes; the field takes className.
    expect(classesOf(code)).toEqual(expect.arrayContaining([...occControlClass().split(' '), 'w-28', 'font-mono']));
    expect(classesOf(code.closest('[data-occ-field]')).at(-1)).toBe('w-40');
    // A description of the caller's own stays next to the field's.
    expect(describedBy(code)).toEqual(['Nota de la pantalla.']);

    const size = screen.getByRole('combobox', { name: 'Tamaño máximo' });
    fireEvent.change(size, { target: { value: 'Narrowbody' } });
    expect(onSelect).toHaveBeenCalledWith('Narrowbody');
    expect(size).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Sin límite', 'Fuselaje estrecho']);

    const reason = screen.getByRole('textbox', { name: 'Motivo' });
    expect(reason.tagName).toBe('TEXTAREA');
    expect(reason).toBeDisabled();
    expect(reason).toHaveAttribute('rows', '3');
    expect(reason).toHaveAttribute('minlength', '8');
    expect(classesOf(reason)).toEqual(expect.arrayContaining(occControlClass({ kind: 'textarea' }).split(' ')));
    expect(screen.getByLabelText('Fecha')).toHaveAttribute('type', 'date');
  });

  it('draws the control well on occ tokens, 32 px high and 44 px on a touch screen, and refuses an unknown kind', () => {
    expect(OCC_CONTROL_KINDS).toEqual(['input', 'select', 'textarea']);
    for (const kind of OCC_CONTROL_KINDS) {
      const classes = occControlClass({ kind }).split(' ');
      expect(classes, kind).toEqual(expect.arrayContaining(['rounded', 'border-occ-line-strong', 'bg-occ-field',
        'text-occ-text', 'placeholder:text-occ-faint', 'aria-[invalid=true]:border-occ-danger']));
      expect(classes.includes('h-8') && classes.includes('[@media(pointer:coarse)]:h-11'), kind).toBe(kind !== 'textarea');
      expect(findLegacyColourClasses(classes.join(' ')), kind).toEqual([]);
    }
    expect(() => occControlClass({ kind: 'checkbox' })).toThrow(RangeError);
  });
});

describe('OccComboboxField', () => {
  const agents = [
    { value: 'a1', label: 'Ana Ruiz', hint: '06:00–14:00', keywords: ['A-1023'], group: 'Disponibles' },
    { value: 'a3', label: 'Lucía Núñez', hint: '14:00–22:00', group: 'Disponibles' },
    { value: 'a2', label: 'Juan Pérez', hint: '06:00–14:00', group: 'No disponibles', disabled: true,
      reason: 'Permiso X vencido el 08-dic.' },
  ];

  function AgentField({ onChange = () => {}, ...props }) {
    const [value, setValue] = useState('');
    return <>
      <OccComboboxField label="Agente" hint="Solo los agentes con turno en la terminal." value={value} options={agents}
        onChange={next => { setValue(next); onChange(next); }} placeholder="Nombre o número" {...props} />
      <button type="button">Fuera</button>
    </>;
  }

  it('is named by its exact label, described by its hint, drawn in the well of the OCC, and chooses from the list', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AgentField onChange={onChange} className="w-64" required />);
    const input = screen.getByRole('combobox', { name: 'Agente' });
    expect(screen.getByText('Agente').tagName).toBe('LABEL');
    expect(screen.getByText('Agente').textContent).toBe('Agente');
    expect(input).toHaveAccessibleDescription('Solo los agentes con turno en la terminal.');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAttribute('placeholder', 'Nombre o número');
    expect(classesOf(input)).toEqual(expect.arrayContaining([...occControlClass().split(' '), 'w-full']));
    expect(classesOf(input.closest('[data-occ-field]')).at(-1)).toBe('w-64');
    expect(screen.getByRole('button', { name: 'Mostrar opciones de Agente' })).toBeInTheDocument();

    await user.type(input, 'a-1023{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('a1');
    expect(input).toHaveValue('Ana Ruiz');
    // No «Otro» unless the screen asks for it.
    await user.click(input);
    expect(screen.getAllByRole('option').map(option => option.dataset.value)).toEqual(['a1', 'a3', 'a2']);
  });

  it('a text that names no option is the error of the field, an alert, until the person types again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AgentField onChange={onChange} />);
    const input = screen.getByRole('combobox', { name: 'Agente' });
    await user.type(input, 'marta');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Elige una opción de la lista.');
    expect(alert).toHaveAttribute('data-occ-field-error');
    expect(alert).not.toHaveClass('form-validation-message');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Solo los agentes con turno en la terminal. Elige una opción de la lista.');
    expect(input).toHaveValue('marta');
    expect(onChange).not.toHaveBeenCalled();

    await user.type(input, 'a');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('the screen\'s own error shows while the text in the field is fine, and gives way to the field\'s', async () => {
    const user = userEvent.setup();
    render(<AgentField error="Elige un agente para la posición C1." />);
    const input = screen.getByRole('combobox', { name: 'Agente' });
    expect(screen.getByRole('alert')).toHaveTextContent('Elige un agente para la posición C1.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    await user.type(input, 'juan perez');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(screen.getByRole('alert')).toHaveTextContent('«Juan Pérez» no se puede elegir: Permiso X vencido el 08-dic.');
  });

  it('paints the field, its list and the tooltip of an option that cannot be chosen with occ tokens only', async () => {
    const user = userEvent.setup();
    render(<AgentField clearable footer={<p>¿Falta alguien? 1 sin turno</p>} />);
    const input = screen.getByRole('combobox', { name: 'Agente' });
    await user.click(input);
    await user.keyboard('{ArrowDown}');
    const juan = screen.getByRole('option', { name: /Juan Pérez/ });
    expect(juan).toHaveAccessibleName('Juan Pérez 06:00–14:00, no se puede elegir: Permiso X vencido el 08-dic.');
    await user.hover(juan);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('No se puede elegirPermiso X vencido el 08-dic.');

    const popup = screen.getByRole('listbox').closest('[data-combobox-popup]');
    expect(classesOf(popup)).toEqual(expect.arrayContaining(['bg-occ-panel-raised', 'border-occ-line-strong']));
    expect(classesOf(tooltip)).toEqual(expect.arrayContaining(['bg-occ-panel-float', 'text-occ-text']));
    expect(classesOf(juan)).toEqual(expect.arrayContaining(['text-occ-muted', 'bg-occ-accent-soft']));
    const classes = [input.closest('[data-occ-field]'), popup, tooltip]
      .flatMap(root => [root, ...root.querySelectorAll('*')])
      .flatMap(element => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));
    expect(classes.length).toBeGreaterThan(20);
    expect(findLegacyColourClasses(classes.join(' '))).toEqual([]);
    expect(classes.filter(name => /shadow|uppercase|tracking|text-\[|#/.test(name))).toEqual([]);
  });

  it('speaks the language of its screen, and Spanish outside a translated one', async () => {
    const user = userEvent.setup();
    resetLanguageForTests('en');
    render(<LanguageScope><AgentField /></LanguageScope>);
    const input = screen.getByRole('combobox', { name: 'Agente' });
    expect(screen.getByRole('button', { name: 'Show the options of Agente' })).toBeInTheDocument();
    await user.type(input, 'zzz');
    expect(notice()).toHaveTextContent('No option matches “zzz”.');
    await user.click(screen.getByRole('button', { name: 'Fuera' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an option from the list.');
    await user.clear(input);
    await user.click(input);
    expect(screen.getByRole('option', { name: /Juan Pérez/ }))
      .toHaveAccessibleName('Juan Pérez 06:00–14:00, cannot be chosen: Permiso X vencido el 08-dic.');

    cleanup();
    render(<AgentField />);
    expect(screen.getByRole('button', { name: 'Mostrar opciones de Agente' })).toBeInTheDocument();
  });
});
