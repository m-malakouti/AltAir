// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { FeaturedMatch } from './score-client';
import type * as ScoreClient from './score-client';
vi.mock('wxt/browser', () => ({ browser: { runtime: {} } }));

vi.mock('./score-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ScoreClient>()),
  fetchFeaturedScores: vi.fn(),
  rankMatches: () => 0,
}));
import { fetchFeaturedScores } from './score-client';
import { LiveScores } from '@/components/LiveScores';

it('groups matches by league and keeps each score beside its team in RTL', async () => {
  const game: FeaturedMatch = {
    id: 'one',
    date: '2026-11-30T12:00:00Z',
    league: 'لیگ برتر انگلیس',
    state: 'in',
    status: 'STATUS_IN_PROGRESS',
    clock: '60′',
    home: { name: 'Arsenal', logo: null, score: '2' },
    away: { name: 'Liverpool', logo: null, score: '1' },
  };
  vi.mocked(fetchFeaturedScores).mockResolvedValue({
    matches: [
      game,
      { ...game, id: 'two', state: 'pre' },
      { ...game, id: 'three', league: 'لالیگا' },
    ],
    partial: false,
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<LiveScores />);
      await Promise.resolve();
    });
    expect(host.querySelectorAll('.scores-league')).toHaveLength(2);
    expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
    const first = host.querySelector('.scores-league')!;
    expect(first.querySelector('h3')?.textContent).toContain('لیگ برتر انگلیس');
    expect(first.querySelector('.scores-league-heading time')?.textContent).toMatch(/[۰-۹]/);
    const cells = first.querySelectorAll('tbody tr:first-child td');
    expect(cells[1]?.textContent).toContain('آرسنال');
    expect(cells[1]?.querySelector('[title="Arsenal"]')).not.toBeNull();
    expect(cells[2]?.getAttribute('dir')).toBe('rtl');
    expect([...cells[2]!.querySelectorAll('bdi')].map((item) => item.textContent)).toEqual([
      '۲',
      '۱',
    ]);
    expect(cells[3]?.textContent).toContain('لیورپول');
    expect(first.querySelector('tbody tr:nth-child(2) .scores-result')?.textContent).toBe('—');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
  }
});
