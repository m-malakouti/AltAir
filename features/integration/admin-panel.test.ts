import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const source = (name: string) =>
  readFileSync(new URL(`../../server/AltAir.MarketApi/Admin/${name}`, import.meta.url), 'utf8');
const windows: JSDOM[] = [];
async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
afterEach(() => {
  windows.splice(0).forEach((dom) => dom.window.close());
});

describe('admin role interface', () => {
  it.each([
    ['owner', true, true, true],
    ['ads', true, false, false],
    ['support', false, true, false],
  ] as const)('shows only the intended tools for %s', async (role, ads, users, settings) => {
    const dom = new JSDOM(source('index.html'), {
      url: 'http://localhost/admin',
      runScripts: 'outside-only',
    });
    windows.push(dom);
    dom.window.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ configured: true, user: { username: 'test-admin', role } }),
    });
    dom.window.eval(source('session.js'));
    await flush();
    const document = dom.window.document;
    expect(document.getElementById('admin-workspace')?.hidden).toBe(false);
    expect(document.getElementById('advertising')?.hidden).toBe(!ads);
    expect(document.getElementById('users')?.hidden).toBe(!users);
    expect(document.getElementById('settings')?.hidden).toBe(!settings);
    expect(document.getElementById('maintenance')?.hidden).toBe(role !== 'owner');
    expect(document.getElementById('market-probe')?.hidden).toBe(role !== 'owner');
    expect(document.querySelector('a[href="#settings"]')?.hasAttribute('hidden')).toBe(!settings);
    const scripts = [...document.querySelectorAll('script[src]')].map((script) =>
      script.getAttribute('src'),
    );
    expect(scripts.includes('/admin/ads.js')).toBe(ads);
    expect(scripts.includes('/admin/admin.js')).toBe(users);
    expect(scripts.includes('/admin/maintenance.js')).toBe(role === 'owner');
    expect(document.getElementById('admin-identity')?.textContent).toContain('test-admin');
  });
});

describe('admin login interface', () => {
  it('keeps login disabled until an owner is provisioned and explains local setup', async () => {
    const dom = new JSDOM(source('login.html'), {
      url: 'http://localhost/admin/login',
      runScripts: 'outside-only',
    });
    windows.push(dom);
    dom.window.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ configured: false, user: null }),
    });
    dom.window.eval(source('login.js'));
    await flush();
    expect(dom.window.document.getElementById('admin-setup')?.hidden).toBe(false);
    expect(dom.window.document.querySelector<HTMLButtonElement>('#login-submit')?.disabled).toBe(
      true,
    );
  });

  it('clears the password after a failed login and reports throttling', async () => {
    const dom = new JSDOM(source('login.html'), {
      url: 'http://localhost/admin/login',
      runScripts: 'outside-only',
    });
    windows.push(dom);
    dom.window.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ configured: true, user: null }),
      })
      .mockResolvedValueOnce({ ok: false, status: 429 });
    dom.window.eval(source('login.js'));
    await flush();
    const document = dom.window.document;
    document.querySelector<HTMLInputElement>('#username')!.value = 'test-admin';
    document.querySelector<HTMLInputElement>('#password')!.value = 'test-passphrase';
    document
      .getElementById('login-form')!
      .dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
    await flush();
    expect(document.querySelector<HTMLInputElement>('#password')?.value).toBe('');
    expect(document.getElementById('login-status')?.textContent).toContain('یک دقیقه');
    expect(document.querySelector<HTMLButtonElement>('#login-submit')?.disabled).toBe(false);
  });
});

describe('admin recovery interface', () => {
  it('renders audit data as text and shows backup metadata without exposing contents', async () => {
    const dom = new JSDOM(source('index.html'), {
      url: 'http://localhost/admin',
      runScripts: 'outside-only',
    });
    windows.push(dom);
    dom.window.fetch = vi.fn<typeof fetch>((url) =>
      Promise.resolve(
        Response.json(
          (typeof url === 'string' ? url : url instanceof URL ? url.href : url.url).endsWith(
            '/history',
          )
            ? {
                events: [
                  {
                    at: '2026-11-04T08:00:00Z',
                    actor: '<script>unsafe</script>',
                    action: 'settings.update',
                    outcome: 'started',
                    backupId: null,
                  },
                ],
              }
            : {
                backups: [
                  {
                    id: 'test-backup',
                    createdAt: '2026-11-04T08:00:00Z',
                    reason: 'manual',
                    fileCount: 3,
                    bytes: 2048,
                  },
                ],
              },
        ),
      ),
    );
    dom.window.eval(source('maintenance.js'));
    await flush();
    const document = dom.window.document;
    expect(document.querySelector('#history-body script')).toBeNull();
    expect(document.getElementById('history-body')?.textContent).toContain(
      '<script>unsafe</script>',
    );
    expect(document.getElementById('history-body')?.textContent).toContain('نتیجه ثبت نشده');
    expect(document.getElementById('backup-body')?.textContent).toContain('test-backup');
    expect(document.getElementById('maintenance-status')?.textContent).toContain('دریافت شد');
  });

  it('reports an unconfirmed backup result and permits refreshing before a retry', async () => {
    const dom = new JSDOM(source('index.html'), {
      url: 'http://localhost/admin',
      runScripts: 'outside-only',
    });
    windows.push(dom);
    dom.window.fetch = vi.fn<typeof fetch>((_url, options) =>
      Promise.resolve(
        Response.json(
          { events: [], backups: [] },
          { status: options?.method === 'POST' ? 503 : 200 },
        ),
      ),
    );
    dom.window.eval(source('maintenance.js'));
    await flush();
    dom.window.document.getElementById('backup-create')!.click();
    await flush();
    expect(dom.window.document.getElementById('maintenance-status')?.textContent).toContain(
      'نتیجه تأیید نشد',
    );
    expect(
      dom.window.document.querySelector<HTMLButtonElement>('#maintenance-refresh')?.disabled,
    ).toBe(false);
  });
});
