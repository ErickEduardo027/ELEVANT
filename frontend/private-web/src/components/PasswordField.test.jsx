import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import PasswordField, { splitInputClasses } from './PasswordField';
import { installFormValidation } from './formValidation';

const css = file => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** Declarations of the rule whose selector list is exactly `selector`. */
function rule(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : null;
}

let uninstall;
beforeEach(() => { uninstall = installFormValidation(document); });
afterEach(() => uninstall());

it('keeps the eye next to the input, with its name and keyboard order, and the message lands below in the same box', () => {
  render(<form><PasswordField label="Nueva contraseña" id="pw" inputClassName="mt-1 block w-full" required minLength={14} /></form>);
  const input = screen.getByLabelText('Nueva contraseña');
  const eye = screen.getByRole('button', { name: 'Mostrar nueva contraseña' });
  expect(input.nextElementSibling).toBe(eye);

  fireEvent.invalid(input);
  const message = document.getElementById(input.getAttribute('aria-describedby'));
  expect(message).toHaveTextContent('Complete este campo.');
  // The message shares the box with the eye: that is why the eye must be anchored to the input's row, not to the box.
  expect(message.parentElement).toBe(eye.parentElement);
  expect(input.compareDocumentPosition(eye) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(eye);
  expect(screen.getByRole('button', { name: 'Ocultar nueva contraseña' })).toHaveAttribute('aria-pressed', 'true');
  expect(input).toHaveAttribute('type', 'text');
});

it('moves the vertical margin of the input to its box, so the input row is exactly the input', () => {
  expect(splitInputClasses('mt-1 block w-full sm:my-2 -mb-px mx-2 px-3 py-2 rounded-lg dark:bg-surface-dark'))
    .toEqual({ box: 'mt-1 sm:my-2 -mb-px', input: 'block w-full mx-2 px-3 py-2 rounded-lg dark:bg-surface-dark' });
  render(<PasswordField label="Clave" id="k" inputClassName="mt-1 block w-full" />);
  const input = screen.getByLabelText('Clave');
  expect(input).toHaveClass('block', 'w-full', 'elevant-password-field__input');
  expect(input).not.toHaveClass('mt-1');
  expect(input.parentElement).toHaveClass('elevant-password-field', 'mt-1');
});

it('anchors the eye to the input row of the box, never to the whole box that also holds the message', () => {
  const field = css('./PasswordField.css');
  const box = rule(field, '.elevant-password-field');
  expect(box).toMatch(/display:\s*grid/);
  expect(box).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  expect(rule(field, '.elevant-password-field__input')).toMatch(/grid-area:\s*1\s*\/\s*1/);
  const toggle = rule(field, '.elevant-password-field__toggle');
  // top: 50% is measured on the containing block: with grid-area it is the input's row, without it the whole box.
  expect(toggle).toMatch(/grid-area:\s*1\s*\/\s*1/);
  expect(toggle).toMatch(/position:\s*absolute/);
  expect(toggle).toMatch(/top:\s*50%/);

  // The first sign-in's change of password restyles the eye; it keeps it on the input's row as well.
  const login = css('../features/auth/LoginPage.css');
  expect(rule(login, '.elv-form .elevant-password-field__toggle')).toMatch(/grid-area:\s*1\s*\/\s*1/);
  expect(login).not.toMatch(/\.elevant-password-field\s*[,{][^}]*display:\s*(?!grid)/);
});
