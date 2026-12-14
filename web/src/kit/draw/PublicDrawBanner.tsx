// PublicDrawBanner (SPEC §2.5.2–3; infobox line 2): the public draw counts of the line plus the opponent-draw selector(s).
// Selectors are ordered [opponent (Shift+↑/↓), own earlier draw (Shift+←/→)]. Each is a radio group with roving focus.
import { useRef, type KeyboardEvent } from 'react';
import type { PublicDrawBannerProps } from '@contracts';
import { Icon, Kbd, Tooltip } from '@ds';
import { bannerParts } from './logic/banner.ts';
import { cycleCount, drawShort, drawVar, type DrawCount } from './logic/draws.ts';
import { pct } from './logic/format.ts';
import s from './PublicDrawBanner.module.css';

type Selector = PublicDrawBannerProps['selectors'][number];

/** Extra (optional) data for the rc partial selector: the in-position Pat share split by the selected count. */
export interface PartialPat { pat: number | null; who: string; vsLabel: string }

const HINTS = [['Shift', 'ArrowUp', 'ArrowDown'], ['Shift', 'ArrowLeft', 'ArrowRight']];

function seatLabel(info: PublicDrawBannerProps['info'], seat: number): string {
  return info.drawHistory.find((h) => h.seat === seat)?.label
    ?? info.reachBySeat.find((r) => r.seat === seat)?.label
    ?? (info.node.actor?.seat === seat ? info.node.actor.label : `Seat ${seat}`);
}

/** Which cycle key a selector answers to: the opponent's count (Shift+↑/↓) or the own earlier draw (Shift+←/→). */
export type SelectorRole = 'opp' | 'own';

function SelectorChips({ sel, label, hint, role, partialPat }: { sel: Selector; label: string; hint: string[]; role: SelectorRole; partialPat?: PartialPat | null }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusIdx = sel.current ?? 0;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = refs.current.findIndex((b) => b === document.activeElement);
    if (i < 0) return;
    // The global Shift+Arrow bindings stand down while focus is in a roving widget, so the chips handle the cycle keys
    // themselves (click a chip, then Shift+↑/↓ keeps working). Only this selector's own axis is consumed.
    if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
      const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      if ((role === 'opp' && vertical) || (role === 'own' && horizontal)) {
        e.preventDefault();
        e.stopPropagation();
        const j = cycleCount(sel.current, e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1);
        refs.current[j]?.focus();
        sel.onSelect(j);
      }
      return;
    }
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!dir || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const j = (i + dir + 4) % 4;
    refs.current[j]?.focus();
    sel.onSelect(j as DrawCount);
  };
  return (
    <div className={s.selector}>
      <div className={s.selHead} id={`opp-draw-${sel.seat}`}>
        <span>{label}’s draw</span>
        <Kbd keys={hint} />
      </div>
      <div className={s.chips} role="radiogroup" aria-labelledby={`opp-draw-${sel.seat}`} data-roving="" onKeyDown={onKey} data-test="opp-draw-selector">
        {([0, 1, 2, 3] as DrawCount[]).map((k) => {
          const p = sel.probs[k];
          const never = p === 0;
          const on = sel.current === k;
          const chip = (
            <button
              key={k}
              ref={(el) => { refs.current[k] = el; }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={k === focusIdx ? 0 : -1}
              className={s.chip}
              data-never={never ? '' : undefined}
              data-test={`opp-draw-${k}`}
              aria-label={`${label} ${k === 0 ? 'stands pat' : `draws ${k}`}: ${pct(p)}${never ? ', never occurs in equilibrium' : ''}`}
              style={{ ['--chip-color' as string]: drawVar(k) }}
              onClick={() => sel.onSelect(k)}
            >
              <span className={s.chipTop}>
                <span className={s.chipLabel}>{drawShort(k)}</span>
                <span className={s.chipValue}>{pct(p)}</span>
              </span>
              <span className={s.meter} aria-hidden><span className={s.meterFill} style={{ width: `${Math.max(0, Math.min(1, p ?? 0)) * 100}%` }} /></span>
            </button>
          );
          return never
            ? <Tooltip key={k} content={`Never occurs in equilibrium: ${label} ${k === 0 ? 'never stands pat' : `never draws ${k}`} here, so this line is off-path (class B).`}>{chip}</Tooltip>
            : chip;
        })}
      </div>
      {sel.partial && (
        <div className={s.partial} data-test="opp-draw-partial">
          <div className={s.partialBar} role="img" aria-label={`Pat share split by ${label}'s draw ${partialPat?.pat != null ? pct(partialPat.pat) : ''}; the rest is not split in this file`}>
            {partialPat?.pat != null && <span className={s.partialPat} style={{ width: `${partialPat.pat * 100}%` }} />}
            <span className={s.partialRest} />
          </div>
          <div className={s.partialLegend}>
            <span><span className={s.swatchPat} />{partialPat ? `${partialPat.who} Pat ${pct(partialPat.pat)} ${partialPat.vsLabel}` : 'Pat share split by this count'}</span>
            <span><span className={s.swatchRest} />not split in this file (averaged over {label}’s draw)</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function PublicDrawBanner({ info, selectors, partialPat, note, roles }: PublicDrawBannerProps & {
  partialPat?: PartialPat | null; note?: string | null;
  /** Role per selector (default: first = opponent, second = own earlier draw). */
  roles?: SelectorRole[];
}) {
  const parts = bannerParts(info);
  if (!parts && !selectors.length && !note) return null;
  return (
    <div className={s.banner} data-test="public-draw-banner">
      {parts && (
        <span className={s.text} role="status">
          <span className={s.glyph} aria-hidden><Icon name="swap" size={16} /></span>
          <span>{parts.map((p, i) => (p.strong ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>))}</span>
        </span>
      )}
      {selectors.length > 0 && (
        <div className={s.selectors}>
          {selectors.map((sel, i) => (
            <SelectorChips
              key={`${sel.seat}-${i}`} sel={sel} label={seatLabel(info, sel.seat)}
              role={roles?.[i] ?? (i === 0 ? 'opp' : 'own')} hint={HINTS[(roles?.[i] ?? (i === 0 ? 'opp' : 'own')) === 'opp' ? 0 : 1]}
              partialPat={i === 0 ? partialPat : null}
            />
          ))}
        </div>
      )}
      {note && <div className={s.note}>{note}</div>}
    </div>
  );
}
