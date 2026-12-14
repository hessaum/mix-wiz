// Card Matrix (SPEC §2.3.7; WP3): top card × second card (game rank order, lower triangle). Each cell is the
// composition-weighted mix of the classes holding that top pair (worker `cardMatrix` over the `.bin` table). Clicking a
// cell locks it ("8-6 ✕") and drills into a 3rd × 4th-card matrix of hands with that top pair (worker `classify` on
// canonical offsuit hands); a second lock lists the exact hands with class and tier. Arrow keys move inside each grid.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { StudyCtx } from '@contracts';
import { Chip, EmptyState } from '@ds';
import { EstimateTag } from '@kit/honest';
import { aceLow, cardGroups, gameRankOrder, groupMix, LOWBALL_CARD_GAMES, NAT_RANKS, rankLabel } from '../read/lib/cardGroups.ts';
import { fmtPct, fmtPctSmart, argmaxAction } from '../read/lib/model.ts';
import { preByteToClass } from '../read/lib/hand.ts';
import { isPendingImpl, useAsync, useReadSources } from '../read/lib/sources.tsx';
import { useFills } from '../read/ui/fills.ts';
import { MiniHand } from '../read/ui/MiniHand.tsx';
import s from './CardMatrix.module.css';

export interface CardMatrixProps { ctx: StudyCtx; onPinHand?(cards: string[]): void }

const OFF_SUITS = ['c', 'd', 'h', 's', 'c'];
/** Canonical offsuit hand from natural rank indices (high first). */
function handOf(ranks: number[]): string[] { return ranks.map((r, i) => `${NAT_RANKS[r]}${OFF_SUITS[i]}`); }
function idOf(card: string): number { return NAT_RANKS.indexOf(card[0]) * 4 + 'cdhs'.indexOf(card[1]); }

