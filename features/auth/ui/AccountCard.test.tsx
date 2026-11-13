// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
const auth = vi.hoisted(() => ({
  googleAuthConfigured: true,
  restoreGoogle: vi.fn().mockResolvedValue(null),
  signInGoogle: vi.fn(),
  signOutGoogle: vi.fn().mockResolvedValue(undefined),
  watchGoogle: vi.fn(() => () => {}),
}));
vi.mock('../google-auth', () => auth);
vi.mock('./GoogleAccountProfile', () => ({ GoogleAccountProfile: () => <p>PROFILE</p> }));
import { AccountCard } from './AccountCard';
it('offers only Google, recovers from login errors and supports sign-out', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const click = async (selector: string) => {
    await act(async () => {
      await Promise.resolve();
      (host.querySelector(selector) as HTMLButtonElement).click();
    });
  };
  try {
    await act(async () => {
      await Promise.resolve();
      root.render(<AccountCard />);
    });
    await click('button[aria-label="ورود با گوگل"]');
    expect(host.querySelector('dialog')?.open).toBe(true);
    expect(host.querySelector('input[type="tel"]')).toBeNull();
    expect(host.textContent).not.toContain('کد یک‌بارمصرف');
    auth.signInGoogle.mockRejectedValueOnce(new Error('ورود لغو شد'));
    await click('.google-login-cta');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('ورود لغو شد');
    auth.signInGoogle.mockResolvedValueOnce({
      sub: '1',
      name: 'Test User',
      email: 'test@example.com',
    });
    await click('.google-login-cta');
    expect(host.textContent).toContain('PROFILE');
    expect(host.querySelector('.google-login-cta')).toBeNull();
    await click('.google-login-signout');
    expect(auth.signOutGoogle).toHaveBeenCalledOnce();
    expect(host.querySelector('.google-login-cta')).not.toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    host.remove();
    vi.unstubAllGlobals();
  }
});
