import { browser } from 'wxt/browser';
import { googleProfile, restoreGoogle } from './google-auth';

export type GoogleService = 'calendar' | 'tasks';
export const serviceScopes = {
  calendar: 'https://www.googleapis.com/auth/calendar.events.readonly',
  tasks: 'https://www.googleapis.com/auth/tasks.readonly',
};
export interface GoogleItem {
  id: string;
  title: string;
  date?: string;
}
const key = (sub: string, service: GoogleService) => `altAir.google.${sub}.${service}`;

export async function serviceEnabled(sub: string, service: GoogleService) {
  return (await browser.storage.local.get(key(sub, service)))[key(sub, service)] === true;
}

export async function disableService(sub: string, service: GoogleService) {
  await browser.storage.local.remove(key(sub, service));
}

async function requestJson(url: string, token: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    if (response.status === 401) {
      await browser.identity.removeCachedAuthToken({ token });
      throw new Error('دسترسی گوگل منقضی شده؛ دوباره اتصال را بزن.');
    }
    if (response.status === 403)
      throw new Error('دسترسی تأیید نشد؛ مجوز سرویس و فعال‌بودن API در پروژهٔ گوگل را بررسی کن.');
    throw new Error('دریافت اطلاعات گوگل انجام نشد؛ دوباره تلاش کن.');
  }
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('پاسخ سرویس گوگل معتبر نیست.');
  return data as Record<string, unknown>;
}

export function parseGoogleItems(
  data: Record<string, unknown>,
  service: GoogleService,
): GoogleItem[] {
  if (!Array.isArray(data.items)) return [];
  return data.items.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return [];
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== 'string' || item.status === 'cancelled' || item.status === 'completed')
      return [];
    const start =
      item.start && typeof item.start === 'object' ? (item.start as Record<string, unknown>) : {};
    const date = service === 'calendar' ? (start.dateTime ?? start.date) : item.due;
    const title = service === 'calendar' ? item.summary : item.title;
    return [
      {
        id: item.id,
        title: typeof title === 'string' && title.trim() ? title : 'بدون عنوان',
        ...(typeof date === 'string' && Number.isFinite(Date.parse(date)) ? { date } : {}),
      },
    ];
  });
}

export async function loadGoogleService(sub: string, service: GoogleService, interactive = false) {
  if ((await restoreGoogle())?.sub !== sub) throw new Error('ابتدا دوباره وارد حساب گوگل شو.');
  if (!interactive && !(await serviceEnabled(sub, service))) return null;
  let result;
  try {
    result = await browser.identity.getAuthToken({
      interactive,
      enableGranularPermissions: true,
      scopes: ['openid', 'email', 'profile', serviceScopes[service]],
    });
  } catch {
    throw new Error('اتصال کامل نشد؛ برای تأیید دسترسی، اتصال را دوباره بزن.');
  }
  const token = typeof result === 'string' ? result : result?.token;
  if (
    !token ||
    (typeof result !== 'string' &&
      result.grantedScopes &&
      !result.grantedScopes.includes(serviceScopes[service]))
  )
    throw new Error('مجوز خواندن این سرویس داده نشد.');
  if ((await googleProfile(token)).sub !== sub)
    throw new Error('حساب انتخاب‌شده با حساب فعلی متفاوت است؛ با همان حساب متصل شو.');
  const query =
    service === 'calendar'
      ? new URLSearchParams({
          timeMin: new Date().toISOString(),
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '10',
        })
      : new URLSearchParams({ showCompleted: 'false', showHidden: 'false', maxResults: '20' });
  const url =
    service === 'calendar'
      ? `https://www.googleapis.com/calendar/v3/calendars/primary/events?${query}`
      : `https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?${query}`;
  const data = await requestJson(url, token);
  // Verify the session again so a pending request cannot persist a connection after logout.
  if ((await restoreGoogle())?.sub !== sub) throw new Error('حساب تغییر کرد؛ دوباره وارد شو.');
  if (interactive) await browser.storage.local.set({ [key(sub, service)]: true });
  return parseGoogleItems(data, service);
}
