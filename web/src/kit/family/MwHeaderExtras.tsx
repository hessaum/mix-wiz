// Multiway header extras (SPEC §2.14.2): seat chips [3…8] for the current game with "MTT only" / "Cash only" tags,
// unavailable counts disabled with their reason. Arrow keys move inside the radiogroup; Alt+←/→ steps seats anywhere
// in Study. Picking a seat calls `onSeats(n)`; the route snaps format/depth to what exists.
import { useRef, type KeyboardEvent } from 'react';
import type { CatalogApi, SolutionId } from '@contracts';
import { useHotkeys } from '@app';
import { Kbd } from '@ds';
import { gameLabel } from '@domain';
import { seatChips, stepSeats } from './logic/mwSeats.ts';
import s from './MwHeaderExtras.module.css';

export interface MwHeaderExtrasProps { sol: SolutionId; catalog: CatalogApi; onSeats?(seats: number): void }

export function MwHeaderExtras({ sol, catalog, onSeats }: MwHeaderExtrasProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = sol.seats ?? 6;
  const chips = seatChips(catalog, sol.game, gameLabel(sol.game));
  const go = (dir: 1 | -1, focus: boolean) => {
    const n = stepSeats(chips, current, dir);
    if (n == null) return;
    onSeats?.(n);
    if (focus) refs.current[chips.findIndex((c) => c.seats === n)]?.focus();
  };
  useHotkeys('study', [
    { id: 'mw.seats.next', keys: 'Alt+ArrowRight', label: 'More seats', group: 'Multiway', enabled: () => sol.family === 'mw' && !!onSeats, run: () => go(1, false) },
    { id: 'mw.seats.prev', keys: 'Alt+ArrowLeft', label: 'Fewer seats', group: 'Multiway', enabled: () => sol.family === 'mw' && !!onSeats, run: () => go(-1, false) },
  ], [sol.family, sol.game, current, !!onSeats]);

  if (sol.family !== 'mw') return null;
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(1, true); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(-1, true); }
  };
  return (
    <div className={s.wrap} data-test="mw-seats">
      <span className={s.label} id="mw-seats-label">Seats</span>
      <div className={s.group} role="radiogroup" aria-labelledby="mw-seats-label" data-roving="" onKeyDown={onKey}>
        {chips.map((c, i) => {
          const on = c.seats === current;
          return (
            <button
              key={c.seats}
              ref={(el) => { refs.current[i] = el; }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={!c.available || undefined}
              tabIndex={on ? 0 : -1}
              className={s.seat}
              title={c.reason ?? (c.tag ? `${c.seats}-max: ${c.tag === 'MTT only' ? 'tournament formats only' : 'cash formats only'}` : `${c.seats}-max`)}
              data-test={`mw-seat-${c.seats}`}
              onClick={() => { if (c.available && !on) onSeats?.(c.seats); }}
            >
              <span className={s.n}>{c.seats}-max</span>
              {c.tag && <span className={s.tag}>{c.tag}</span>}
            </button>
          );
        })}
      </div>
      <span className={s.hint}><Kbd keys={['Alt', 'ArrowLeft', 'ArrowRight']} /></span>
    </div>
  );
}
