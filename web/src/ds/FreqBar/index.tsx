// FreqBar (SPEC §3.3 FreqBarProps, §3 visual specifics, §3.2): a stacked frequency bar. 1 px gaps; text labels inside
// segments ≥ 12 % wide (`auto`), always or never; narrower segments reveal their label on hover or keyboard focus
// (the bar is focusable; ←/→ step through segments). Patterns: `snow` (45° hatch over the pat colour), `break`
// (dotted outline), `pruned` (35 % fill, dashed border, ⌀), `hatch` (neutral hatch for "not split" remainders).
// `outlineKey` draws the 2 px white outline of the user's choice; `markerAt` (0–100, the RNG roll's position on the
// bar's [1, 100] scale) draws the RNG pointer. Widths animate on change (`--dur-2`; off under reduced motion).
// Values are normalised by their sum, so fractions or percentages both work.
// Focus: a stand-alone bar is one Tab stop (`data-roving`, ←/→ step through the segments, the active segment is
// announced through a polite live region). A bar inside a table row, list option, grid cell, button, link or a roving
// container is NOT focusable (no extra Tab stops, no interactive content nested in an interactive parent); its
// `role="img"` label carries every segment's share. Owner: WP1.
import { useCallback, useState, type KeyboardEvent } from 'react';
import type { FreqBarProps } from '@contracts';
import s from './FreqBar.module.css';

const LABEL_MIN = 0.12;
/** Ancestors inside which the bar must not be its own Tab stop. */
const NESTED_IN = [
  'tr', 'button', 'a[href]', '[data-roving]',
  '[role="row"]', '[role="gridcell"]', '[role="option"]', '[role="listbox"]', '[role="grid"]',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="checkbox"]', '[role="menuitem"]',
].join(', ');

export function fmtPct(share: number): string {
  const p = share * 100;
  if (p > 0 && p < 0.05) return '<0.1%';
  return `${p.toFixed(1)}%`;
}
function shortPct(share: number): string {
  const p = share * 100;
  return p >= 9.95 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`;
}

export function FreqBar({ segments, height = 20, showLabels = 'auto', outlineKey, markerAt, ariaLabel }: FreqBarProps) {
  const [active, setActive] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  // decided once on mount from the DOM context; tabIndex / data-roving are set on the element, not through props
  const barRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const standalone = !el.parentElement?.closest(NESTED_IN);
    if (standalone) el.tabIndex = 0;
    else el.removeAttribute('tabindex');
    el.toggleAttribute('data-roving', standalone);
  }, []);
  const total = segments.reduce((a, g) => a + (Number.isFinite(g.value) && g.value > 0 ? g.value : 0), 0);
  const shares = segments.map((g) => (total > 0 && g.value > 0 ? g.value / total : 0));
  const visible = segments.map((_, i) => i).filter((i) => shares[i] > 0);
  const summary = segments.map((g, i) => `${g.label ?? g.key} ${fmtPct(shares[i])}`).join(', ');

  const onKeyDown = (e: KeyboardEvent) => {
    if (visible.length === 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const pos = active == null ? -1 : visible.indexOf(active);
    if (e.key === 'ArrowRight') { e.preventDefault(); setActive(visible[Math.min(visible.length - 1, pos + 1)]); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); setActive(visible[Math.max(0, pos <= 0 ? 0 : pos - 1)]); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(visible[0]); }
    else if (e.key === 'End') { e.preventDefault(); setActive(visible[visible.length - 1]); }
    else if (e.key === 'Escape' && active != null) { e.preventDefault(); setActive(null); }
  };

  const hasMarker = markerAt != null && Number.isFinite(markerAt);
  const tipIdx = active ?? null;
  let tipLeft = 0;
  if (tipIdx != null) {
    for (let i = 0; i < tipIdx; i++) tipLeft += shares[i];
    tipLeft += shares[tipIdx] / 2;
  }

  return (
    <div className={s.wrap} data-marker={hasMarker ? '' : undefined}>
      <div
        ref={barRef}
        className={s.bar}
        style={{ height }}
        role="img"
        aria-label={`${ariaLabel}: ${summary}${markerAt != null ? `; RNG ${Math.round(markerAt)}` : ''}`}
        data-empty={total > 0 ? undefined : ''}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); setActive(null); }}
        onMouseLeave={() => { if (!focused) setActive(null); }}
      >
        {segments.map((g, i) => {
          const share = shares[i];
          const showText = showLabels === 'always' ? share > 0 : showLabels === 'auto' ? share >= LABEL_MIN : false;
          return (
            <span
              key={g.key}
              className={s.seg}
              data-pattern={g.pattern}
              data-outline={outlineKey === g.key ? '' : undefined}
              data-active={active === i ? '' : undefined}
              data-zero={share > 0 ? undefined : ''}
              style={{ flexGrow: share, background: g.pattern === 'pruned' ? `color-mix(in srgb, ${g.color} 35%, transparent)` : g.color, color: g.pattern === 'pruned' ? 'var(--text)' : g.ink }}
              onMouseEnter={() => setActive(i)}
              aria-hidden
            >
              {g.pattern === 'pruned' && share > 0 && <span className={s.pruned}>⌀</span>}
              {showText && (
                <span className={s.text}>
                  {g.label && <span className={s.name}>{g.label}</span>}
                  <span className={s.pct}>{shortPct(share)}</span>
                </span>
              )}
            </span>
          );
        })}
        {total === 0 && <span className={s.none}>—</span>}
      </div>
      {hasMarker && (
        <span className={s.marker} style={{ left: `${Math.max(0, Math.min(100, markerAt as number))}%`, height: height + 9 }} aria-hidden />
      )}
      <span className="visually-hidden" aria-live="polite">
        {focused && tipIdx != null && shares[tipIdx] > 0 ? `${segments[tipIdx].label ?? segments[tipIdx].key} ${fmtPct(shares[tipIdx])}` : ''}
      </span>
      {tipIdx != null && shares[tipIdx] > 0 && (
        <span
          className={s.tip}
          data-align={tipLeft < 0.2 ? 'start' : tipLeft > 0.8 ? 'end' : undefined}
          style={tipLeft < 0.2 ? { left: 0 } : tipLeft > 0.8 ? { right: 0 } : { left: `${tipLeft * 100}%` }}
          aria-hidden
        >
          <span className={s.tipSwatch} style={{ background: segments[tipIdx].color }} />
          {segments[tipIdx].label ?? segments[tipIdx].key} <b>{fmtPct(shares[tipIdx])}</b>
        </span>
      )}
    </div>
  );
}
