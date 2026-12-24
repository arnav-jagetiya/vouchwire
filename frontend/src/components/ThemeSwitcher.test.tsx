import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ThemeSwitcher } from './ThemeSwitcher';
import { renderWithTheme } from '../test/render';

describe('ThemeSwitcher', () => {
  it('exposes all three preferences through a labelled native control', async () => {
    const user = userEvent.setup();
    renderWithTheme(<ThemeSwitcher />);
    const select = screen.getByRole('combobox', { name: 'Color theme' });
    expect(select).toHaveValue('system');
    await user.selectOptions(select, 'dark');
    expect(select).toHaveValue('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    await user.selectOptions(select, 'light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.queryByRole('combobox', { name: 'Color palette' })).not.toBeInTheDocument();
  });
});
