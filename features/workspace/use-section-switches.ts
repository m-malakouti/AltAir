import { useEffect, useState } from 'react';
import {
  readWorkspaceValue,
  watchWorkspaceValue,
  writeWorkspaceValue,
} from '@/lib/browser/workspace-storage';

const key = 'altAir.workspace.show-section-switches';

export function useSectionSwitches() {
  const [visible, setVisible] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let revision = 0;
    async function load() {
      const current = ++revision;
      try {
        const value = await readWorkspaceValue(key);
        if (active && current === revision) setVisible(value !== false);
      } catch {
        if (active) setError('خواندن تنظیمات نمایش انجام نشد.');
      }
    }
    void load();
    const stop = watchWorkspaceValue(key, () => void load());
    return () => {
      active = false;
      stop();
    };
  }, []);
  async function setVisibility(next: boolean) {
    try {
      await writeWorkspaceValue(key, next);
      setVisible(next);
      setError('');
    } catch {
      setError('تنظیم نمایش ذخیره نشد؛ دوباره تلاش کنید.');
    }
  }
  return { visible, error, setVisibility };
}
