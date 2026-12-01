import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  readWorkspaceValue,
  watchWorkspaceValue,
  writeWorkspaceValue,
} from '@/lib/browser/workspace-storage';
import type { BoardSurface, FreeCardId } from '@/features/workspace/free-layout-model';

export function WorkspaceSection({
  id,
  title,
  surface,
  children,
  bypass = false,
  editing = false,
}: {
  id: FreeCardId;
  title: string;
  surface: BoardSurface;
  children: ReactNode;
  bypass?: boolean;
  editing?: boolean;
}) {
  const key = `altAir.workspace.section.${surface}.${id}`;
  const bodyId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    let revision = 0;
    async function load() {
      const current = ++revision;
      try {
        const value = await readWorkspaceValue(key);
        if (alive && revision === current) {
          setCollapsed(value === true);
          setReady(true);
        }
      } catch {
        if (alive) {
          setReady(false);
          setError('خواندن تنظیمات انجام نشد.');
        }
      }
    }
    void load();
    const stop = watchWorkspaceValue(key, () => {
      void load();
    });
    return () => {
      alive = false;
      stop();
    };
  }, [key]);
  async function toggle() {
    setBusy(true);
    try {
      await writeWorkspaceValue(key, !collapsed);
      setCollapsed(!collapsed);
      setError('');
    } catch {
      setError('تغییر ذخیره نشد؛ دوباره تلاش کن.');
    } finally {
      setBusy(false);
    }
  }
  const hidden = collapsed && !bypass;
  return (
    <div className={`workspace-section${hidden ? ' workspace-section--collapsed' : ''}`}>
      <header className="workspace-section-header" hidden={bypass}>
        <h2>
          <span className="workspace-section-dot" aria-hidden="true" />
          {title}
        </h2>
        {editing && !bypass && (
          <button
            className="workspace-section-switch"
            type="button"
            role="switch"
            aria-checked={!collapsed}
            aria-controls={bodyId}
            aria-label={`نمایش ${title}`}
            title={collapsed ? `نمایش ${title}` : `پنهان‌کردن ${title}`}
            disabled={!ready || busy}
            onClick={() => {
              void toggle();
            }}
          >
            <span />
          </button>
        )}
      </header>
      {error && (
        <p className="workspace-section-error" role="alert">
          {error}
        </p>
      )}
      <div id={bodyId} className="workspace-section-body" hidden={hidden}>
        {children}
      </div>
    </div>
  );
}
