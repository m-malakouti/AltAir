// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyLibrary } from './castbox-model';

const state: {
  saved: unknown;
  listeners: Set<() => void>;
  pendingRead: Promise<unknown> | null;
} = vi.hoisted(() => ({
  saved: undefined,
  listeners: new Set<() => void>(),
  pendingRead: null,
}));
vi.mock('@/lib/browser/workspace-storage', () => ({
  readWorkspaceValue: () => state.pendingRead ?? Promise.resolve(structuredClone(state.saved)),
  watchWorkspaceValue: (_key: string, callback: () => void) => {
    state.listeners.add(callback);
    return () => state.listeners.delete(callback);
  },
}));
import { CastboxCard } from '@/components/CastboxCard';

const item = { id: '1768345:channel', channel: '1768345', episode: null, title: 'پادکست اول' };
let host: HTMLDivElement;
let root: Root;
async function run(action: () => void) {
  await act(async () => {
    action();
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}
async function mount() {
  await run(() => root.render(<CastboxCard />));
}
async function change(saved: unknown) {
  state.saved = saved;
  await run(() => state.listeners.forEach((callback) => callback()));
}
async function click(name: string) {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  expect(button).not.toBeNull();
  await run(() => button.click());
}
beforeEach(() => {
  state.saved = { ...emptyLibrary(), items: [item], selected: item.id };
  state.pendingRead = null;
  state.listeners.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await run(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('syncs library changes without starting playback', async () => {
  await mount();
  await change({ ...emptyLibrary(), items: [{ ...item, title: 'نام تازه' }], selected: item.id });
  expect(host.querySelector('option[value="1768345:channel"]')?.textContent).toBe('نام تازه');
  expect(host.querySelector('iframe')).toBeNull();
});

it('preserves the mounted player and unsaved form while syncing another view', async () => {
  await mount();
  await click('باز کردن آخرین پادکست');
  const player = host.querySelector('iframe');
  await click('افزودن پادکست');
  const input = host.querySelector('input')!;
  await run(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'پیش‌نویس',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await change({ ...emptyLibrary(), items: [{ ...item, title: 'نام تازه' }], selected: item.id });
  expect(host.querySelector('iframe')).toBe(player);
  expect(player?.title).toBe('پخش نام تازه');
  expect(host.querySelector('input')?.value).toBe('پیش‌نویس');
});

it('closes a player removed from the shared library', async () => {
  await mount();
  await click('باز کردن آخرین پادکست');
  expect(host.querySelector('iframe')).not.toBeNull();
  await change(emptyLibrary());
  expect(host.querySelector('iframe')).toBeNull();
  expect(host.querySelector('select')).toBeNull();
});

it('keeps the last valid library on corrupt data and recovers on the next valid update', async () => {
  await mount();
  await change({ version: 99 });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('خواندن کتابخانه');
  expect(host.textContent).toContain('پادکست اول');
  await change({ ...emptyLibrary(), items: [item], selected: item.id });
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('ignores a stale read and removes its subscription on unmount', async () => {
  let resolveOld!: (value: unknown) => void;
  state.pendingRead = new Promise((resolve) => {
    resolveOld = resolve;
  });
  await mount();
  state.pendingRead = null;
  await change({ ...emptyLibrary(), items: [{ ...item, title: 'نام تازه' }], selected: item.id });
  await run(() => resolveOld({ ...emptyLibrary(), items: [item], selected: item.id }));
  expect(host.textContent).toContain('نام تازه');
  expect(host.textContent).not.toContain('پادکست اول');
  await run(() => root.unmount());
  expect(state.listeners.size).toBe(0);
  root = createRoot(host);
});
