import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { GoogleAvatar } from './GoogleAvatar';
import { GoogleServices } from './GoogleServices';
import { GoogleAccountProfile } from './GoogleAccountProfile';
import { GoogleMark } from './GoogleMark';
import {
  googleAuthConfigured,
  restoreGoogle,
  signInGoogle,
  signOutGoogle,
  watchGoogle,
  type GoogleProfile,
} from '../google-auth';
import './google-login.css';

export function AccountCard() {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const revision = useRef(0);
  const pending = useRef(false);
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState<GoogleProfile | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  useEffect(() => {
    let alive = true;
    async function restore() {
      if (pending.current) return;
      const current = ++revision.current;
      try {
        const found = await restoreGoogle();
        if (alive && current === revision.current) setUser(found);
      } catch {
        if (alive && current === revision.current)
          setError('خواندن حساب انجام نشد. دوباره وارد شو.');
      } finally {
        if (alive) setReady(true);
      }
    }
    void restore();
    const refresh = () => {
      void restore();
    };
    const stop = watchGoogle(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      alive = false;
      stop();
      window.removeEventListener('focus', refresh);
    };
  }, []);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open) dialog.current?.close();
  }, [open]);
  async function authenticate(signOut = false) {
    if (pending.current) return;
    pending.current = true;
    ++revision.current;
    setBusy(true);
    setError('');
    setProgress(signOut ? 'در حال خروج…' : 'در حال اتصال به گوگل…');
    try {
      if (signOut) {
        await signOutGoogle();
        setUser(null);
      } else setUser(await signInGoogle(setProgress));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'ورود کامل نشد. دوباره تلاش کن.');
    } finally {
      pending.current = false;
      setBusy(false);
      setReady(true);
    }
  }
  const label = user ? user.name : 'ورود با گوگل';
  return (
    <div className="account-card">
      {user && <span>{label}</span>}
      <button
        type="button"
        className={user ? 'icon-button' : 'google-signin-button'}
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        {user ? (
          <GoogleAvatar key={user.picture ?? user.sub} picture={user.picture} />
        ) : (
          <>
            <GoogleMark />
            <span>Sign in with Google</span>
          </>
        )}
      </button>
      <dialog
        ref={dialog}
        className={
          'auth-dialog google-login-dialog' + (user ? ' google-login-dialog--account' : '')
        }
        aria-labelledby={id + '-title'}
        onCancel={() => setOpen(false)}
        onClose={() => setOpen(false)}
      >
        <header className="google-login-header">
          <span className="google-login-brand" dir="ltr">
            ALTAIR<span>360</span>
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="بستن"
            onClick={() => setOpen(false)}
          >
            <Icon name="close" />
          </button>
        </header>
        {user ? (
          <section className="google-login-account">
            <h2 id={id + '-title'}>حساب من</h2>
            <GoogleAccountProfile key={user.sub} user={user} />
            {open && <GoogleServices key={user.sub} sub={user.sub} />}
            <button
              type="button"
              className="google-login-signout"
              disabled={busy}
              onClick={() => {
                void authenticate(true);
              }}
            >
              خروج از حساب گوگل
            </button>
          </section>
        ) : (
          <section className="google-login-content">
            <div className="google-login-art" aria-hidden="true">
              <span className="google-login-orbit" />
              <span className="google-login-orbit google-login-orbit--inner" />
              <span className="google-login-star">✦</span>
              <span className="google-login-spark">✧</span>
              <span className="google-login-dot" />
            </div>
            <span className="google-login-eyebrow">یک شروع، به سبک خودت</span>
            <h2 id={id + '-title'}>
              فضای تو.
              <br />
              <span>با حال‌وهوای تو.</span>
            </h2>
            <p className="google-login-description">
              با حساب گوگل وارد شو و میزکارت را با علایق و انتخاب‌های خودت بساز.
            </p>
            <div className="google-login-benefits">
              <span>کارت‌های دلخواه</span>
              <i aria-hidden="true">·</i>
              <span>پروفایل شخصی</span>
              <i aria-hidden="true">·</i>
              <span>شروع آسان</span>
            </div>
            <button
              type="button"
              className="google-login-cta google-signin-button"
              disabled={busy || !googleAuthConfigured}
              onClick={() => {
                void authenticate();
              }}
            >
              <GoogleMark />
              <span>{busy ? 'در حال اتصال به گوگل…' : 'Sign in with Google'}</span>
            </button>
            {!googleAuthConfigured && (
              <p className="google-login-notice" role="status">
                ورود گوگل در این نسخه هنوز فعال نشده است.
              </p>
            )}
            <p className="google-login-privacy">
              فقط نام، ایمیل و تصویر حساب برای ورود دریافت می‌شود.
              <br />
              رمز عبورت را فقط در صفحهٔ گوگل وارد می‌کنی.
            </p>
            <button type="button" className="google-login-later" onClick={() => setOpen(false)}>
              فعلاً بدون ورود ادامه می‌دهم
            </button>
          </section>
        )}
        {open && !ready && !busy && (
          <p role="status" className="google-login-notice">
            در حال بررسی حساب قبلی؛ می‌توانی همین حالا ورود را بزنی.
          </p>
        )}
        {busy && (
          <p role="status" className="google-login-notice">
            {progress}
          </p>
        )}
        {error && (
          <p className="auth-error google-login-notice" role="alert">
            {error}
          </p>
        )}
      </dialog>
    </div>
  );
}
