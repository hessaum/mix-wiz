// SeatStrip (SPEC §2.4.2): one column per seat in `positions` order. Each column lists every action the seat took on
// the path (not only the latest), its committed chips and remaining live stack, and its per-seat ε certificate
// (`mc_br_by_seat[i]`, rendered through CertificateBadge). Blinds show as posted chips (SB 0.5, BB 1; MTT BB also
// "ante 1.5 (dead)"). The acting seat lists the node's actions with child states (pruned dashed ⌀ with the THR_PRE
// tooltip, closed "→ to the draw", terminal "■ hand over") and the reach-weighted frequency of each (`mixAt`, as in the
// HU strip). `Start here` on a later seat folds every seat in between
// (`@POS`); clicking an earlier action opens that node's alternatives to re-branch. Owner: WP2.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ActionView, Certificate, SeatStripProps } from '@contracts';
import { Popover, actionFill } from '@ds';
import { fmtBb } from '@domain';
import { CertificateBadge } from '@kit/honest';
import { actionTitle, childStateText, fmtFreq } from '../LineStrip/model.ts';
import s from './SeatStrip.module.css';

/** Local extension of the frozen `SeatStripProps`: reach-weighted mix of a node's actions (`mixAlong`). */
export interface SeatStripExtraProps { mixAt?(nodeId: string): number[] }

/** Child-state glyphs of the acting seat's rows: closed (to the draw) and terminal (hand over) are distinct. */
export const STATE_GLYPH = { pruned: '⌀', closed: '→', terminal: '■' } as const;

interface Taken { step: number; nodeId: string; action: ActionView; actionIdx: number }

function seatCert(certs: Certificate[], pos: string, idx: number): Certificate | null {
  return certs.find((c) => c.scope === 'seat' && (c.label === `ε ${pos}` || c.id === `mc_br_by_seat.${idx}` || c.id.endsWith(`:${idx}`))) ?? null;
}

function Swatch({ a }: { a: ActionView }) {
  const f = actionFill({ family: a.family, level: a.level, key: a.key });
  return <span className={s.sw} style={{ background: f.color }} aria-hidden />;
}

/** "Raise to 3bb" → "Raise 3", "Bet to 2.5 (75% pot)" → "Bet 2.5" (blind-vs-blind post-draw), "Call 3", "Fold", "All-in 100". */
function short(a: ActionView, depth: number): string {
  if (a.family === 'fold') return 'Fold';
  if (a.family === 'allin') return `All-in ${fmtBb(a.sizeBb ?? depth)}`;
  if (a.key === 'check') return 'Check';
  if (a.key === 'call') return `Call ${a.sizeBb != null ? fmtBb(a.sizeBb) : ''}`.trim();
  if (a.family === 'aggressive') return `${a.key.startsWith('bet:') ? 'Bet' : 'Raise'} ${a.sizeBb != null ? fmtBb(a.sizeBb) : ''}`.trim();
  return a.label;
}

