import { useEffect, useState } from 'react';
import { shiftDate, tehranDate, type Match, type Team } from '@/features/scores/score-model';
import { Icon } from './ui/Icon';
import './live-scores.css';
import { persianTeamName } from '@/features/scores/team-names';
import {
  fetchFeaturedScores,
  rankMatches,
  type FeaturedMatch,
} from '@/features/scores/score-client';

function persianDigits(value: string): string {
  return value.replace(/[0-9]/g, (digit) => String.fromCharCode(0x06f0 + Number(digit)));
}
function Badge({ team }: { team: Team }) {
  const [failed, setFailed] = useState(false);
  return team.logo && !failed ? (
    <img src={team.logo} alt="" loading="lazy" onError={() => setFailed(true)} />
  ) : (
    <span className="score-badge-fallback" aria-hidden="true">
      {persianTeamName(team.name).slice(0, 1)}
    </span>
  );
}
function matchStatus(match: Match) {
  if (match.status === 'STATUS_POSTPONED') return 'به تعویق افتاده';
  if (match.status === 'STATUS_CANCELED') return 'لغو شده';
  if (match.status === 'STATUS_HALFTIME') return 'بین دو نیمه';
  if (match.state === 'post') return 'پایان بازی';
  if (match.state === 'in') return persianDigits(match.clock) || 'در حال برگزاری';
  return new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(match.date));
}
export function LiveScores({ active = true }: { active?: boolean }) {
  const [day, setDay] = useState(tehranDate);
  const [liveOnly, setLiveOnly] = useState(false);
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    matches: FeaturedMatch[];
    at: number;
    partial: boolean;
  } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const key = day;
  const current = result?.key === key ? result : null;
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      if (!document.hidden && !error) setTick((value) => value + 1);
    };
    const reconnect = () => {
      if (!document.hidden) setTick((value) => value + 1);
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', reconnect);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', reconnect);
    };
  }, [active, error]);
  useEffect(() => {
    if (!active || document.hidden) return;
    const controller = new AbortController();
    async function load() {
      setLoading(true);

      try {
        const { matches, partial } = await fetchFeaturedScores(day, controller.signal);
        if (!controller.signal.aborted) {
          setError('');
          setResult({ key, matches, partial, at: Date.now() });
        }
      } catch {
        if (!controller.signal.aborted)
          setError('دریافت نتایج انجام نشد؛ برای تلاش دوباره ↻ را بزن.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [active, day, key, tick]);
  const matches = (current?.matches ?? [])
    .filter((match) => !liveOnly || match.state === 'in')
    .sort(rankMatches);
  const visibleMatches = expanded ? matches : matches.slice(0, 5);
  const groups = new Map<string, FeaturedMatch[]>();
  for (const match of visibleMatches) {
    const group = groups.get(match.league) ?? [];
    group.push(match);
    groups.set(match.league, group);
  }
  const persianDay = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00Z`));
  return (
    <div className="live-scores">
      <div className="scores-toolbar">
        <div className="scores-heading">
          <span className="scores-featured-heading">بازی‌های مهم اروپا</span>
          <span className="score-day">
            {new Intl.DateTimeFormat('fa-IR', {
              month: 'long',
              day: 'numeric',
              timeZone: 'UTC',
            }).format(new Date(`${day}T12:00:00Z`))}
          </span>
        </div>
        <div className="scores-actions" role="group" aria-label="کنترل نتایج">
          <button
            className="icon-button"
            title="به‌روزرسانی"
            aria-label="به‌روزرسانی نتایج"
            disabled={loading}
            onClick={() => setTick((value) => value + 1)}
          >
            <Icon name="refresh" />
          </button>

          <button
            className="icon-button"
            aria-label="روز قبل"
            onClick={() => {
              setDay(shiftDate(day, -1));
              setExpanded(false);
            }}
          >
            <Icon name="next" />
          </button>

          <button
            className="icon-button"
            aria-label="بازگشت به امروز"
            title="بازگشت به امروز"
            onClick={() => setDay(tehranDate())}
          >
            <Icon name="calendar" />
          </button>
          <button
            className="icon-button"
            aria-label="روز بعد"
            onClick={() => {
              setDay(shiftDate(day, 1));
              setExpanded(false);
            }}
          >
            <Icon name="previous" />
          </button>
          <button
            className="scores-live-filter"
            aria-label="فقط زنده"
            title="فقط زنده"
            aria-pressed={liveOnly}
            onClick={() => setLiveOnly(!liveOnly)}
          >
            <Icon name="live" />
          </button>
        </div>
      </div>
      {error && (
        <p className="scores-error" role="alert">
          {error}
        </p>
      )}
      {current?.partial && <p className="scores-error">نتایج بعضی لیگ‌ها موقتاً در دسترس نیست.</p>}
      {loading && !current && (
        <p className="scores-empty" role="status">
          دریافت مسابقات…
        </p>
      )}
      <div className="scores-leagues">
        {[...groups].map(([league, games]) => (
          <section className="scores-league" key={league} aria-label={league}>
            <header className="scores-league-heading">
              <h3>
                <span aria-hidden="true">⚽</span>
                {league}
              </h3>
              <time dateTime={day}>{persianDay}</time>
            </header>
            <table className="scores-table" aria-label={`مسابقات ${league}`}>
              <colgroup>
                <col className="scores-time-column" />
                <col />
                <col className="scores-result-column" />
                <col />
                <col className="scores-state-column" />
              </colgroup>
              <thead className="sr-only">
                <tr>
                  <th scope="col">ساعت</th>
                  <th scope="col">میزبان</th>
                  <th scope="col">نتیجه</th>
                  <th scope="col">میهمان</th>
                  <th scope="col">وضعیت</th>
                </tr>
              </thead>
              <tbody>
                {games
                  .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
                  .map((match) => (
                    <tr key={match.id} className={match.state === 'in' && !error ? 'is-live' : ''}>
                      <td className="scores-kickoff">
                        <time dateTime={match.date}>
                          {new Intl.DateTimeFormat('fa-IR', {
                            timeZone: 'Asia/Tehran',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          }).format(new Date(match.date))}
                        </time>
                      </td>
                      <td>
                        <div className="scores-table-team scores-table-home">
                          <span title={match.home.name}>{persianTeamName(match.home.name)}</span>
                          <Badge key={match.home.logo} team={match.home} />
                        </div>
                      </td>
                      <td
                        className="scores-result"
                        dir="rtl"
                        aria-label={`نتیجه ${persianTeamName(match.home.name)} ${match.home.score ?? '-'} به ${match.away.score ?? '-'} ${persianTeamName(match.away.name)}`}
                      >
                        {match.state === 'pre' ? (
                          '—'
                        ) : (
                          <>
                            <bdi dir="ltr">{persianDigits(match.home.score ?? '—')}</bdi>
                            <span aria-hidden="true"> : </span>
                            <bdi dir="ltr">{persianDigits(match.away.score ?? '—')}</bdi>
                          </>
                        )}
                      </td>
                      <td>
                        <div className="scores-table-team scores-table-away">
                          <Badge key={match.away.logo} team={match.away} />
                          <span title={match.away.name}>{persianTeamName(match.away.name)}</span>
                        </div>
                      </td>
                      <td className="scores-state" title={matchStatus(match)}>
                        <span className="sr-only">{matchStatus(match)}</span>
                        {match.state === 'in' && !error ? (
                          <span className="scores-live-clock" aria-hidden="true">
                            {persianDigits(match.clock) || 'زنده'}
                          </span>
                        ) : match.state === 'post' ? (
                          <span aria-hidden="true">✓</span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      {current && !loading && !matches.length && (
        <p className="scores-empty">
          {liveOnly
            ? 'بازی در حال برگزاری در لیگ‌های منتخب نیست.'
            : 'مسابقه‌ای برای این روز ثبت نشده است.'}
        </p>
      )}
      {matches.length > 5 && (
        <button
          className="icon-button"
          title={expanded ? 'نمایش کمتر' : 'نمایش همهٔ مسابقات'}
          aria-label={
            expanded ? 'نمایش کمتر' : `همه مسابقات (${matches.length.toLocaleString('fa-IR')})`
          }
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name={expanded ? 'collapse' : 'expand'} />
        </button>
      )}
      <footer className="scores-footer">
        <span>
          {current
            ? `آخرین دریافت ${new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(current.at)}`
            : 'به‌روزرسانی هر ۳۰ ثانیه'}
        </span>
      </footer>
    </div>
  );
}