export function CardMatrix({ ctx, onPinHand }: CardMatrixProps) {
  const src = useReadSources();
  const game = ctx.sol.game;
  const node = ctx.node;
  const fills = useFills(node.actions);
  const supported = LOWBALL_CARD_GAMES.includes(game) && node.rows[0]?.space === 'pre';
  const order = useMemo(() => gameRankOrder(game), [game]);
  const [lock1, setLock1] = useState<[number, number] | null>(null);
  const [lock2, setLock2] = useState<[number, number] | null>(null);
  const reach = ctx.reachHero && ctx.reachHero.length === node.rows.length ? ctx.reachHero : null;
  const on = node.rowStatus.map((x) => x === 'on');

  const cm = useAsync(supported ? `cardMatrix:${game}` : null, () => src.worker({ t: 'cardMatrix', game }));
  const level1 = useMemo(() => {
    const d = cm.data ?? cm.prev;
    if (!d) return null;
    const groups = cardGroups(game, d, node.rows.length, 'top2');
    const map = new Map<string, { mix: number[]; reach: number }>();
    for (const g of groups) map.set(`${g.ranks[0]}:${g.ranks[1]}`, groupMix(g, reach, node.strategy, on, node.actions.length));
    return map;
  }, [cm.data, cm.prev, game, node, reach]); // eslint-disable-line react-hooks/exhaustive-deps

  // Level 2/3 hands: remaining three ranks strictly below the locked second card (game order), distinct ranks.
  const below = (r: number) => order.slice(0, order.indexOf(r));
  const l2Hands = useMemo(() => {
    if (!lock1) return [];
    const rest = below(lock1[1]);
    const out: number[][] = [];
    for (let a = rest.length - 1; a >= 0; a--) for (let b = a - 1; b >= 0; b--) for (let c = b - 1; c >= 0; c--) out.push([lock1[0], lock1[1], rest[a], rest[b], rest[c]]);
    return out;
  }, [lock1]); // eslint-disable-line react-hooks/exhaustive-deps
  const cls = useAsync(lock1 ? `classify:${game}:${lock1.join('-')}` : null, async () => {
    const ids = new Uint8Array(l2Hands.length * 5);
    l2Hands.forEach((h, i) => handOf(h).forEach((c, j) => { ids[i * 5 + j] = idOf(c); }));
    return src.worker({ t: 'classify', game, hands: ids });
  });

  const l2 = useMemo(() => {
    const d = cls.data;
    if (!d) return null;
    type Entry = { mix: number[]; n: number; hands: { cards: string[]; cls: number; tier: number }[] };
    const map = new Map<string, Entry>();
    l2Hands.forEach((h, i) => {
      const k = `${h[2]}:${h[3]}`;
      const c = d.pre[i];
      const e: Entry = map.get(k) ?? { mix: new Array<number>(node.actions.length).fill(0), n: 0, hands: [] };
      const ci = preByteToClass(game, c);
      if (on[ci]) { node.actions.forEach((_, a) => { e.mix[a] += node.strategy[ci]?.[a] ?? 0; }); e.n++; }
      e.hands.push({ cards: handOf(h), cls: ci, tier: d.post[i] });
      map.set(k, e);
    });
    for (const e of map.values()) if (e.n > 0) e.mix = e.mix.map((x) => x / e.n);
    return map;
  }, [cls.data, l2Hands, node, game]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!supported) {
    return <EmptyState icon="cards" title="Card Matrix not available" body={game === 'high' || game === 'archie' ? 'No meaningful 2-rank lowball axis for this game.' : node.rows[0]?.space === 'post' ? 'The Card Matrix reads pre-draw classes; post-draw rows are made-hand tiers.' : 'No hand table ships for this game.'} />;
  }

  const status = lock1 ? cls : cm;
  const errorText = status.status === 'error' ? (isPendingImpl(status.error) ? 'Hand composition is not available in this build yet (worker pending).' : `Composition unavailable: ${status.error}`) : null;
  const postRows = ctx.adapter.rowsFor('post');

  return (
    <div className={s.wrap} data-test="card-matrix">
      <div className={s.crumbs}>
        <span className={s.crumbLab}>Card matrix</span>
        {lock1 && <Chip selected onRemove={() => { setLock1(null); setLock2(null); }}>{rankLabel(lock1[0])}-{rankLabel(lock1[1])}</Chip>}
        {lock2 && <Chip selected onRemove={() => setLock2(null)}>{rankLabel(lock2[0])}-{rankLabel(lock2[1])}</Chip>}
        <EstimateTag kind="approx" detail="Derived: exact-hand composition × class strategy" />
      </div>
      {errorText ? <p className={s.note}>{errorText}</p> : status.status === 'loading' && !status.prev ? <p className={s.note} role="status">Reading the hand table…</p> : null}

      {!lock1 && level1 && (
        <RankGrid
          label="Top card × second card"
          ranks={order}
          rowTitle="Top card"
          colTitle="Second card"
          cell={(hi, lo) => level1.get(`${hi}:${lo}`) ?? null}
          fills={fills}
          actions={node.actions}
          onPick={(hi, lo) => setLock1([hi, lo])}
        />
      )}
      {lock1 && !lock2 && l2 && (
        <RankGrid
          label={`Third × fourth card under ${rankLabel(lock1[0])}-${rankLabel(lock1[1])}`}
          ranks={below(lock1[1])}
          rowTitle="Third card"
          colTitle="Fourth card"
          cell={(a, b) => { const e = l2.get(`${a}:${b}`); return e ? { mix: e.mix, reach: e.n } : null; }}
          fills={fills}
          actions={node.actions}
          onPick={(a, b) => setLock2([a, b])}
        />
      )}
      {lock1 && lock2 && l2 && (
        <ul className={s.list} aria-label="Exact hands">
          {(l2.get(`${lock2[0]}:${lock2[1]}`)?.hands ?? []).map((h) => {
            const row = node.rows[h.cls];
            const strat = node.strategy[h.cls] ?? [];
            const top = argmaxAction(strat);
            return (
              <li key={h.cards.join('')}>
                <button type="button" className={s.handBtn} onClick={() => onPinHand?.(h.cards)} title="Pin this hand">
                  <MiniHand cards={h.cards} />
                  <span className={s.cls}>{row?.label ?? '—'}</span>
                  <span className={s.tier}>{postRows[h.tier]?.label ?? ''}</span>
                  <span className={s.act}><span className={s.sw} style={{ background: fills[top]?.color }} />{node.actions[top]?.short} {fmtPctSmart(strat[top] ?? 0)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className={s.note}>Derived: exact-hand composition × class strategy. The solver strategy is class-level. Fainter cells hold less of the range.{aceLow(game) ? ' Aces play low.' : ''}</p>
    </div>
  );
}

interface GridProps {
  label: string;
  ranks: number[];
  rowTitle: string;
  colTitle: string;
  cell(a: number, b: number): { mix: number[]; reach: number } | null;
  fills: ReturnType<typeof useFills>;
  actions: StudyCtx['node']['actions'];
  onPick(a: number, b: number): void;
}

function RankGrid({ label, ranks, rowTitle, colTitle, cell, fills, actions, onPick }: GridProps) {
  const ref = useRef<HTMLDivElement>(null);
  const n = ranks.length;
  const cells: { r: number; c: number; v: { mix: number[]; reach: number } | null }[] = [];
  for (let r = 1; r < n; r++) for (let c = 0; c < r; c++) cells.push({ r, c, v: cell(ranks[r], ranks[c]) });
  const maxReach = Math.max(1e-12, ...cells.map((x) => x.v?.reach ?? 0));
  const [focus, setFocus] = useState<string>(cells.find((x) => x.v)?.r + ':' + cells.find((x) => x.v)?.c);
  const onKey = (e: KeyboardEvent) => {
    const [r, c] = focus.split(':').map(Number);
    let nr = r, nc = c;
    if (e.key === 'ArrowUp') nr--; else if (e.key === 'ArrowDown') nr++; else if (e.key === 'ArrowLeft') nc--; else if (e.key === 'ArrowRight') nc++;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(ranks[r], ranks[c]); return; } else return;
    if (e.shiftKey) return;
    e.preventDefault();
    if (nr < 1 || nr >= n || nc < 0 || nc >= nr) return;
    const k = `${nr}:${nc}`;
    setFocus(k);
    ref.current?.querySelector<HTMLElement>(`[data-rc="${k}"]`)?.focus();
  };
  return (
    <div className={s.gridWrap}>
      <div className={s.axisTop}>{colTitle} →</div>
      <div ref={ref} className={s.grid} role="grid" aria-label={label} data-roving="" onKeyDown={onKey} style={{ gridTemplateColumns: `28px repeat(${Math.max(1, n - 1)}, minmax(0, 1fr))` }}>
        <span />
        {ranks.slice(0, n - 1).map((r) => <span key={r} className={s.head}>{rankLabel(r)}</span>)}
        {Array.from({ length: n - 1 }, (_, i) => i + 1).map((r) => (
          <div key={r} role="row" className={s.row} style={{ gridColumn: '1 / -1', gridTemplateColumns: 'subgrid' }}>
            <span className={s.head} role="rowheader">{rankLabel(ranks[r])}</span>
            {Array.from({ length: n - 1 }, (_, c) => {
              if (c >= r) return <span key={c} className={s.blank} />;
              const v = cell(ranks[r], ranks[c]);
              const k = `${r}:${c}`;
              if (!v || v.reach <= 0) return <span key={c} className={s.empty} role="gridcell" aria-label={`${rankLabel(ranks[r])}-${rankLabel(ranks[c])}: no hands in range`} />;
              const share = v.reach / maxReach;
              return (
                <button
                  key={c}
                  type="button"
                  role="gridcell"
                  className={s.cell}
                  data-rc={k}
                  tabIndex={focus === k ? 0 : -1}
                  aria-label={`${rankLabel(ranks[r])}-${rankLabel(ranks[c])}: ${actions.map((a, ai) => `${a.short} ${fmtPctSmart(v.mix[ai] ?? 0)}`).join(', ')}`}
                  title={`${rankLabel(ranks[r])}-${rankLabel(ranks[c])} · reach ${fmtPct(v.reach, 3)}\n${actions.map((a, ai) => `${a.label} ${fmtPctSmart(v.mix[ai] ?? 0)}`).join('\n')}`}
                  onFocus={() => setFocus(k)}
                  onClick={() => onPick(ranks[r], ranks[c])}
                >
                  <span className={s.fill} style={{ opacity: 0.55 + 0.45 * Math.sqrt(share) }}>
                    {actions.map((a, ai) => (v.mix[ai] ?? 0) > 0 && <span key={a.key} style={{ flexGrow: v.mix[ai], background: fills[ai].color }} />)}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className={s.axisSide}>↓ {rowTitle}</div>
    </div>
  );
}
