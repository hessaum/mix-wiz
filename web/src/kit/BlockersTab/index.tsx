// Blockers (SPEC §2.3.7; WP3): how holding a card changes the opponent's range and next decision on the displayed line.
// Rows: ranks in the game's order (rank × suit for badeucy / badacey), plus a top "Your hand" row when an exact hand is
// pinned (all 5 cards removed at once). Columns: Δ opponent reach by class group (pp), Δ opponent mix at the next
// opponent decision (pp), and an index. Sorted by |Δ| of the first (leftmost) mix column (or rank order). The next
// decision follows the hero action chosen in the header (default: the single action filter, else Pat at draw nodes,
// else the most frequent action). Worker `blockers`.
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { BlockersTabProps, StudyCtx } from '@contracts';
import { EmptyState, Segmented, Tooltip } from '@ds';
import { EstimateTag } from '@kit/honest';
import { blockerGroups, blockerRows, nextOppNode, type BlockerRow } from '../read/lib/blockers.ts';
import { gameRankOrder, rankLabel } from '../read/lib/cardGroups.ts';
import { cardIdOf, parseHand } from '../read/lib/hand.ts';
import { mixOf } from '../read/lib/model.ts';
import { Menu } from '../read/ui/Menu.tsx';
import { isPendingImpl, useAsync, useReadSources } from '../read/lib/sources.tsx';
import { Swatch } from '../read/ui/StratBar.tsx';
import s from './BlockersTab.module.css';

export interface BlockersTabExtraProps {
  /** mw: choose the opponent seat. */
  onSeat?(seat: number): void;
}

const SUITS = ['c', 'd', 'h', 's'] as const;
const GLYPH = { c: '♣', d: '♦', h: '♥', s: '♠' } as const;
const fmtPp = (x: number) => (Math.abs(x) < 0.05 ? '0.0' : `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`);
/** Compact Index cell text (the full wording is the cell title and the footnote). */
const INDEX_SHORT: Record<BlockerRow['index'], string> = { 'removes value': 'Value', 'removes draws': 'Draws', neutral: '—' };

/**
 * Horizontal overflow of a scroll box (whether more content lies to the right / left), for the edge fades. Returns a
 * callback ref (the box mounts only once rows arrive) and the scroll handler.
 */
function useScrollEdges(): [(el: HTMLDivElement | null) => void, { left: boolean; right: boolean }, () => void] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, [el]);
  useLayoutEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure); // delivers an initial observation, then one per size change
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    return () => ro.disconnect();
  }, [el, measure]);
  return [setEl, edges, measure];
}

