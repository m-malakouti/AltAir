import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { getMarketSnapshot, subscribeMarket } from '@/features/market/market-store';
import { assetsFromQuote } from '@/features/market/exchange/exchange-assets';
import { readExtraRates } from '@/features/workspace/widget-preferences';
import { PersianDatePicker } from '@/components/ui/PersianDatePicker';
import { parseGoogleDetails, GENDERS } from '../google-details';
import type { ProfileInput } from '../auth-model';
import {
  cardCatalog,
  interestCatalog,
  defaultCardChoices,
  suggestedCards,
  type CardChoices,
  type InterestId,
} from '@/features/workspace/card-catalog';
import { readPersonalization } from '@/features/workspace/personalization-store';
import { currencies, currencyGroup, type CurrencyCode } from '@/features/market/currencies';
import { readFavorites } from '@/lib/browser/currency-favorites';
import { favoriteTeamCatalog } from '@/features/scores/team-names';
import { readFavoriteTeams } from '@/features/workspace/widget-preferences';
import './registration-wizard.css';

const steps = ['ورود', 'مشخصات', 'تولد', 'علایق', 'کارت‌ها', 'نرخ‌ها', 'تیم‌ها', 'مرور نهایی'];
export function RegistrationProgress({ current, start = 0 }: { current: number; start?: number }) {
  const visibleSteps = steps.slice(start);
  return (
    <nav className="registration-progress" aria-label="مراحل ثبت‌نام">
      <p aria-live="polite">
        مرحلهٔ {(current - start + 1).toLocaleString('fa-IR')} از{' '}
        {visibleSteps.length.toLocaleString('fa-IR')} · {steps[current]}
      </p>
      <progress value={current - start + 1} max={visibleSteps.length} aria-label="پیشرفت ثبت‌نام" />
      <ol>
        {visibleSteps.map((label, stepIndex) => {
          const index = stepIndex + start;
          return (
            <li
              key={label}
              aria-current={index === current ? 'step' : undefined}
              className={index < current ? 'is-complete' : ''}
            >
              <span aria-hidden="true">
                {index < current ? '✓' : (stepIndex + 1).toLocaleString('fa-IR')}
              </span>
              {label}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
export interface WizardSelection {
  profile: ProfileInput;
  interests: InterestId[];
  cards: CardChoices;
  rates: CurrencyCode[];
  teams: string[];
  extraRates: string[];
}
export function RegistrationWizard({
  accountKey,
  initialProfile,
  personalizationOnly = false,
  verifiedName,
  onComplete,
}: {
  accountKey: string;
  initialProfile?: ProfileInput;
  personalizationOnly?: boolean;
  verifiedName?: string;
  onComplete: (selection: WizardSelection) => Promise<void>;
}) {
  const id = useId();
  const [current, setCurrent] = useState(personalizationOnly ? 3 : 1);
  const [profile, setProfile] = useState<ProfileInput>(
    initialProfile ?? { firstName: '', lastName: '', birthDate: '', gender: 'undisclosed' },
  );
  const [interests, setInterests] = useState<InterestId[]>([]);
  const [cards, setCards] = useState(defaultCardChoices);
  const [rates, setRates] = useState<CurrencyCode[]>(['USD']);
  const [teams, setTeams] = useState<string[]>([]);
  const [extraRates, setExtraRates] = useState<string[]>([]);
  const market = useSyncExternalStore(subscribeMarket, getMarketSnapshot);
  const allAssets = assetsFromQuote(market.quote);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      readPersonalization(),
      readFavorites(),
      readFavoriteTeams(),
      readExtraRates(),
    ])
      .then(([saved, savedRates, savedTeams, savedExtra]) => {
        if (!alive) return;
        setCards(saved.cards);
        setRates(savedRates);
        setTeams(savedTeams);
        setExtraRates(savedExtra);
        setInterests(saved.accounts[accountKey]?.interests ?? []);
        setLoadError(false);
        setError('');
      })
      .catch(() => {
        if (alive) {
          setLoadError(true);
          setError('خواندن تنظیمات انجام نشد؛ دوباره تلاش کن.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [accountKey, retry]);
  useEffect(() => {
    title.current?.focus();
  }, [current, loading]);
  function next() {
    setError('');
    if (
      current === 1 &&
      !verifiedName &&
      [profile.firstName, profile.lastName].some(
        (name) => !/^[\p{L}\p{M}\u200c '-]{1,60}$/u.test(name.trim()),
      )
    ) {
      setError('نام و نام خانوادگی معتبر وارد کن؛ هرکدام بین ۱ تا ۶۰ حرف.');
      return;
    }
    if (current === 2) {
      try {
        parseGoogleDetails(profile);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'تاریخ تولد معتبر وارد کن.');
        return;
      }
    }
    setCurrent((value) => Math.min(7, value + 1));
  }
  async function finish() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onComplete({
        profile: {
          ...profile,
          firstName: profile.firstName.trim(),
          lastName: profile.lastName.trim(),
        },
        interests,
        cards,
        rates,
        teams,
        extraRates,
      });
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'ذخیره انجام نشد؛ انتخاب‌هایت حفظ شده‌اند، دوباره تلاش کن.',
      );
    } finally {
      setBusy(false);
    }
  }
  const enabled = cardCatalog.filter((card) => cards[card.id]);
  return (
    <div className="registration-wizard" aria-busy={busy || loading}>
      <RegistrationProgress current={current} start={personalizationOnly ? 3 : 0} />
      {loading ? (
        <p role="status">در حال آماده‌سازی…</p>
      ) : loadError ? (
        <>
          <p role="alert">{error}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRetry((value) => value + 1);
            }}
          >
            تلاش دوباره
          </button>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (current === 7) void finish();
            else next();
          }}
        >
          <div className="wizard-heading">
            <h3 ref={title} tabIndex={-1}>
              {
                [
                  '',
                  'با هم آشنا بشیم',
                  'چه روزی به دنیا اومدی؟',
                  'چه چیزهایی دوست داری؟',
                  'میزکارت را بچین',
                  'کدام نرخ‌ها را دنبال می‌کنی؟',
                  'طرفدار کدام تیم‌ها هستی؟',
                  'همه‌چیز به سلیقهٔ تو',
                ][current]
              }
            </h3>
            <p>
              {
                [
                  '',
                  'نامی که با آن صدایت کنیم.',
                  'روز، ماه و سال تولدت را در تقویم شمسی انتخاب کن.',
                  'اختیاریه؛ هر تعداد که دوست داری انتخاب کن.',
                  'این‌ها نمونهٔ کارت‌ها هستند؛ با کلید هر کارت، نمایش آن را انتخاب کن.',
                  'نرخ‌های پشتیبانی‌شده در AltAir؛ دلار به‌صورت پیش‌فرض انتخاب شده است.',
                  'بازی تیم‌های منتخب در لیگ‌های تحت پوشش، کنار بازی‌های مهم نمایش داده می‌شود.',
                  'انتخاب‌هایت را مرور کن؛ بعداً هم می‌توانی کارت‌ها را تغییر بدهی.',
                ][current]
              }
            </p>
          </div>
          <fieldset disabled={busy} className="wizard-fields">
            {current === 1 && (
              <>
                {verifiedName ? (
                  <p>
                    نام حساب گوگل: <strong>{verifiedName}</strong>
                  </p>
                ) : (
                  <>
                    <label htmlFor={id + '-first'}>نام</label>
                    <input
                      id={id + '-first'}
                      autoComplete="given-name"
                      maxLength={60}
                      required
                      value={profile.firstName}
                      onChange={(event) =>
                        setProfile({ ...profile, firstName: event.target.value })
                      }
                    />
                    <label htmlFor={id + '-last'}>نام خانوادگی</label>
                    <input
                      id={id + '-last'}
                      autoComplete="family-name"
                      maxLength={60}
                      required
                      value={profile.lastName}
                      onChange={(event) => setProfile({ ...profile, lastName: event.target.value })}
                    />
                  </>
                )}
                <label htmlFor={id + '-gender'}>جنسیت (اختیاری)</label>
                <select
                  id={id + '-gender'}
                  value={profile.gender}
                  onChange={(event) =>
                    setProfile({ ...profile, gender: event.target.value as ProfileInput['gender'] })
                  }
                >
                  {Object.entries(GENDERS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </>
            )}
            {current === 2 && (
              <>
                <label htmlFor={id + '-birth'}>تاریخ تولد (شمسی)</label>
                <PersianDatePicker
                  id={id + '-birth'}
                  value={profile.birthDate}
                  disabled={busy}
                  onChange={(birthDate) => setProfile({ ...profile, birthDate })}
                />
                <p className="helper-text">تاریخ تولدت در کارت‌های عمومی نمایش داده نمی‌شود.</p>
              </>
            )}
            {current === 3 && (
              <div className="wizard-interests">
                {interestCatalog.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={interests.includes(item.id)}
                    onClick={() =>
                      setInterests((previous) =>
                        previous.includes(item.id)
                          ? previous.filter((value) => value !== item.id)
                          : [...previous, item.id],
                      )
                    }
                  >
                    {interests.includes(item.id) && <span aria-hidden="true">✓ </span>}
                    {item.title}
                  </button>
                ))}
              </div>
            )}
            {current === 4 && (
              <>
                <div className="wizard-card-tools">
                  <span role="status">{enabled.length.toLocaleString('fa-IR')} کارت روشن</span>
                  <button type="button" onClick={() => setCards(suggestedCards(interests))}>
                    پیشنهاد بر اساس علایق
                  </button>
                  <button type="button" onClick={() => setCards(defaultCardChoices())}>
                    همه روشن
                  </button>
                </div>
                <div className="wizard-card-grid">
                  {cardCatalog.map((card) => (
                    <article
                      key={card.id}
                      className={`wizard-card ${cards[card.id] ? 'is-enabled' : ''}`}
                    >
                      <div
                        className={`wizard-preview wizard-preview--${card.id}`}
                        aria-hidden="true"
                      >
                        <small>پیش‌نمایش</small>
                        <strong>{card.sample}</strong>
                        <span>{card.caption}</span>
                      </div>
                      <div className="wizard-card-title">
                        <h4>{card.title}</h4>
                        <button
                          type="button"
                          role="switch"
                          className="wizard-switch"
                          aria-checked={cards[card.id]}
                          aria-label={`نمایش ${card.title}`}
                          onClick={() =>
                            setCards((previous) => ({ ...previous, [card.id]: !previous[card.id] }))
                          }
                        >
                          <span />
                        </button>
                      </div>
                      <p>{card.detail}</p>
                      <span className="wizard-card-state">{cards[card.id] ? 'روشن' : 'خاموش'}</span>
                    </article>
                  ))}
                </div>
                {enabled.length === 0 && (
                  <p role="status">
                    میزکارت خلوت می‌مونه؛ حساب کاربری و جست‌وجو همیشه در دسترس‌اند.
                  </p>
                )}
              </>
            )}
            {current === 5 && (
              <>
                <h4>همهٔ نرخ‌های دریافتی از نوسان</h4>
                <p className="helper-text">
                  اقلام این بخش از پاسخ واقعی سرویس گرفته می‌شوند؛ شامل حواله، حباب، رمزارز و سایر
                  نرخ‌های موجود در اشتراک.
                </p>
                <div className="wizard-preference-options wizard-team-options">
                  {allAssets.map((asset) => (
                    <label key={asset.id}>
                      <input
                        type="checkbox"
                        checked={extraRates.includes(asset.id)}
                        onChange={(event) =>
                          setExtraRates((previous) =>
                            event.target.checked
                              ? [...previous, asset.id]
                              : previous.filter((id) => id !== asset.id),
                          )
                        }
                      />
                      {asset.name}
                    </label>
                  ))}
                </div>
                {!allAssets.length && (
                  <p role="status">
                    فهرست کامل فعلاً دریافت نشده است؛ نرخ‌های پایه را انتخاب کن و بعداً از ویرایش
                    میزکار موارد بیشتری اضافه کن.
                  </p>
                )}
                {(['fiat', 'metals'] as const).map((group) => (
                  <section key={group}>
                    <h4>{group === 'fiat' ? 'ارزها' : 'طلا و سکه'}</h4>
                    <div className="wizard-preference-options">
                      {currencies
                        .filter((item) => currencyGroup(item.code) === group)
                        .map((item) => (
                          <label key={item.code}>
                            <input
                              type="checkbox"
                              checked={rates.includes(item.code)}
                              onChange={(event) =>
                                setRates((previous) =>
                                  event.target.checked
                                    ? [...previous, item.code]
                                    : previous.filter((code) => code !== item.code),
                                )
                              }
                            />
                            {item.name}
                          </label>
                        ))}
                    </div>
                  </section>
                ))}
                <p className="helper-text">
                  تتر همراه دلار نمایش داده می‌شود. موارد فاقد نرخ معتبر به‌عنوان ناموجود نمایش داده
                  می‌شوند.
                </p>
              </>
            )}
            {current === 6 && (
              <>
                <label htmlFor={id + '-team-search'}>جست‌وجوی تیم</label>
                <input
                  id={id + '-team-search'}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="مثلاً بارسلونا یا Arsenal"
                />
                <div className="wizard-preference-options wizard-team-options">
                  {favoriteTeamCatalog
                    .filter((team) =>
                      `${team.name} ${team.id}`.toLowerCase().includes(query.trim().toLowerCase()),
                    )
                    .map((team) => (
                      <label key={team.id}>
                        <input
                          type="checkbox"
                          checked={teams.includes(team.id)}
                          onChange={(event) =>
                            setTeams((previous) =>
                              event.target.checked
                                ? [...previous, team.id]
                                : previous.filter((id) => id !== team.id),
                            )
                          }
                        />
                        {team.name}
                      </label>
                    ))}
                </div>
                <p>
                  {teams.length.toLocaleString('fa-IR')} تیم انتخاب شده · انتخاب تیم اختیاری است.
                </p>
              </>
            )}
            {current === 7 && (
              <div className="wizard-review">
                <div className="wizard-review-avatar" aria-hidden="true">
                  {profile.firstName.slice(0, 1) || '✓'}
                </div>
                <h4>{profile.firstName}، میزکارت آماده‌ست</h4>
                {!personalizationOnly && (
                  <p>
                    تولد:{' '}
                    {new Date(profile.birthDate + 'T12:00:00Z').toLocaleDateString('fa-IR', {
                      timeZone: 'UTC',
                    })}
                  </p>
                )}
                <p>
                  علایق:{' '}
                  {interests.length
                    ? interestCatalog
                        .filter((item) => interests.includes(item.id))
                        .map((item) => item.title)
                        .join('، ')
                    : 'فعلاً انتخاب نشده'}
                </p>
                <p>
                  نرخ‌ها:{' '}
                  {currencies
                    .filter((item) => rates.includes(item.code))
                    .map((item) => item.name)
                    .join('، ') || 'انتخاب نشده'}
                </p>
                <p>
                  تیم‌ها:{' '}
                  {favoriteTeamCatalog
                    .filter((team) => teams.includes(team.id))
                    .map((team) => team.name)
                    .join('، ') || 'انتخاب نشده'}
                </p>
                <div className="wizard-summary-cards">
                  <span>نرخ‌های تکمیلی: {extraRates.length.toLocaleString('fa-IR')} مورد</span>
                  {enabled.map((card) => (
                    <span key={card.id}>✓ {card.title}</span>
                  ))}
                </div>
                <p>
                  {enabled.length.toLocaleString('fa-IR')} کارت روشن ·{' '}
                  {(cardCatalog.length - enabled.length).toLocaleString('fa-IR')} کارت خاموش
                </p>
                <p className="helper-text">
                  علایق و چیدمان در همین مرورگر ذخیره می‌شوند. خاموش‌کردن کارت، محتوای آن را پاک
                  نمی‌کند.
                </p>
              </div>
            )}
          </fieldset>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <footer className="wizard-actions">
            <button
              type="button"
              disabled={busy || current === (personalizationOnly ? 3 : 1)}
              onClick={() => {
                setError('');
                setCurrent((value) => value - 1);
              }}
            >
              مرحلهٔ قبل
            </button>
            <button type="submit" className="wizard-primary" disabled={busy}>
              {busy
                ? 'در حال ذخیره…'
                : current === 7
                  ? 'ذخیره و ورود به میزکار'
                  : current === 3 && interests.length === 0
                    ? 'فعلاً رد می‌کنم'
                    : 'ادامه'}
            </button>
          </footer>
        </form>
      )}
    </div>
  );
}