export function SeatStrip({ adapter, path, current, committed, potBb, onTake, onStartAtSeat, onRoot, compact, mixAt }: SeatStripProps & SeatStripExtraProps) {
  const seats = adapter.seats;
  const depth = adapter.sol.depth;
  const mtt = adapter.sol.fmt === 'mtt';
  const actor = current.actor?.seat ?? null;
  const taken = useMemo(() => {
    const by = new Map<number, Taken[]>();
    path.forEach((st, i) => {
      const n = adapter.node(st.nodeId);
      const a = n?.actions[st.actionIdx];
      if (!n || !a || !n.actor) return;
      const list = by.get(n.actor.seat) ?? [];
      list.push({ step: i, nodeId: st.nodeId, action: a, actionIdx: st.actionIdx });
      by.set(n.actor.seat, list);
    });
    return by;
  }, [path, adapter]);
  const active = current.betting?.active ?? seats.map(() => true);
  const mix = useMemo(() => {
    if (!mixAt || current.kind === 'terminal') return [];
    try { return mixAt(current.id); } catch { return []; }
  }, [mixAt, current]);
  const [menu, setMenu] = useState<{ el: HTMLElement; step: number } | null>(null);
  const menuNode = menu ? adapter.node(path[menu.step]?.nodeId ?? '') : null;
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [focusSeat, setFocusSeat] = useState(actor ?? 0);

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = Math.max(0, Math.min(seats.length - 1, focusSeat + (e.key === 'ArrowRight' ? 1 : -1)));
    setFocusSeat(next);
    refs.current[next]?.focus();
  };

  // keep the acting seat in view (the row scrolls sideways on narrow screens)
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    const el = actor != null ? row?.querySelector<HTMLElement>(`[data-seat-idx="${actor}"]`) : null;
    if (!row || !el) return;
    const left = el.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + el.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, left - (row.clientWidth - el.offsetWidth) / 2);
    }
  }, [actor, current.id]);

  const actorLabel = actor != null ? seats[actor]?.label : null;
  return (
    <div className={s.wrap} data-test="seat-strip" data-compact={compact ? '' : undefined}>
      <div className={s.head}>
        <span className={s.potLine}>Pot <b>{potBb.toFixed(1)}</b>{actorLabel ? <> · <b>{actorLabel}</b> to act</> : current.kind === 'terminal' ? ' · hand over' : ''}</span>
        {mtt && <span className={s.ante}>incl. 1.5bb BB ante (dead)</span>}
        <button type="button" className={s.root} onClick={onRoot}>Root</button>
      </div>
      <div className={s.row} ref={rowRef} data-roving="" onKeyDown={onKey} role="group" aria-label="Seats in table order">
        {seats.map((seat, i) => {
          const isActor = i === actor;
          const list = taken.get(i) ?? [];
          const inv = committed[i] ?? 0;
          const folded = !active[i];
          const cert = seatCert(adapter.certificates, seat.label, i);
          const later = actor != null && !isActor && !folded && list.length === 0 && i > actor;
          const blind = seat.label === 'SB' ? 0.5 : seat.label === 'BB' ? 1 : 0;
          return (
            <div key={i} className={s.seat} data-actor={isActor ? '' : undefined} data-folded={folded ? '' : undefined} data-seat={seat.label} data-seat-idx={i}>
              <div className={s.seatHead}>
                <span
                  className={s.pos}
                  tabIndex={i === focusSeat ? 0 : -1}
                  ref={(el) => { refs.current[i] = el; }}
                  onFocus={() => setFocusSeat(i)}
                >{seat.label}</span>
                {cert && <span className={s.cert}><CertificateBadge cert={cert} compact /></span>}
              </div>
              <div className={s.chips}>
                {blind > 0 && <span className={s.posted}>{fmtBb(blind)} posted</span>}
                {mtt && seat.label === 'BB' && <span className={s.posted}>ante 1.5 (dead)</span>}
                {list.map((t) => (
                  <button
                    key={t.step}
                    type="button"
                    className={s.took}
                    title={`${t.action.label} · click for this node's other actions`}
                    onClick={(e) => setMenu({ el: e.currentTarget, step: t.step })}
                  >
                    <Swatch a={t.action} />{short(t.action, depth)}
                  </button>
                ))}
              </div>
              <div className={s.stack}>
                {inv > 0 && <span className={s.kv}>in <b>{fmtBb(inv)}</b></span>}
                <span className={s.kv}>behind <b>{fmtBb(Math.max(0, depth - inv))}</b></span>
              </div>
              {isActor && current.kind !== 'terminal' && (
                <div className={s.acts}>
                  <span className={s.toAct}>● to act</span>
                  {current.actions.map((a, j) => {
                    const st = a.child.state;
                    const f = mix[j];
                    const has = f != null && Number.isFinite(f);
                    const glyph = st === 'pruned' || st === 'closed' || st === 'terminal' ? STATE_GLYPH[st] : null;
                    return (
                      <button
                        key={`${a.key}:${j}`}
                        type="button"
                        className={s.act}
                        data-state={st}
                        data-action={a.key}
                        aria-disabled={st === 'pruned' || undefined}
                        title={actionTitle(a, 'mw', current.street)}
                        style={{ ['--c' as string]: actionFill({ family: a.family, level: a.level, key: a.key }).color }}
                        onClick={() => onTake(path.length, j)}
                      >
                        <Swatch a={a} />
                        <span className={s.actLab}>{short(a, depth)}</span>
                        <span className={s.glyph} aria-label={glyph ? (st === 'pruned' ? 'pruned' : st === 'closed' ? 'to the draw' : 'hand over') : undefined}>{glyph}</span>
                        <span className={s.freq} data-test="seat-act-freq">{has ? `${fmtFreq(f)}%` : ''}</span>
                        {has && <span className={s.bar} aria-hidden style={{ width: `calc(${Math.max(0, Math.min(1, f))} * (100% - 2 * var(--sp-2)))` }} />}
                      </button>
                    );
                  })}
                  {current.actions.some((a) => a.child.state === 'closed' || a.child.state === 'terminal') && (
                    <span className={s.legend}>{[
                      current.actions.some((a) => a.child.state === 'closed') ? childStateText('closed', 'mw') : null,
                      current.actions.some((a) => a.child.state === 'terminal') ? `${STATE_GLYPH.terminal} hand over` : null,
                    ].filter(Boolean).map((t) => <span key={t} className={s.legendItem}>{t}</span>)}</span>
                  )}
                </div>
              )}
              {later && (
                <button type="button" className={s.start} onClick={() => onStartAtSeat(i)} title={`Every seat before ${seat.label} folds`}>
                  Start here
                </button>
              )}
              {folded && <span className={s.foldTag}>folded</span>}
            </div>
          );
        })}
      </div>
      <Popover anchor={menu?.el ?? null} open={!!menu && !!menuNode} onClose={() => setMenu(null)}>
        <div className={s.menu} role="menu">
          {menuNode?.actions.map((a, j) => (
            <button
              key={`${a.key}:${j}`}
              type="button"
              role="menuitem"
              className={s.menuItem}
              data-state={a.child.state}
              aria-disabled={a.child.state === 'pruned' || undefined}
              title={actionTitle(a, 'mw', menuNode?.street)}
              data-chosen={menu && path[menu.step]?.actionIdx === j ? '' : undefined}
              onClick={() => { const m = menu; setMenu(null); if (m) onTake(m.step, j); }}
            >
              <Swatch a={a} />{a.label}
              {a.child.state === 'pruned' && <span className={s.glyph}>⌀</span>}
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}
