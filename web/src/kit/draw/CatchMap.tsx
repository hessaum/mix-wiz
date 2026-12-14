// Catch map (SPEC §2.5.5; Study draw nodes with an exact hand and a 1-card core; also the Lab `nextDraw` question).
// A 13-cell rank strip in the game's rank order (52 cells / 4 suit rows where suits matter). Each cell: equity bar (model
// equity vs the opponent's post reach), the resulting post tier (exact), and the solver mix of that tier row at the first
// post-draw decision ("—" when off-path). Held and dead ranks are hatched. The dashed line marks the equity before the
// draw (the hand's tier if pat). Roving focus: arrows move between cells; the detail line follows focus / hover.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { CatchMapProps } from '@contracts';
import { actionFill, evColor } from '@ds';
import { partsCss, Section } from './parts/index.tsx';
import { rankChar, SUIT_CHARS, SUIT_GLYPH, liveIds, cardId } from './logic/cards.ts';
import { catchProb, catchSummary, liveSuits } from './logic/catchMap.ts';
import { pct, pct0 } from './logic/format.ts';
import { tierLabel, tierShort } from './logic/labels.ts';
import { coreLabel } from './logic/keptCores.ts';
import { useDrawSource } from './source.tsx';
import s from './CatchMap.module.css';

export interface CatchMapExtra {
  /** Who acts at the node whose mix is shown, and against what ("LP after BB checks · vs BB D2"). */
  mixCaption?: string | null;
  /** Equity label of the hand before the draw ("if pat: K-high"). */
  beforeLabel?: string | null;
  /** Title override (the Lab uses "Next card"). */
  title?: string;
  /** What the model equity is measured against ("BB's post-draw reach after this draw, as in the Draw Lab"). */
  equityBasis?: string | null;
}

