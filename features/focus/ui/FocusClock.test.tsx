// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { FocusClock } from './FocusClock';

vi.mock('../use-focus', async () => {
  const { emptyFocus } = await import('../focus-model');
  return {
    useFocus: () => ({
      data: emptyFocus(),
      ready: true,
      busy: false,
      error: '',
      now: Date.now(),
      dispatch: vi.fn().mockResolvedValue(true),
      unlockSound: vi.fn(),
    }),
  };
});
vi.mock('@/features/tasks/tasks-store', () => ({
  readTasks: () => Promise.resolve([]),
  TASKS_KEY: 'tasks',
}));
vi.mock('@/lib/browser/workspace-storage', () => ({
  watchWorkspaceValue: () => () => {},
}));
vi.mock('@/lib/browser/focus-alerts', () => ({
  focusExtensionAvailable: () => false,
  requestFocusNotifications: vi.fn().mockResolvedValue(false),
}));

it('shows focus controls only after opening clock settings and can start setup', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<FocusClock />);
      await Promise.resolve();
    });
    expect(host.querySelector('.workspace-clock')).not.toBeNull();
    expect(host.querySelector('.focus-footer')).toBeNull();
    const settings = host.querySelector<HTMLButtonElement>(
      'button[aria-label="تنظیمات ساعت و تمرکز"]',
    )!;
    await act(async () => {
      settings.click();
      await Promise.resolve();
    });
    expect(host.querySelector('.focus-footer')).not.toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="شروع تمرکز"]')!.click();
      await Promise.resolve();
    });
    expect(host.querySelector('.focus-setup')).not.toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    vi.unstubAllGlobals();
  }
});