export function BlockersTab({ ctx, oppSeat, onPinRank, onSeat }: BlockersTabProps & BlockersTabExtraProps) {
  const src = useReadSources();
  const game = ctx.sol.game;
  const [sort, setSort] = useState<'delta' | 'rank'>('delta');
  const bySuit = game === 'badeucy' || game === 'badacey';
  const hero = ctx.node.actor;
  const oppLabel = ctx.adapter.seats.find((x) => x.idx === oppSeat)?.label ?? `Seat ${oppSeat}`;

  // Hero action the next decision follows: a single action filter wins, then the header choice, then Pat at draw nodes.
  const [viaPick, setViaPick] = useState<{ node: string; key: string } | null>(null);
  const heroActs = ctx.node.actor?.seat !== oppSeat ? ctx.node.actions.filter((a) => a.child.state === 'node') : [];
  const filterAct = ctx.q.actionFilter?.length === 1 ? ctx.q.actionFilter[0] : undefined;
  const picked = viaPick?.node === ctx.node.id ? viaPick.key : undefined;
  const patDefault = ctx.node.kind === 'draw' && heroActs.some((a) => a.key === 'pat') ? 'pat' : undefined;
  const heroAction = filterAct ?? picked ?? patDefault;
  const next = useMemo(
    () => (game === 'badugi' ? null : nextOppNode(ctx.adapter, ctx.derive, ctx.path, ctx.node, oppSeat, heroAction)),
    [ctx.adapter, ctx.derive, ctx.path, ctx.node, oppSeat, heroAction, game],
  );
  const space = next?.node.rows[0]?.space ?? 'pre';
  const oppReach = useMemo(() => {
    if (!next) return null;
    try {
      const r = ctx.derive.reachAlong(next.path, oppSeat);
      const v = space === 'post' ? r.post : r.pre;
      return v && v.length === next.node.rows.length ? { v, model: r.model } : null;
    } catch { return null; }
  }, [next, ctx.derive, oppSeat, space]);
  const handCards = ctx.q.pinnedHand ? parseHand(ctx.q.pinnedHand) : null;
  const heroIds = handCards ? handCards.map((c) => cardIdOf(c) as number) : undefined;

  const heroKey = heroIds?.join('.') ?? '';
  const ranks = gameRankOrder(game);
  const cardLabels = bySuit ? ranks.flatMap((r) => SUITS.map((su) => `${rankLabel(r)}${GLYPH[su]}`)) : ranks.map(rankLabel);
  const [scrollRef, edges, onScroll] = useScrollEdges();
  const res = useAsync(next && oppReach ? `blk:${game}:${space}:${next.node.id}:${oppSeat}:${bySuit}:${heroKey}:${oppReach.v.length}` : null, () =>
    src.worker({ t: 'blockers', game, space, oppReach: Float64Array.from(oppReach!.v), heroCards: heroIds, bySuit }));

  const rows: BlockerRow[] | null = useMemo(() => {
    const out = res.data ?? res.prev;
    if (!out || !next || !oppReach) return null;
    const C = next.node.rows.length;
    const nCards = bySuit ? 52 : 13;
    // worker rows follow natural card ids (rank-major); reorder into the game's rank order for display
    const ordered = new Float64Array((nCards + (heroIds ? 1 : 0)) * C);
    const natIdx = bySuit ? ranks.flatMap((r) => SUITS.map((_, si) => r * 4 + si)) : ranks;
    natIdx.forEach((nat, k) => { for (let c = 0; c < C; c++) ordered[k * C + c] = Number(out[nat * C + c]) || 0; });
    if (heroIds) for (let c = 0; c < C; c++) ordered[nCards * C + c] = Number(out[nCards * C + c]) || 0;
    return blockerRows(next.node, oppReach.v, ordered, cardLabels, !!heroIds);
  }, [res.data, res.prev, next, oppReach, bySuit, heroKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (game === 'badugi') return <EmptyState icon="cards" title="Blockers not available for Badugi" body="No 4-card hand table ships with the data." />;
  const mwSeats = ctx.adapter.seats.length > 2 ? ctx.adapter.seats.filter((x) => x.idx !== hero?.seat && (ctx.node.betting?.active?.[x.idx] ?? true)) : [];
  if (!next) {
    return (
      <div className={s.wrap}>
        {mwSeats.length > 0 && onSeat && <SeatPicker seats={mwSeats} value={oppSeat} onChange={onSeat} />}
        <EmptyState icon="info" title="No later opponent decision on this line" body={`${oppLabel} does not act again after this node on the most frequent line.`} />
      </div>
    );
  }

  const nx = next.node;
  const groups = blockerGroups(nx.rows, oppReach?.v ?? null);
  const mix0 = mixOf(nx, oppReach ? Float64Array.from(oppReach.v) : null);
  // Top 2 actions of the next decision (display order); the leftmost is the sort key.
  const mixCols = nx.actions.map((a, i) => ({ a, i, f: mix0[i] ?? 0 })).sort((x, y) => y.f - x.f).slice(0, 2).sort((x, y) => x.i - y.i);
  const firstCol = mixCols[0] ?? null;
  const body = rows ? [...rows] : [];
  const heroRow = body[0]?.hero ? body.shift() : null;
  if (sort === 'delta' && firstCol) body.sort((x, y) => Math.abs(y.dMix[firstCol.i] ?? 0) - Math.abs(x.dMix[firstCol.i] ?? 0));
  const errText = res.status === 'error' ? (isPendingImpl(res.error) ? 'Blocker effects need the hand-table worker, which is not available in this build yet.' : `Blockers unavailable: ${res.error}`) : null;
  const viaText = next.via.length ? next.via.join(' → ') : 'this node';

  const rowEl = (r: BlockerRow) => {
    const k = Number(r.key.slice(1));
    return (
    <tr key={r.key} data-hero={r.hero ? '' : undefined} data-test={r.hero ? 'blockers-your-hand' : undefined}>
      <th scope="row">
        {r.hero || !onPinRank ? <span className={s.card}>{r.label}</span> : (
          <button type="button" className={s.rankBtn} onClick={() => onPinRank(bySuit ? ranks[Math.floor(k / 4)] + 2 : ranks[k] + 2)} title="Filter to hands holding this rank">{r.label}</button>
        )}
      </th>
      {r.dGroup.map((d, gi) => <td key={gi} data-sign={Math.sign(Math.round(d * 10))}>{fmtPp(d)}</td>)}
      {mixCols.map((c) => <td key={c.a.key} data-sign={Math.sign(Math.round((r.dMix[c.i] ?? 0) * 10))} data-first={c === firstCol ? '' : undefined}>{fmtPp(r.dMix[c.i] ?? 0)}</td>)}
      <td className={s.index} data-index={r.index} title={r.index === 'neutral' ? 'Neutral' : `Holding ${r.label} ${r.index} from ${oppLabel}'s range`}>{INDEX_SHORT[r.index]}</td>
    </tr>
    );
  };

  return (
    <div className={s.wrap} data-test="blockers-tab">
      <header className={s.head}>
        <div className={s.title}>
          <span className={s.kicker}>Blockers</span>
          <span>{hero?.label ?? 'Hero'} holds… vs {oppLabel} at the next {oppLabel} decision</span>
        </div>
        <div className={s.tools}>
          <EstimateTag kind="approx" detail="Card removal applied to class-level ranges; each class's strategy is unchanged." />
          <Segmented size="sm" ariaLabel="Sort blockers" value={sort} onChange={(v) => setSort(v as 'delta' | 'rank')} options={[{ value: 'delta', label: firstCol ? `Sort |Δ ${firstCol.a.short}|` : 'Sort |Δ|' }, { value: 'rank', label: 'Rank order' }]} />
        </div>
      </header>
      <p className={s.sub}>
        Next decision: node {nx.id} ({nx.kind === 'draw' ? 'draw' : nx.street}) after {viaText}
        {oppReach?.model ? <> · <EstimateTag kind="model" /></> : null}
      </p>
      {heroActs.length > 1 && !filterAct && (
        <div className={s.seats}>
          <span className={s.kicker}>After {hero?.label ?? 'hero'}</span>
          <Menu
            value={heroAction ?? ''}
            ariaLabel={`${hero?.label ?? 'Hero'} action before the next ${oppLabel} decision`}
            triggerLabel={heroAction ? undefined : 'Most frequent'}
            onChange={(v) => setViaPick({ node: ctx.node.id, key: v })}
            options={heroActs.map((a) => ({ value: a.key, label: a.label }))}
          />
        </div>
      )}
      {mwSeats.length > 0 && onSeat && <SeatPicker seats={mwSeats} value={oppSeat} onChange={onSeat} />}
      {errText && <p className={s.note}>{errText}</p>}
      {!oppReach && <p className={s.note}>The opponent's reach at the next decision is not available.</p>}
      {res.status === 'loading' && !rows && oppReach && <p className={s.note} role="status">Removing each card from {oppLabel}'s range…</p>}
      {(rows || heroIds) && (
        <div className={s.scrollWrap} data-more-left={edges.left ? '' : undefined} data-more-right={edges.right ? '' : undefined}>
          <div
            ref={scrollRef}
            className={s.scroll}
            onScroll={onScroll}
            tabIndex={edges.left || edges.right ? 0 : undefined}
            role={edges.left || edges.right ? 'region' : undefined}
            aria-label={edges.left || edges.right ? 'Blockers table (scrolls sideways)' : undefined}
            data-test="blockers-scroll"
          >
          <table className={s.table}>
            <thead>
              <tr>
                <th scope="col" rowSpan={2}>{bySuit ? 'Card' : 'Rank'}</th>
                {groups.length > 0 && <th scope="colgroup" colSpan={groups.length} className={s.band} title={`Δ share of ${oppLabel}'s range per row group (pp)`}>Δ {oppLabel} range</th>}
                {mixCols.length > 0 && <th scope="colgroup" colSpan={mixCols.length} className={s.band} title={`Δ ${oppLabel} action frequency at node ${nx.id} (pp)`}>Δ {oppLabel} next</th>}
                <th scope="col" rowSpan={2} title="Removes value / removes draws / neutral">Index</th>
              </tr>
              <tr>
                {groups.map((g) => <th key={g.key} scope="col" title={`Δ share of ${oppLabel}'s range: ${g.label} rows (pp)`}>{g.label}</th>)}
                {mixCols.map((c) => (
                  <th key={c.a.key} scope="col" aria-sort={c === firstCol && sort === 'delta' ? 'descending' : undefined}>
                    <span className={s.colHead} title={`Δ ${oppLabel} ${c.a.label} % at node ${nx.id} (pp)${c === firstCol ? ' · sort key' : ''}`}><Swatch action={c.a} size={8} /> {c.a.short}{c === firstCol && sort === 'delta' ? ' ▼' : ''}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {heroRow ? rowEl(heroRow) : heroIds && (
                <tr data-hero="" data-test="blockers-your-hand">
                  <th scope="row"><span className={s.card}>Your hand</span></th>
                  <td colSpan={groups.length + mixCols.length + 1} className={s.pending}>{errText ? '—' : 'Computing…'}</td>
                </tr>
              )}
              {body.map(rowEl)}
            </tbody>
          </table>
          </div>
        </div>
      )}
      <p className={s.foot}>
        Δ group: change in the share of {oppLabel}'s range per row group (pp). Δ action: change in {oppLabel}'s frequency of that action at node {nx.id} (pp). Index: Value = removes value, Draws = removes draws, — = neutral, from the sign of the {groups.some((g) => g.key === 'made') ? 'made vs draw' : 'strongest-third'} Δ.
      </p>
    </div>
  );
}

function SeatPicker({ seats, value, onChange }: { seats: StudyCtx['adapter']['seats']; value: number; onChange(s: number): void }) {
  return (
    <div className={s.seats}>
      <Tooltip content="Opponent seat whose range the card removal applies to"><span className={s.kicker}>Opponent</span></Tooltip>
      <Segmented size="sm" ariaLabel="Opponent seat" value={String(value)} onChange={(v) => onChange(Number(v))} options={seats.map((x) => ({ value: String(x.idx), label: x.label }))} />
    </div>
  );
}
