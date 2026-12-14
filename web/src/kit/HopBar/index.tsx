// HopBar (SPEC §2.2.2): Depth ‹50 [100] 150 200› · [Cash|MTT] · [Full|Pre] (hu) · Game ‹A-5 · 2-7 · High›.
// ↑/↓ hop depth (nearest available, line kept), Shift+F format, Shift+S source; game hops go through the router
// (snapping explains any change). Unavailable options stay visible, disabled with the reason. Owner: WP2.
import type { HopBarProps, SolutionId } from '@contracts';
import { Icon, Kbd } from '@ds';
import { FMT_LABEL, gameLabel } from '@domain';
import { FULL_REASON, depthsOf, fmtReason, gameNeighbours, hasFull, hopFormat, hopSource, withDepth } from './hop.ts';
import s from './HopBar.module.css';

export function HopBar({ sol, catalog, onHop, compact }: HopBarProps) {
  const loaded = catalog.loaded(sol.family);
  const depths = loaded ? [...new Set([...depthsOf(catalog, sol), sol.depth])].sort((a, b) => a - b) : [sol.depth];
  const i = depths.indexOf(sol.depth);
  const fmts = loaded ? catalog.fmts(sol.family, sol.game, sol.seats) : [sol.fmt];
  const full = loaded ? hasFull(catalog, sol) : sol.src === 'full';
  const { prev, next } = gameNeighbours(catalog, sol);
  const hop = (n: SolutionId | null) => { if (n) onHop(n); };
  const fullAt = (d: number) => sol.family === 'hu' && loaded && catalog.has({ ...sol, depth: d, src: 'full' });

  return (
    <div className={s.bar} data-compact={compact ? '' : undefined} data-test="hop-bar">
      <div className={s.group} role="group" aria-label="Depth">
        <span className={s.label}>Depth</span>
        <button type="button" className={s.arrow} aria-label="Shallower" disabled={i <= 0} onClick={() => hop(i > 0 ? withDepth(catalog, sol, depths[i - 1]) : null)}>
          <Icon name="chevron-left" size={16} />
        </button>
        <div className={s.depths}>
          {depths.map((d) => (
            <button
              key={d}
              type="button"
              className={s.depth}
              aria-pressed={d === sol.depth}
              data-test={`depth-${d}`}
              title={`${FMT_LABEL[sol.fmt]} ${d}bb${fullAt(d) ? ' · full-hand tree' : ''}`}
              onClick={() => { if (d !== sol.depth) onHop(withDepth(catalog, sol, d)); }}
            >
              {d}
              {fullAt(d) && <span className={s.fullDot} aria-hidden />}
            </button>
          ))}
        </div>
        <button type="button" className={s.arrow} aria-label="Deeper" disabled={i < 0 || i >= depths.length - 1} onClick={() => hop(i >= 0 && i < depths.length - 1 ? withDepth(catalog, sol, depths[i + 1]) : null)}>
          <Icon name="chevron-right" size={16} />
        </button>
        {!compact && <Kbd keys={['ArrowUp']} />}
      </div>

      <div className={s.seg} role="group" aria-label="Format">
        {(['cash', 'mtt'] as const).map((f) => {
          const ok = fmts.includes(f) || f === sol.fmt;
          return (
            <button
              key={f}
              type="button"
              aria-pressed={sol.fmt === f}
              aria-disabled={!ok || undefined}
              title={ok ? `${FMT_LABEL[f]} (Shift+F)` : fmtReason(sol, f)}
              data-test={`fmt-${f}`}
              onClick={() => { if (ok && f !== sol.fmt) hop(hopFormat(catalog, sol, f)); }}
            >
              {FMT_LABEL[f]}
            </button>
          );
        })}
      </div>

      {sol.family === 'hu' && (
        <div className={s.seg} role="group" aria-label="Source">
          <button
            type="button"
            aria-pressed={sol.src === 'full'}
            aria-disabled={!full || undefined}
            title={full ? 'Full-hand tree: pre-draw → draw → post-draw, 200,000 it (Shift+S)' : FULL_REASON}
            data-test="src-full"
            onClick={() => { if (full) hop(hopSource(catalog, sol, 'full')); }}
          >
            Full
          </button>
          <button
            type="button"
            aria-pressed={sol.src === 'pre'}
            title="Preflop + draw solve (RangeFile), 60,000 it (Shift+S)"
            data-test="src-pre"
            onClick={() => hop(hopSource(catalog, sol, 'pre'))}
          >
            Pre
          </button>
        </div>
      )}

      {(prev || next) && (
        <div className={s.group} role="group" aria-label="Game">
          <span className={s.label}>Game</span>
          <div className={s.games}>
            {prev && (
              <button type="button" className={s.gameSide} onClick={() => onHop({ ...sol, game: prev })} title={`${gameLabel(prev)} (Alt+↑)`}>
                <Icon name="chevron-left" size={16} />{gameLabel(prev)}
              </button>
            )}
            <span className={s.gameCur}>{gameLabel(sol.game)}</span>
            {next && (
              <button type="button" className={s.gameSide} onClick={() => onHop({ ...sol, game: next })} title={`${gameLabel(next)} (Alt+↓)`}>
                {gameLabel(next)}<Icon name="chevron-right" size={16} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
