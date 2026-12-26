import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ThemeSwitcher } from './ThemeSwitcher';
import { renderWithTheme } from '../test/render';

describe('ThemeSwitcher', () => {
  it('exposes Solar Ember (default), Abyssal Aurora, Glacier, and System through a labelled native control', async () => {
    const user = userEvent.setup();
    renderWithTheme(<ThemeSwitcher />);
    const select = screen.getByRole('combobox', { name: 'Color theme' });
    expect(select).toHaveValue('solar-ember');
    await user.selectOptions(select, 'abyssal-aurora');
    expect(select).toHaveValue('abyssal-aurora');
    expect(document.documentElement.dataset.theme).toBe('abyssal-aurora');
    await user.selectOptions(select, 'glacier');
    expect(document.documentElement.dataset.theme).toBe('glacier');
    await user.selectOptions(select, 'solar-ember');
    expect(document.documentElement.dataset.theme).toBe('solar-ember');
    expect(screen.queryByRole('combobox', { name: 'Color palette' })).not.toBeInTheDocument();
  });
});
