// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LandingPage from './landing-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the seats for each sample table and resets the selection when changing subjects', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  render(<LandingPage entryPath="/salon" />);
  expect(screen.getByRole('link', { name: 'Salona gir' }).getAttribute('href')).toBe('/salon');
  expect(screen.queryByText('Kimya')).toBeNull();
  for (const [subject, capacity, taken, first, last, minutes] of [
    ['Matematik', 12, 8, 'A9', 'A12', 25],
    ['Fizik', 8, 4, 'B5', 'B8', 30],
    ['Türkçe', 10, 5, 'C6', 'C10', 25],
  ] as const) {
    const tab = screen.getByRole('button', { name: subject });
    fireEvent.click(tab);
    const seats = screen.getAllByRole('button', { name: /sandalyesi/ });
    expect(seats).toHaveLength(capacity);
    expect(seats.filter(seat => seat.hasAttribute('disabled'))).toHaveLength(taken);
    expect(screen.getByRole('status').textContent).toContain(first + ' sandalyesi');
    expect(screen.getByRole('status').textContent).toContain(minutes + ' dk odak, 5 dk mola');
    fireEvent.click(screen.getByRole('button', { name: last + ' sandalyesi' }));
    fireEvent.click(tab);
    expect(screen.getByRole('button', { name: /sandalyesi/, pressed: true }).ariaLabel).toBe(last + ' sandalyesi');
    expect(screen.getByRole('status').textContent).toContain(last + ' sandalyesi');
  }
});
