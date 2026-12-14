// ToastApi provider + viewport (SPEC §3.3 ToastApi). Under freeze=1 toasts stay until dismissed (screenshots). Owner: WP0a.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ToastApi } from '@contracts';
import { Toast, ToastViewport, type ToastKind } from '../ds/Toast/index.tsx';
import { ToastCtx } from './api/context.tsx';

interface Item { id: string; kind: ToastKind; title: string; body?: string; action?: { label: string; run(): void }; ttlMs: number }

const MAX = 4;

export function ToastProvider({ frozen, children }: { frozen: boolean; children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const seq = useRef(0);

  const dismiss = useCallback((id: string) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setItems((xs) => xs.filter((x) => x.id !== id));
  }, []);

  const api = useMemo<ToastApi>(() => ({
    show(t) {
      const id = `t${++seq.current}`;
      const ttlMs = t.ttlMs ?? (t.kind === 'error' ? 12000 : t.action ? 9000 : 6000);
      setItems((xs) => [...xs.filter((x) => !(x.title === t.title && x.body === t.body)), { id, ...t, ttlMs }].slice(-MAX));
      if (!frozen && ttlMs > 0 && Number.isFinite(ttlMs)) timers.current.set(id, setTimeout(() => dismiss(id), ttlMs));
      return id;
    },
    dismiss,
  }), [frozen, dismiss]);

  useEffect(() => {
    const map = timers.current;
    return () => { map.forEach((t) => clearTimeout(t)); map.clear(); };
  }, []);

  return (
    <ToastCtx.Provider value={api}>
      {children}
      <ToastViewport>
        {items.map((t) => <Toast key={t.id} id={t.id} kind={t.kind} title={t.title} body={t.body} action={t.action} onDismiss={dismiss} />)}
      </ToastViewport>
    </ToastCtx.Provider>
  );
}
