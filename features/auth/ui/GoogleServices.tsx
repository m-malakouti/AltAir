import { useEffect, useRef, useState } from 'react';
import {
  disableService,
  loadGoogleService,
  serviceEnabled,
  type GoogleItem,
  type GoogleService,
} from '../google-services';

function itemDate(date: string, service: GoogleService) {
  const dayOnly = service === 'tasks' || date.length === 10;
  return new Intl.DateTimeFormat('fa-IR', {
    month: 'short',
    day: 'numeric',
    ...(dayOnly ? { timeZone: 'UTC' } : { hour: '2-digit', minute: '2-digit' }),
  }).format(new Date(date));
}

function Service({ sub, service }: { sub: string; service: GoogleService }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [items, setItems] = useState<GoogleItem[]>([]);
  const revision = useRef(0);
  useEffect(() => {
    const version = ++revision.current;
    void (async () => {
      try {
        const connected = await serviceEnabled(sub, service);
        if (version !== revision.current) return;
        setEnabled(connected);
        if (connected) {
          const found = await loadGoogleService(sub, service);
          if (version === revision.current) setItems(found ?? []);
        }
      } catch (failure) {
        if (version === revision.current)
          setError(failure instanceof Error ? failure.message : 'دریافت انجام نشد.');
      } finally {
        if (version === revision.current) setBusy(false);
      }
    })();
    return () => {
      // This is a request-generation counter, not a DOM ref: invalidate all pending requests.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++revision.current;
    };
  }, [sub, service]);
  async function run(action: 'connect' | 'refresh' | 'disconnect') {
    const version = ++revision.current;
    setBusy(true);
    setError('');
    try {
      if (action === 'disconnect') {
        await disableService(sub, service);
        if (version === revision.current) {
          setEnabled(false);
          setItems([]);
        }
      } else {
        const found = await loadGoogleService(sub, service, action === 'connect');
        if (version === revision.current) {
          setEnabled(found !== null);
          setItems(found ?? []);
        }
      }
    } catch (failure) {
      if (version === revision.current) {
        setItems([]);
        setError(failure instanceof Error ? failure.message : 'اتصال انجام نشد.');
      }
    } finally {
      if (version === revision.current) setBusy(false);
    }
  }
  return (
    <section className="google-service">
      <h4>{service === 'calendar' ? 'تقویم گوگل' : 'کارهای گوگل'}</h4>
      <p>
        {service === 'calendar'
          ? '۱۰ رویداد آیندهٔ تقویم اصلی'
          : '۲۰ کار انجام‌نشده از فهرست پیش‌فرض'}
      </p>
      <div className="google-service-actions">
        {(!enabled || error) && (
          <button type="button" disabled={busy} onClick={() => void run('connect')}>
            اتصال با اجازهٔ خواندن
          </button>
        )}
        {enabled && (
          <>
            <button type="button" disabled={busy} onClick={() => void run('refresh')}>
              به‌روزرسانی
            </button>
            <button type="button" disabled={busy} onClick={() => void run('disconnect')}>
              غیرفعال‌کردن در AltAir
            </button>
          </>
        )}
      </div>
      {busy && <p role="status">در حال دریافت…</p>}
      {error && <p role="alert">{error}</p>}
      {enabled &&
        !busy &&
        !error &&
        (items.length ? (
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <span>{item.title}</span>
                {item.date && <time dateTime={item.date}>{itemDate(item.date, service)}</time>}
              </li>
            ))}
          </ul>
        ) : (
          <p>موردی برای نمایش نیست.</p>
        ))}
    </section>
  );
}

export function GoogleServices({ sub }: { sub: string }) {
  return (
    <section className="google-services" aria-label="سرویس‌های متصل گوگل">
      <h3>اتصال‌های اختیاری</h3>
      <p>فقط اطلاعات را می‌خوانیم؛ رویدادها و کارها تغییر نمی‌کنند.</p>
      <Service sub={sub} service="calendar" />
      <Service sub={sub} service="tasks" />
      <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">
        مدیریت و لغو مجوزها در گوگل
      </a>
    </section>
  );
}
