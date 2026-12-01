// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import EtutApp from './etut-app';

function mockViewport(compact: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches: compact,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
}

beforeEach(() => {
  localStorage.clear();
  mockViewport(false);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the selected theme across a new visit', () => {
  const firstVisit = render(<EtutApp />);
  fireEvent.click(screen.getByRole('button', { name: 'Tema' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kuzey Işıkları' }));
  expect(localStorage.getItem('etut-theme')).toBe('north');

  firstVisit.unmount();
  render(<EtutApp />);
  fireEvent.click(screen.getByRole('button', { name: 'Tema' }));
  expect(screen.getByRole('button', { name: 'Kuzey Işıkları' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('button', { name: 'Kuzey Işıkları' })).toBeNull();
});

it('shows the list on a compact viewport and lets a student join an available room', async () => {
  mockViewport(true);
  render(<EtutApp />);

  expect(screen.getByRole('button', { name: 'Liste' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: /AYT Fizik/ }));

  const join = await screen.findByRole('button', { name: /B5 sandalyesine otur/ });
  fireEvent.click(join);
  expect(screen.getByRole('heading', { level: 1, name: 'AYT Fizik' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  fireEvent.click(screen.getByRole('button', { name: /Sessiz Kütüphane/ }));
  const full = await screen.findByRole('button', { name: 'Oda dolu' });
  expect((full as HTMLButtonElement).disabled).toBe(true);
});

it('opens a locally created private room without listing it on the public plan', () => {
  render(<EtutApp />);
  fireEvent.click(screen.getByRole('button', { name: 'Oda kur' }));
  const form = within(screen.getByRole('dialog', { name: 'Oda oluştur' }));
  fireEvent.change(form.getByLabelText('Oda adı'), { target: { value: 'Akşam etüdü' } });
  fireEvent.change(form.getByLabelText('Ders veya konu'), { target: { value: 'Matematik' } });
  act(() => form.getByRole('radio', { name: 'Özel' }).click());
  fireEvent.click(form.getByRole('button', { name: 'Odayı oluştur' }));

  expect(screen.getByRole('heading', { level: 1, name: 'Akşam etüdü' })).toBeTruthy();
  expect(screen.getByText('Özel oda')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));

  const discovery = within(screen.getByRole('region', { name: 'Etüt odalarını bul' }));
  expect(discovery.queryByRole('button', { name: /^Akşam etüdü$/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Akşam etüdü' })).toBeTruthy();
});
