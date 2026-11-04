// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

async function render(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

it('offers a user-activated route without a key and updates reversed endpoints', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('WXT_GOOGLE_MAPS_EMBED_KEY', '');
  const { GoogleMap } = await import('./GoogleMap');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const endpoints = { origin: 'تهران خانه', destination: 'تهران دفتر' };
    await render(() => root.render(<GoogleMap active endpoints={endpoints} revision={0} />));
    expect(host.querySelector('iframe')).toBeNull();
    const link = host.querySelector('a')!;
    expect(new URL(link.href).searchParams.get('origin')).toBe(endpoints.origin);
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
    expect(host.textContent).toContain('مبدأ و مقصد به Google Maps ارسال');
    await render(() =>
      root.render(
        <GoogleMap
          active
          endpoints={{ origin: endpoints.destination, destination: endpoints.origin }}
          revision={0}
        />,
      ),
    );
    expect(new URL(host.querySelector('a')!.href).searchParams.get('origin')).toBe(
      endpoints.destination,
    );
    await render(() =>
      root.render(<GoogleMap active={false} endpoints={endpoints} revision={0} />),
    );
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('a')).toBeNull();
  } finally {
    await render(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
