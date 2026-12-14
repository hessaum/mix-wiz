// Tabs (SPEC §3.3 TabsProps): a tablist with automatic activation. Roving tabindex; ←/→ move to the previous / next
// enabled tab and select it, Home / End jump. Disabled tabs are skipped by the keys; their reason is a `title`, an
// aria-describedby text, and (tap / click) a visible ReasonBubble, so touch and screen-reader users get it too.
// `underline` is the page / panel style, `pill` the compact toolbar style. Long lists scroll horizontally at xs.
// The tab panel is rendered by the consumer. Owner: WP1.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { TabsProps } from '@contracts';
import { Kbd } from '../Kbd/index.tsx';
import { ReasonBubble, useReasonBubble } from './ReasonBubble.tsx';
import s from './Tabs.module.css';

export function Tabs({ value, tabs, onChange, variant = 'underline' }: TabsProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const uid = useId();
  const [reason, showReason, hideReason] = useReasonBubble();
  const listRef = useRef<HTMLDivElement>(null);
  const current = tabs.findIndex((t) => t.value === value);
  const tabStop = current >= 0 ? current : tabs.findIndex((t) => !t.disabled);

  // overflow fades: which edges have hidden tabs
  const [edges, setEdges] = useState({ l: false, r: false });
  const measure = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const l = el.scrollLeft > 1;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((p) => (p.l === l && p.r === r ? p : { l, r }));
  }, []);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  // keep the selected tab visible inside a horizontally scrolling list (never scrolls the page)
  useEffect(() => {
    const el = refs.current[current];
    const list = listRef.current;
    if (!el || !list || list.scrollWidth <= list.clientWidth) return;
    const left = el.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft;
    if (left < list.scrollLeft) list.scrollLeft = left - 8;
    else if (left + el.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = left + el.offsetWidth - list.clientWidth + 8;
  }, [current]);

  const go = (from: number, dir: 1 | -1 | 'first' | 'last') => {
    const n = tabs.length;
    const order = dir === 'first' ? [...Array(n).keys()]
      : dir === 'last' ? [...Array(n).keys()].reverse()
        : Array.from({ length: n - 1 }, (_, k) => (from + dir * (k + 1) + n * n) % n);
    const next = order.find((i) => !tabs[i].disabled);
    if (next == null || next === from) return;
    refs.current[next]?.focus();
    onChange(tabs[next].value);
  };

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(i, 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(i, -1); }
    else if (e.key === 'Home') { e.preventDefault(); go(i, 'first'); }
    else if (e.key === 'End') { e.preventDefault(); go(i, 'last'); }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-orientation="horizontal"
      className={`${s.list} ${s[variant]}`}
      data-roving=""
      data-fade={edges.l && edges.r ? 'both' : edges.l ? 'left' : edges.r ? 'right' : undefined}
      onScroll={measure}
    >
      {tabs.map((t, i) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-disabled={t.disabled || undefined}
            tabIndex={i === tabStop ? 0 : -1}
            className={s.tab}
            data-selected={selected ? '' : undefined}
            data-disabled={t.disabled ? '' : undefined}
            title={t.disabled && t.reason ? t.reason : undefined}
            aria-describedby={t.disabled && t.reason ? `${uid}-r${i}` : undefined}
            onClick={(e) => {
              if (t.disabled) { if (t.reason) showReason(e.currentTarget, t.reason); return; }
              if (!selected) onChange(t.value);
            }}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.kbd && <span className={s.kbd}><Kbd keys={[t.kbd]} /></span>}
            <span className={s.label}>{t.label}</span>
            {t.badge && <span className={s.badge}>{t.badge}</span>}
            {t.disabled && t.reason && <span id={`${uid}-r${i}`} hidden>{t.reason}</span>}
          </button>
        );
      })}
      <ReasonBubble state={reason} onClose={hideReason} />
    </div>
  );
}
