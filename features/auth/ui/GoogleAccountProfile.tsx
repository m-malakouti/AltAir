import { useEffect, useState } from 'react';
import type { GoogleProfile } from '../google-auth';
import {
  readGoogleDetails,
  saveGoogleDetails,
  GENDERS,
  type GoogleDetails,
} from '../google-details';
import { RegistrationWizard } from './RegistrationWizard';
import {
  readPersonalization,
  savePersonalization,
} from '@/features/workspace/personalization-store';
import { saveFavorites } from '@/lib/browser/currency-favorites';
import { saveFavoriteTeams, saveExtraRates } from '@/features/workspace/widget-preferences';
export function GoogleAccountProfile({ user }: { user: GoogleProfile }) {
  const [details, setDetails] = useState<GoogleDetails | null>(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let alive = true;
    void Promise.all([readGoogleDetails(user.sub), readPersonalization()])
      .then(([saved, personalization]) => {
        if (alive) {
          setDetails(saved);
          setEditing(!personalization.accounts['google:' + user.sub]?.completed);
          setError('');
        }
      })
      .catch(() => {
        if (alive) setError('خواندن مشخصات انجام نشد؛ دوباره تلاش کن.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [user.sub, retry]);
  const names = user.name.trim().split(/\s+/);
  return (
    <div className="google-account-profile">
      <p className="auth-welcome">{user.name}، خوش آمدی</p>
      <p dir="ltr">{user.email}</p>
      {loading ? (
        <p role="status">در حال خواندن مشخصات…</p>
      ) : error ? (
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
      ) : editing ? (
        <RegistrationWizard
          personalizationOnly
          accountKey={'google:' + user.sub}
          verifiedName={user.name}
          initialProfile={{
            firstName: names[0] ?? '',
            lastName: names.slice(1).join(' '),
            birthDate: details?.birthDate ?? '',
            gender: details?.gender ?? 'undisclosed',
          }}
          onComplete={async ({ profile, interests, cards, rates, teams, extraRates }) => {
            const next = { birthDate: profile.birthDate, gender: profile.gender };
            if (next.birthDate) await saveGoogleDetails(user.sub, next);
            await saveFavorites(rates);
            await saveFavoriteTeams(teams);
            await saveExtraRates(extraRates);
            await savePersonalization('google:' + user.sub, interests, cards);
            setDetails(next.birthDate ? next : null);
            setEditing(false);
            setNotice('مشخصات و کارت‌های میزکارت ذخیره شدند.');
          }}
        />
      ) : (
        <>
          {details && (
            <dl>
              <dt>تاریخ تولد</dt>
              <dd>
                {new Date(details.birthDate + 'T12:00:00Z').toLocaleDateString('fa-IR', {
                  timeZone: 'UTC',
                })}
              </dd>
              <dt>جنسیت</dt>
              <dd>{GENDERS[details.gender]}</dd>
            </dl>
          )}
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setNotice('');
            }}
          >
            ویرایش مشخصات، علایق و کارت‌ها
          </button>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
