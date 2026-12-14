// Reason bubble for disabled tabs / segmented options (SPEC §2.12 "unavailable view/tab: disabled with reason"):
// pointer users get the reason as a `title`, but touch users and keyboard users never see a title. Tapping or clicking
// a disabled option shows this bubble under it for a few seconds (also announced, role="status"). Owner: WP1.
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import s from './Tabs.module.css';

const SHOW_MS = 3200;

export interface ReasonState { el: HTMLElement; text: string; seq: number }

/** State + opener for one bubble per control. */
export function useReasonBubble(): [ReasonState | null, (el: HTMLElement, text: string) => void, () => void] {
  const [st, setSt] = useState<ReasonState | null>(null);
  const open = useCallback((el: HTMLElement, text: string) => setSt((p) => ({ el, text, seq: (p?.seq ?? 0) + 1 })), []);
  const close = useCallback(() => setSt(null), []);
  return [st, open, close];
}

export function ReasonBubble({ state, onClose }: { state: ReasonState | null; onClose(): void }): ReactNode {
  const id = useId();
  useEffect(() => {
    if (!state) return;
    const t = window.setTimeout(onClose, SHOW_MS);
    const away = (e: Event) => { if (!state.el.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('keydown', onClose, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('keydown', onClose, true);
    };
  }, [state, onClose]);
  if (!state) return null;
  const r = state.el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const vw = window.innerWidth;
  // centred under the option, or held against the viewport edge when the option is near it (never squeezed)
  const pos = x > vw - 150 ? { right: 8, top: r.bottom + 6 } : x < 150 ? { left: 8, top: r.bottom + 6 } : { left: x, top: r.bottom + 6 };
  return createPortal(
    <div id={id} key={state.seq} role="status" className={s.reasonBubble} data-centred={'right' in pos || x < 150 ? undefined : ''} style={pos}>
      {state.text}
    </div>,
    document.body,
  );
}
