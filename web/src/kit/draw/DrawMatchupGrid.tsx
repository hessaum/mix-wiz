// DrawMatchupGrid (SPEC §2.2.3, §4.5.7): OOP draw k (rows) × IP draw m (columns) at one draw round.
// Cell = joint probability P(OOP draws k) × P(IP draws m | k) · OOP node EV · OOP bet % at the first post-draw node.
// Cells whose node is off-path (class B) or whose probability is 0 show "never occurs" and are not targets.
// Keyboard: roving focus (arrows, Home/End), Enter or Space opens the first post-draw node.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { DrawMatchupGridProps } from '@contracts';
import { Icon, inkFor, seqColor } from '@ds';
import { EstimateTag } from '@kit/honest';
import { drawShort, drawVar } from './logic/draws.ts';
import { pct, signedBb } from './logic/format.ts';
import { buildMatchup, initialFocus, moveFocus, type MatchupCell, type MatchupGridModel } from './logic/matchup.ts';
import s from './DrawMatchupGrid.module.css';

function safeModel(props: DrawMatchupGridProps): MatchupGridModel | { error: string } {
  try {
    const entries = props.derive.matchup(props.oopDrawNodeId);
    return buildMatchup(props.adapter, props.oopDrawNodeId, entries);
  } catch (e) {
    return { error: e instanceof Error && /NotImplemented/.test(e.message) ? 'The matchup computation is not available in this build yet.' : String(e) };
  }
}

function neverReason(c: MatchupCell, oop: string, ip: string): string {
  if (c.p == null) return 'This combination is not in the tree.';
  if (c.offPath && c.offPath !== 'on') return `Never occurs in equilibrium: off-path line (class ${c.offPath}).`;
  return `Never occurs in equilibrium: ${c.k === 0 ? `${oop} never stands pat` : `${oop} never draws ${c.k}`} or ${c.m === 0 ? `${ip} never stands pat` : `${ip} never draws ${c.m}`} here.`;
}

export function DrawMatchupGrid(props: DrawMatchupGridProps & { current?: { k: number; m: number } | null; caption?: boolean }) {
  const { onOpen, current = null, caption = true } = props;
  const model = useMemo(() => safeModel(props), [props.adapter, props.derive, props.oopDrawNodeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = !('error' in model);
  const [focus, setFocus] = useState<[number, number] | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (!ok) {
    return <div className={s.wrap} data-test="matchup-grid"><p className={s.caption}>{model.error}</p></div>;
  }
  const { cells, oopLabel, ipLabel, rowP, colP } = model;
  const pos = focus ?? initialFocus(model);
  const maxP = Math.max(0.0001, ...cells.flat().map((c) => (c.never ? 0 : c.p ?? 0)));
  const open = (c: MatchupCell) => { if (!c.never && c.tokens) onOpen(c.tokens); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const c = cells[pos[0]]?.[pos[1]];
      if (c) { e.preventDefault(); open(c); }
      return;
    }
    if (e.shiftKey || e.altKey) return;
    const next = moveFocus(pos, e.key);
    if (next === pos) return;
    e.preventDefault();
    setFocus(next);
    refs.current[next[0] * 4 + next[1]]?.focus();
  };

  return (
    <div className={s.wrap} data-test="matchup-grid">
      <div className={s.grid} role="grid" aria-label={`Draw matchup: ${oopLabel} draw by ${ipLabel} draw`} data-roving="" onKeyDown={onKey}>
        <div role="row" style={{ display: 'contents' }}>
          <div className={s.corner} role="columnheader">{oopLabel} ↓ · {ipLabel} →</div>
          {[0, 1, 2, 3].map((m) => (
            <div key={m} className={s.colHead} role="columnheader">
              <span className={s.headLabel}><span className={s.dot} style={{ background: drawVar(m) }} />{ipLabel} {drawShort(m)}</span>
              <span className={s.headP}>{pct(colP[m])}</span>
            </div>
          ))}
          <div className={`${s.margin} ${s.marginHead}`} role="columnheader">{oopLabel} total</div>
        </div>
        {cells.map((row, k) => (
          <div key={k} role="row" style={{ display: 'contents' }}>
            <div className={s.rowHead} role="rowheader">
              <span className={s.headLabel}><span className={s.dot} style={{ background: drawVar(k) }} />{oopLabel} {drawShort(k)}</span>
            </div>
            {row.map((c, m) => {
              const idx = k * 4 + m;
              const tab = pos[0] === k && pos[1] === m ? 0 : -1;
              const isCur = current != null && current.k === k && current.m === m;
              if (c.never) {
                return (
                  <button
                    key={m} ref={(el) => { refs.current[idx] = el; }} type="button" role="gridcell" tabIndex={tab}
                    className={s.cell} data-never="" aria-disabled="true" data-current={isCur ? '' : undefined}
                    title={neverReason(c, oopLabel, ipLabel)} aria-label={`${oopLabel} ${drawShort(k)}, ${ipLabel} ${drawShort(m)}: never occurs`}
                    onFocus={() => setFocus([k, m])} data-test={`matchup-${k}-${m}`}
                  >
                    <span className={s.never}>░ never<span className={s.neverLong}> occurs</span></span>
                    {c.p != null && <span className={s.neverSub}>{pct(c.p)}</span>}
                  </button>
                );
              }
              const t = (c.p ?? 0) / maxP;
              const bg = seqColor(0.15 + 0.8 * t);
              return (
                <button
                  key={m} ref={(el) => { refs.current[idx] = el; }} type="button" role="gridcell" tabIndex={tab}
                  className={s.cell} style={{ background: bg, color: inkFor(bg) }} data-current={isCur ? '' : undefined}
                  aria-label={`${oopLabel} ${drawShort(k)}, ${ipLabel} ${drawShort(m)}: ${pct(c.p)}; ${oopLabel} EV ${signedBb(c.oopEv)} bb; bet ${pct(c.oopBet, 0)}. Enter opens the node.`}
                  onClick={() => open(c)} onFocus={() => setFocus([k, m])} data-test={`matchup-${k}-${m}`}
                >
                  <span className={s.p}>{pct(c.p)}</span>
                  <span className={s.meta}>
                    <span>EV {signedBb(c.oopEv)}</span>
                    <span>bet {pct(c.oopBet, 0)}</span>
                  </span>
                  <span className={s.open} aria-hidden><Icon name="chevron-right" size={16} /></span>
                </button>
              );
            })}
            <div className={s.margin} role="gridcell">{pct(rowP[k])}</div>
          </div>
        ))}
      </div>
      {caption && (
        <div className={s.foot}>
          <p className={s.caption}>
            cell = joint reach (model) · {oopLabel} node EV · {oopLabel} bet % at the first post-draw node; ⏎ opens it
            <span className={s.captionSub}> · joint reach = P({oopLabel} draws k) × P({ipLabel} draws m | k) · ░ never occurs: not a target</span>
          </p>
          <EstimateTag kind="model" detail="Post-draw reach from the card model (draw-outcome table); ignores card removal" />
        </div>
      )}
    </div>
  );
}
