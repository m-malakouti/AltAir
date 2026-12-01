import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  token: vi.fn(),
  remove: vi.fn(),
  clear: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
}));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { id: 'test-extension' },
    identity: {
      getAuthToken: mocks.token,
      removeCachedAuthToken: mocks.remove,
      clearAllCachedAuthTokens: mocks.clear,
    },
    storage: { session: { get: mocks.get, set: mocks.set, remove: mocks.remove } },
  },
}));
import { parseGoogleProfile } from './google-auth';
afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.stubEnv('WXT_GOOGLE_OAUTH_CLIENT_ID', 'example.apps.googleusercontent.com');
  vi.resetModules();
});
describe('Google sign in', () => {
  it('times out a stalled browser prompt and ignores a late token', async () => {
    vi.useFakeTimers();
    let finish!: (value: { token: string }) => void;
    mocks.token.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const { signInGoogle, GOOGLE_AUTH_TIMEOUT_MS } = await import('./google-auth');
    const result = expect(signInGoogle()).rejects.toThrow('GOOGLE_AUTH_TIMEOUT');
    await vi.advanceTimersByTimeAsync(GOOGLE_AUTH_TIMEOUT_MS);
    await result;
    finish({ token: 'late-token' });
    await Promise.resolve();
    expect(fetcher).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('bounds silent session restoration', async () => {
    vi.useFakeTimers();
    mocks.get.mockResolvedValue({ 'altAir.auth.google': true });
    mocks.token.mockImplementationOnce(() => new Promise(() => {}));
    const { restoreGoogle } = await import('./google-auth');
    const restored = restoreGoogle();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await restored).toBeNull();
  });
  it('rejects missing identity and unverified emails', () => {
    expect(() => parseGoogleProfile({ email: 'a@example.com', email_verified: true })).toThrow();
    expect(() =>
      parseGoogleProfile({ sub: '123', email: 'a@example.com', email_verified: false }),
    ).toThrow();
  });
  it('uses the stable Google subject and supports accounts without a name', () => {
    expect(
      parseGoogleProfile({ sub: '123', email: 'a@example.com', email_verified: true }),
    ).toEqual({ sub: '123', email: 'a@example.com', name: 'a@example.com' });
  });
  it('does not save a session when the user cancels', async () => {
    mocks.token.mockRejectedValue(new Error('cancelled'));
    const { signInGoogle } = await import('./google-auth');
    await expect(signInGoogle()).rejects.toThrow('ورود گوگل کامل نشد');
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it('validates the profile with Google before saving only a connection flag', async () => {
    mocks.token.mockResolvedValue({ token: 'private-token' });
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          sub: '123',
          email: 'a@example.com',
          email_verified: true,
          name: 'Name',
        }),
    });
    vi.stubGlobal('fetch', fetcher);
    const { signInGoogle } = await import('./google-auth');
    expect((await signInGoogle()).sub).toBe('123');
    expect(fetcher).toHaveBeenCalledWith(
      'https://openidconnect.googleapis.com/v1/userinfo',
      expect.objectContaining({
        headers: { Authorization: 'Bearer private-token' },
        redirect: 'error',
      }),
    );
    expect(mocks.set).toHaveBeenCalledWith({ 'altAir.auth.google': true });
  });
  it('does not restore a session after logout', async () => {
    mocks.get.mockResolvedValue({});
    const { restoreGoogle, signOutGoogle } = await import('./google-auth');
    await signOutGoogle();
    expect(await restoreGoogle()).toBeNull();
    expect(mocks.clear).toHaveBeenCalled();
    expect(mocks.token).not.toHaveBeenCalled();
  });
});