export function CatchMap(props: CatchMapProps & CatchMapExtra) {
  const { game, hand, keep, dead, cells, actions, equityBefore, tag, mixCaption, beforeLabel, title = 'Catch map', equityBasis } = props;
  const source = useDrawSource();
  const labels = source.postLabels(game);
  // per-card grid (4 suit rows × 13) whenever the cells carry suits: High / Badeucy / Badacey / Archie, Badugi, and a
  // 2-7 / A-5 4-flush core where a rank's suits make different tiers (the Lab `nextDraw` answer)
  const split = cells.some((c) => c.suit != null);
  const cols = split ? 13 : cells.length;
  const [active, setActive] = useState<number | null>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const sum = catchSummary(cells, hand, dead, equityBefore);
  // with per-card catch weights (Lab), cards an exact opponent holds carry p = 0 and are not live
  const live = split && cells.some((c) => c.p != null)
    ? cells.filter((c) => !c.blocked && (c.p ?? 0) > 0).length
    : liveIds([...hand, ...dead].map(cardId)).length;
  const k = hand.length - keep.length;

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.shiftKey || e.altKey) return;
    let j = focusIdx;
    if (e.key === 'ArrowRight') j = Math.min(cells.length - 1, j + 1);
    else if (e.key === 'ArrowLeft') j = Math.max(0, j - 1);
    else if (e.key === 'ArrowDown' && split) j = Math.min(cells.length - 1, j + 13);
    else if (e.key === 'ArrowUp' && split) j = Math.max(0, j - 13);
    else if (e.key === 'Home') j = split ? j - (j % 13) : 0;
    else if (e.key === 'End') j = split ? j - (j % 13) + 12 : cells.length - 1;
    else return;
    e.preventDefault();
    setFocusIdx(j);
    setActive(j);
    refs.current[j]?.focus();
  };

  const shown = active != null ? cells[active] : null;
  const shownEq = shown ? finite(shown.equity) : null;
  const markerPct = equityBefore != null ? Math.max(0, Math.min(1, equityBefore)) * 100 : null;
  const eqH = split ? 36 : 56;

  return (
    <Section
      title={title}
      sub={`keep ${coreLabel(game, keep, k)} · ${live} live cards`}
      tags={<span className={partsCss.tag}>{tag}</span>}
      testId="catch-map"
    >
      <div
        className={s.strip}
        style={{ gridTemplateColumns: `${split ? '20px ' : ''}repeat(${cols}, minmax(0, 1fr))`, ['--eq-h' as string]: `${eqH}px` }}
        role="grid" aria-label={`${title}: one cell per ${split ? 'card' : 'rank'} you can catch`} data-roving="" onKeyDown={onKey}
        onMouseLeave={() => setActive(null)}
      >
        {cells.map((c, i) => {
          const rowStart = split && i % 13 === 0;
          const eq = finite(c.equity);
          const delta = eq != null && equityBefore != null ? eq - equityBefore : 0;
          const color = eq == null ? 'var(--surface-3)' : equityBefore == null ? 'var(--seq-5)' : evColor(delta, 0.35, 'dark', 0.01);
          const tier = c.tier != null ? tierShort(tierLabel(game, c.tier, { [game]: labels })) : '—';
          const nLive = c.suit == null ? liveSuits(c.rank, hand, dead).length : null;
          return (
            <FragmentRow key={i} label={rowStart && c.suit != null ? SUIT_GLYPH[SUIT_CHARS[c.suit]] : null} suit={c.suit}>
              <button
                ref={(el) => { refs.current[i] = el; }}
                type="button" role="gridcell" className={s.cell} tabIndex={i === focusIdx ? 0 : -1}
                data-blocked={c.blocked ? '' : undefined} data-active={active === i ? '' : undefined}
                onMouseEnter={() => setActive(i)} onFocus={() => { setFocusIdx(i); setActive(i); }}
                aria-label={`${rankChar(c.rank)}${c.suit != null ? SUIT_GLYPH[SUIT_CHARS[c.suit]] : ''}: ${c.tier != null ? tierLabel(game, c.tier, { [game]: labels }) : 'no live card'}, equity ${pct(eq, 0)}${c.blocked ? ', held or dead' : ''}${nLive != null ? `, ${nLive} live` : ''}`}
                data-test="catch-cell"
              >
                <span className={s.eqTrack}>
                  {eq != null && <span className={s.eqBar} style={{ height: `${eq * 100}%`, background: color }} />}
                  {markerPct != null && <span className={s.marker} style={{ bottom: `${markerPct}%` }} />}
                </span>
                <span className={s.rank} style={c.suit != null ? { color: `var(--suit-${SUIT_CHARS[c.suit]})` } : undefined}>{rankChar(c.rank)}</span>
                <span className={s.tier} data-split={split ? '' : undefined} title={tier}>{tier}</span>
                <MiniMix mix={c.mix} actions={actions} />
                <span className={s.eqv}>{pct0(eq)}</span>
              </button>
            </FragmentRow>
          );
        })}
      </div>

      <div className={s.detail} aria-live="polite" data-test="catch-detail">
        {shown ? (
          <>
            <span><strong>Catch {rankChar(shown.rank)}{shown.suit != null ? SUIT_GLYPH[SUIT_CHARS[shown.suit]] : ''}</strong>
              {' '}<span className={s.mono}>({pct(catchProb(shown, hand, dead), 1)})</span></span>
            <span>→ <strong>{shown.tier != null ? tierLabel(game, shown.tier, { [game]: labels }) : 'no live card'}</strong>{shown.blocked ? ' · held / dead rank' : ''}</span>
            <span>equity <strong className={s.mono}>{pct(shownEq, 0)}</strong>
              {shownEq != null && equityBefore != null && <span className={s.mono}> ({shownEq >= equityBefore ? '+' : '−'}{Math.abs(Math.round((shownEq - equityBefore) * 100))} vs pat)</span>}</span>
            {actions && (shown.mix ? (
              <span className={s.acts}>
                {actions.map((a, ai) => (shown.mix![ai] ?? 0) >= 0.005 && (
                  <span key={a.key} className={s.act}><span className={s.actSw} style={{ background: actionFill(a).color }} />{a.short} {pct(shown.mix![ai], 0)}</span>
                ))}
              </span>
            ) : <span>mix — (off-path or not in range)</span>)}
          </>
        ) : (
          <span>Hover or focus a card to see the tier it makes, the solver’s next action for that tier and the model equity.</span>
        )}
      </div>

      <div className={s.markerLegend}>
        {equityBefore != null && <span><span className={s.dash} />before the draw{beforeLabel ? ` (${beforeLabel})` : ''}: <b>{pct(equityBefore, 0)}</b></span>}
        <span><span className={`${s.sw} ${s.swHatch}`} />held or dead {split ? 'card' : 'rank'}</span>
        {mixCaption && <span>mix = {mixCaption}</span>}
        {equityBasis && <span>equity vs {equityBasis}</span>}
      </div>
      <div className={s.summary}>
        <span>Expected equity after the draw <b>{pct(sum.expected, 0)}</b></span>
        {sum.pBetter != null && <span>Improves on <b>{pct(sum.pBetter, 0)}</b> of catches</span>}
      </div>
    </Section>
  );
}

/** A NaN equity (a card that cannot be caught) reads as no equity. */
function finite(v: number | null | undefined): number | null {
  return v != null && Number.isFinite(v) ? v : null;
}

function FragmentRow({ label, suit, children }: { label: string | null; suit: number | null; children: ReactNode }) {
  return (
    <>
      {label != null && <span className={s.suitLabel} style={{ color: `var(--suit-${SUIT_CHARS[suit ?? 0]})` }} aria-hidden>{label}</span>}
      {children}
    </>
  );
}

/** Tiny stacked mix bar of a cell (solver mix of the tier row). */
function MiniMix({ mix, actions }: { mix: number[] | null; actions: CatchMapProps['actions'] }) {
  if (!mix || !actions) return <span className={s.mix} data-none="" aria-hidden />;
  return (
    <span className={s.mix} aria-hidden>
      {actions.map((a, i) => ((mix[i] ?? 0) > 0.002 ? <span key={a.key} style={{ width: `${(mix[i] ?? 0) * 100}%`, background: actionFill(a).color }} /> : null))}
    </span>
  );
}
