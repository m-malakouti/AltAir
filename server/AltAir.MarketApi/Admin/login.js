(() => {
  const el = id => document.getElementById(id);
  function enable(value) {
    for (const id of ['username', 'password', 'login-submit']) el(id).disabled = !value;
  }
  async function load() {
    try {
      const response = await fetch('/admin/api/session', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('unavailable');
      const session = await response.json();
      if (session.user) { location.replace('/admin'); return; }
      enable(session.configured);
      el('admin-setup').hidden = session.configured;
      el('login-status').textContent = session.configured ? 'نام کاربری و رمز عبور مدیر را وارد کنید.' : 'هنوز حساب مدیر ساخته نشده است.';
    } catch { el('login-status').textContent = 'خواندن وضعیت ورود انجام نشد؛ اتصال و فایل حساب‌های سرور را بررسی کنید و صفحه را تازه‌سازی کنید.'; }
  }
  el('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    enable(false);
    el('login-status').textContent = 'در حال ورود…';
    try {
      const response = await fetch('/admin/api/session/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AltAir-Admin': '1' },
        body: JSON.stringify({ username: el('username').value, password: el('password').value }),
        cache: 'no-store', signal: AbortSignal.timeout(15000)
      });
      el('password').value = '';
      if (!response.ok) {
        el('login-status').textContent = response.status === 429 ? 'تلاش‌های ورود زیاد شده است؛ یک دقیقه بعد دوباره تلاش کنید.' : response.status === 401 ? 'نام کاربری یا رمز عبور درست نیست.' : 'ورود انجام نشد؛ دسترسی و وضعیت سرور را بررسی کنید.';
        enable(true);
        return;
      }
      location.replace('/admin');
    } catch {
      el('password').value = '';
      enable(true);
      el('login-status').textContent = 'ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید.';
    }
  });
  void load();
})();
