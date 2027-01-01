import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_META_ID, db, getDevice, listCashiers } from '@/lib/db';
import { freshDatabase } from '@/lib/db/test-helpers';
import { I18nProvider } from '@/lib/i18n';
import { en } from '@/lib/i18n/en';
import SettingsPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/settings',
}));

beforeEach(async () => {
  await freshDatabase();
});

async function openSettings() {
  const { container } = render(
    <I18nProvider initialLang="en">
      <SettingsPage />
    </I18nProvider>,
  );
  const stored = (await getDevice()).device_prefix;
  await waitFor(() => expect(container.querySelector<HTMLInputElement>('#prefix')?.value).toBe(stored));
  return {
    stored,
    field: (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!,
  };
}

/** What every finished sync does to the till's own row. */
async function finishASync(at: string) {
  await act(async () => {
    await db.device_meta.update(DEVICE_META_ID, { last_pull_at: at });
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe('Settings', () => {
  it('keeps a till code being typed when a sync finishes', async () => {
    const { field } = await openSettings();

    fireEvent.change(field('prefix'), { target: { value: 'K7' } });
    await finishASync('2027-01-01T10:00:00.000Z');
    expect(field('prefix').value).toBe('K7');

    fireEvent.click(screen.getByRole('button', { name: en.common.save }));
    await waitFor(async () => expect((await getDevice()).device_prefix).toBe('K7'));
  });

  it('shows the code the till still has when the field was left empty', async () => {
    const { field, stored } = await openSettings();

    fireEvent.change(field('prefix'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: en.common.save }));

    await screen.findByText(en.settings.saved);
    expect((await getDevice()).device_prefix).toBe(stored);
    expect(field('prefix').value).toBe(stored);
  });

  it('adds a cashier once on a double tap, and calls nobody a duplicate', async () => {
    const { field } = await openSettings();

    fireEvent.change(field('cashier-name'), { target: { value: 'Almaz' } });
    fireEvent.change(field('cashier-pin'), { target: { value: '1234' } });
    const add = screen.getByRole('button', { name: en.settings.addCashier });
    fireEvent.click(add);
    fireEvent.click(add);

    await waitFor(() => expect(field('cashier-name').value).toBe(''));
    expect((await listCashiers()).map((cashier) => cashier.name)).toEqual(['Almaz']);
    expect(screen.queryByText(en.settings.duplicateCashier)).toBeNull();
  });
});
