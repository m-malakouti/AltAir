(() => {
  const labels = { owner: 'مدیر کل', ads: 'مدیر تبلیغات', support: 'پشتیبانی' };
  const goToLogin = () => location.replace('/admin/login');
  async function session() {
    const response = await fetch('/admin/api/session', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('session_unavailable');
    return response.json();
  }
  async function start() {
    try {
      const data = await session();
      if (!data.user || !labels[data.user.role]) { goToLogin(); return; }
      const role = data.user.role;
      document.body.dataset.role = role;
      document.getElementById('admin-identity').textContent = `${data.user.username} · ${labels[role]}`;
      const sections = role === 'ads' ? ['advertising', 'scope'] : role === 'support' ? ['services', 'market-diagnostics', 'users', 'companion', 'scope'] : null;
      if (sections) {
        for (const section of document.querySelectorAll('main > section[id]')) section.hidden = !sections.includes(section.id);
        for (const link of document.querySelectorAll('nav a[href^="#"]')) link.hidden = !sections.includes(link.hash.slice(1));
      }
      document.querySelector('.metrics').hidden = role === 'ads';
      document.getElementById('refresh').hidden = role === 'ads';
      if (role === 'ads') {
        document.querySelector('main header h1').textContent = 'مدیریت تبلیغات';
        document.querySelector('main header p').textContent = 'کمپین‌ها، رسانه‌ها و زمان‌بندی نمایش را مدیریت کنید.';
        document.getElementById('notice').textContent = 'دسترسی این حساب به مدیریت تبلیغات محدود است.';
      }
      document.getElementById('market-probe').hidden = role !== 'owner';
      document.querySelector('#companion-form button[type="submit"]').hidden = role !== 'owner';
      document.getElementById('admin-workspace').hidden = false;
      const scripts = role === 'ads' ? ['ads.js'] : role === 'support' ? ['admin.js', 'market.js'] : ['admin.js', 'market.js', 'ads.js', 'maintenance.js'];
      for (const file of scripts) {
        const script = document.createElement('script'); script.src = '/admin/' + file; document.head.append(script);
      }
      async function check() {
        if (document.visibilityState !== 'visible') return;
        try { const current = await session(); if (!current.user || current.user.role !== role) goToLogin(); }
        catch { document.getElementById('admin-session-status').textContent = 'تأیید نشست انجام نشد؛ ارتباط با سرور را بررسی کنید.'; }
      }
      setInterval(() => void check(), 30000);
      document.addEventListener('visibilitychange', () => void check());
    } catch { document.getElementById('admin-session-status').textContent = 'خواندن نشست انجام نشد؛ صفحه را تازه‌سازی کنید.'; }
  }
  document.getElementById('admin-logout').addEventListener('click', async event => {
    event.target.disabled = true;
    try {
      const response = await fetch('/admin/api/session/logout', { method: 'POST', headers: { 'X-AltAir-Admin': '1' }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('logout_failed');
      try { localStorage.setItem('altair.admin.logout', String(Date.now())); } catch { /* Session polling still updates other views. */ }
      goToLogin();
    } catch { event.target.disabled = false; document.getElementById('admin-session-status').textContent = 'خروج انجام نشد؛ دوباره تلاش کنید.'; }
  });
  window.addEventListener('storage', event => { if (event.key === 'altair.admin.logout') goToLogin(); });
  void start();
})();
