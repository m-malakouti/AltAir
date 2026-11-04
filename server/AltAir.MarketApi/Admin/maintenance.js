(() => {
  const el = id => document.getElementById(id);
  const actions = { 'settings.update': 'تنظیمات بازار', 'companion.update': 'تنظیمات پوفی', 'ads.catalog.update': 'ذخیرهٔ کمپین‌ها', 'ads.media.upload': 'بارگذاری رسانه', 'admin.account.update': 'حساب مدیر', 'market.probe': 'بررسی دریافت نرخ', 'backup.create': 'پشتیبان دستی', 'backup.daily': 'پشتیبان روزانه', 'backup.restore': 'بازیابی پشتیبان' };
  const outcomes = { started: 'نتیجه ثبت نشده', succeeded: 'موفق', rejected: 'ورودی پذیرفته نشد', failed: 'تأیید نشد؛ وضعیت را بررسی کنید' };
  const reasons = { manual: 'دستی', daily: 'روزانه', 'before-change': 'پیش از تغییر', unreadable: 'ناخوانا؛ نیازمند بررسی' };
  const date = value => new Date(value).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' });
  let busy = false;
  async function api(path, create = false) {
    const response = await fetch('/admin/api/' + path, { method: create ? 'POST' : 'GET', headers: create ? { 'X-AltAir-Admin': '1' } : {}, cache: 'no-store', signal: AbortSignal.timeout(60000) });
    if (response.status === 401) location.replace('/admin/login');
    if (!response.ok) throw new Error('maintenance_unavailable');
    return response.json();
  }
  function rows(id, values) {
    el(id).replaceChildren(...values.map(value => {
      const row = document.createElement('tr');
      for (const text of value) {
        const cell = document.createElement('td'); cell.textContent = String(text); row.append(cell);
      }
      return row;
    }));
  }
  async function load(create = false) {
    if (busy) return;
    busy = true;
    el('backup-create').disabled = true;
    el('maintenance-refresh').disabled = true;
    el('maintenance-status').textContent = create ? 'در حال ساخت و بررسی نسخهٔ پشتیبان…' : 'در حال خواندن سابقه…';
    try {
      if (create) await api('backups', true);
      const [history, data] = await Promise.all([api('history'), api('backups')]);
      rows('history-body', history.events.map(event => [date(event.at), event.actor, actions[event.action] || event.action, outcomes[event.outcome] || event.outcome, event.backupId || '—']));
      rows('backup-body', data.backups.slice(0, 30).map(backup => [date(backup.createdAt), backup.id, reasons[backup.reason] || backup.reason, backup.fileCount, `${(backup.bytes / 1024).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} KB`]));
      el('backup-summary').textContent = data.backups.length ? `${data.backups.length.toLocaleString('fa-IR')} نسخه؛ نمایش ۳۰ مورد اخیر. آخرین نسخه: ${date(data.backups[0].createdAt)}.` : 'هنوز نسخهٔ پشتیبان ثبت نشده است.';
      el('maintenance-status').textContent = create ? 'نسخهٔ پشتیبان ساخته و فایل‌های آن بررسی شدند.' : 'سابقه و فهرست پشتیبان‌ها دریافت شد.';
    } catch {
      el('maintenance-status').textContent = 'نتیجه تأیید نشد؛ ذخیره‌سازی و دسترسی را بررسی و پیش از تکرار، فهرست را تازه‌سازی کنید.';
    } finally {
      busy = false; el('backup-create').disabled = false; el('maintenance-refresh').disabled = false;
    }
  }
  el('backup-create').addEventListener('click', () => void load(true));
  el('maintenance-refresh').addEventListener('click', () => void load());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void load(); });
  void load();
})();
