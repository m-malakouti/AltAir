import { browser } from 'wxt/browser';

export interface GoogleProfile {
  sub: string;
  name: string;
  email: string;
  picture?: string;
}
const configured: unknown = import.meta.env.WXT_GOOGLE_OAUTH_CLIENT_ID;
export const googleAuthConfigured =
  typeof configured === 'string' &&
  /^[\w-]+\.apps\.googleusercontent\.com$/.test(configured.trim());
const KEY = 'altAir.auth.google';
let authRevision = 0;

export const GOOGLE_AUTH_TIMEOUT_MS = 60_000;
export async function requestGoogleToken(interactive: boolean, scopes?: string[]) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      browser.identity.getAuthToken({
        interactive,
        ...(scopes ? { scopes, enableGranularPermissions: true } : {}),
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                interactive
                  ? 'مرورگر در ۶۰ ثانیه پاسخ ورود نداد. پنجرهٔ ورود گوگل را بررسی کن؛ اگر باز نشده، اتصال به گوگل و ورود به پروفایل Chrome را بررسی کن و دوباره تلاش کن. [GOOGLE_AUTH_TIMEOUT]'
                  : 'بررسی حساب قبلی بیش از حد طول کشید.',
              ),
            ),
          interactive ? GOOGLE_AUTH_TIMEOUT_MS : 10_000,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function parseGoogleProfile(value: unknown): GoogleProfile {
  if (!value || typeof value !== 'object') throw new Error('پاسخ گوگل معتبر نیست.');
  const item = value as Record<string, unknown>;
  if (
    typeof item.sub !== 'string' ||
    !item.sub ||
    item.sub.length > 255 ||
    typeof item.email !== 'string' ||
    !item.email.includes('@') ||
    item.email.length > 320 ||
    item.email_verified !== true
  )
    throw new Error('ایمیل تأییدشده از گوگل دریافت نشد.');
  let picture: string | undefined;
  if (typeof item.picture === 'string') {
    try {
      const url = new URL(item.picture);
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        (url.hostname === 'googleusercontent.com' ||
          url.hostname.endsWith('.googleusercontent.com'))
      )
        picture = url.href;
    } catch {
      /* An optional invalid photo must not prevent sign-in. */
    }
  }
  return {
    sub: item.sub,
    email: item.email,
    name: typeof item.name === 'string' && item.name.trim() ? item.name.slice(0, 200) : item.email,
    ...(picture ? { picture } : {}),
  };
}

export async function googleProfile(token: string) {
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    if (response.status === 401) await browser.identity.removeCachedAuthToken({ token });
    throw new Error('تأیید حساب گوگل انجام نشد؛ دوباره وارد شو.');
  }
  return parseGoogleProfile(await response.json());
}

export async function signInGoogle(onProgress?: (message: string) => void) {
  const revision = ++authRevision;
  if (!googleAuthConfigured) throw new Error('ورود گوگل هنوز فعال نشده است.');
  if (!browser.runtime?.id || !browser.identity?.getAuthToken)
    throw new Error('این روش ورود را در افزونهٔ نصب‌شده روی Chrome اجرا کن.');
  let result;
  try {
    onProgress?.('منتظر پنجرهٔ ورود یا تأیید گوگل در Chrome…');
    result = await requestGoogleToken(true);
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : '';
    if (message.includes('[GOOGLE_AUTH_TIMEOUT]')) throw failure;
    if (/invalid.client|bad client|OAuth2.*client/i.test(message))
      throw new Error(
        'کلاینت OAuth معتبر نیست یا با شناسهٔ این اکستنشن تطابق ندارد. تنظیم Chrome Extension در کنسول گوگل را بررسی کن. [GOOGLE_CLIENT]',
        { cause: failure },
      );
    if (/network|connection|fetch/i.test(message))
      throw new Error(
        'ارتباط مرورگر با گوگل برقرار نشد؛ اتصال اینترنت و دسترسی Chrome به گوگل را بررسی کن. [GOOGLE_NETWORK]',
        { cause: failure },
      );
    throw new Error('ورود گوگل کامل نشد. اگر پنجره را نبسته‌ای، تنظیمات اتصال گوگل را بررسی کن.', {
      cause: failure,
    });
  }
  const token = typeof result === 'string' ? result : result?.token;
  if (!token) throw new Error('اجازهٔ ورود از گوگل دریافت نشد.');
  onProgress?.('اجازه دریافت شد؛ در حال دریافت نام و ایمیل از گوگل…');
  const user = await googleProfile(token);
  if (revision !== authRevision) throw new Error('درخواست ورود تغییر کرد؛ دوباره تلاش کن.');
  // Only a connection flag is stored. Tokens stay in the browser identity cache.
  await browser.storage.session.set({ [KEY]: true });
  return user;
}

export async function restoreGoogle() {
  const revision = authRevision;
  if (!googleAuthConfigured || !browser.runtime?.id || !browser.identity?.getAuthToken) return null;
  if ((await browser.storage.session.get(KEY))[KEY] !== true) return null;
  try {
    const result = await requestGoogleToken(false);
    const token = typeof result === 'string' ? result : result?.token;
    if (!token) throw new Error('missing_token');
    return await googleProfile(token);
  } catch {
    if (revision === authRevision) await browser.storage.session.remove(KEY);
    return null;
  }
}

export async function signOutGoogle() {
  ++authRevision;
  await browser.identity.clearAllCachedAuthTokens();
  await browser.storage.session.remove(KEY);
}

export function watchGoogle(callback: () => void) {
  if (!browser.runtime?.id) return () => {};
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area === 'session' && KEY in changes) callback();
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
