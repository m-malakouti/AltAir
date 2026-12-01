import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  token: vi.fn(),
  profile: vi.fn(),
  restore: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    identity: { getAuthToken: mocks.token, removeCachedAuthToken: mocks.remove },
    storage: { local: { get: mocks.get, set: mocks.set, remove: mocks.remove } },
  },
}));
vi.mock('./google-auth', () => ({ googleProfile: mocks.profile, restoreGoogle: mocks.restore }));
import { loadGoogleService, parseGoogleItems, serviceScopes } from './google-services';
beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  mocks.restore.mockResolvedValue({ sub: 'one' });
  mocks.profile.mockResolvedValue({ sub: 'one' });
  mocks.get.mockResolvedValue({});
});
it('does not request access to a service that was not enabled', async () => {
  expect(await loadGoogleService('one', 'calendar')).toBeNull();
  expect(mocks.token).not.toHaveBeenCalled();
});
it('requests only the selected read scope and saves no token or event data', async () => {
  mocks.token.mockResolvedValue({ token: 'secret', grantedScopes: [serviceScopes.calendar] });
  const fetcher = vi.fn().mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({
        items: [{ id: 'a', summary: 'Meeting', start: { date: '2026-12-02' } }],
      }),
  });
  vi.stubGlobal('fetch', fetcher);
  expect(await loadGoogleService('one', 'calendar', true)).toEqual([
    { id: 'a', title: 'Meeting', date: '2026-12-02' },
  ]);
  expect(mocks.token).toHaveBeenCalledWith(
    expect.objectContaining({
      interactive: true,
      scopes: ['openid', 'email', 'profile', serviceScopes.calendar],
    }),
  );
  expect(mocks.set).toHaveBeenCalledWith({ 'altAir.google.one.calendar': true });
  expect(fetcher.mock.calls[0]?.[0]).toContain('/calendars/primary/events?');
});
it('rejects a denied granular permission before fetching data', async () => {
  mocks.token.mockResolvedValue({ token: 'secret', grantedScopes: ['openid'] });
  await expect(loadGoogleService('one', 'tasks', true)).rejects.toThrow('مجوز');
  expect(mocks.profile).not.toHaveBeenCalled();
  expect(mocks.set).not.toHaveBeenCalled();
});
it('rejects a different account', async () => {
  mocks.token.mockResolvedValue({ token: 'secret' });
  mocks.profile.mockResolvedValue({ sub: 'two' });
  await expect(loadGoogleService('one', 'tasks', true)).rejects.toThrow('متفاوت');
  expect(mocks.set).not.toHaveBeenCalled();
});
it('does not persist a pending connection after sign-out', async () => {
  mocks.token.mockResolvedValue({ token: 'secret' });
  mocks.restore.mockResolvedValueOnce({ sub: 'one' }).mockResolvedValueOnce(null);
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ items: [] }) }),
  );
  await expect(loadGoogleService('one', 'tasks', true)).rejects.toThrow('حساب تغییر');
  expect(mocks.set).not.toHaveBeenCalled();
});
it('evicts rejected tokens and never records failed connections', async () => {
  mocks.token.mockResolvedValue({ token: 'secret' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
  await expect(loadGoogleService('one', 'tasks', true)).rejects.toThrow('منقضی');
  expect(mocks.remove).toHaveBeenCalledWith({ token: 'secret' });
  expect(mocks.set).not.toHaveBeenCalled();
});
it('omits completed tasks and handles missing titles and invalid dates', () => {
  expect(
    parseGoogleItems(
      { items: [null, { id: 'a', status: 'completed' }, { id: 'b', due: 'invalid' }] },
      'tasks',
    ),
  ).toEqual([{ id: 'b', title: 'بدون عنوان' }]);
});
