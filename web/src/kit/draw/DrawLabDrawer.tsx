// Draw Lab drawer (SPEC §2.5.8; `D` with an exact hand at a draw node): all 32 discard sets grouped by k. Each row shows
// model equity vs the opponent's reach-weighted post range (worker `rankDiscards`, card model) and P(final ≤ target tier)
// (worker `drawOutcomes`); the best set per k is highlighted. The solver's class-level frequency and EV for k sit in a
// visually separate column: the solver decides how many cards; which cards is a Mix Wiz ranking.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardModel, DiscardRank, DrawLabProps } from '@contracts';
import { CardPicker, Chip, Drawer, EmptyState } from '@ds';
import { EstimateTag } from '@kit/honest';
import { AsyncFrame, Caption, SkeletonLines } from './parts/index.tsx';
import { cardId, SUIT_GLYPH, rankChar, rankOf } from './logic/cards.ts';
import { allDiscards, bestIndex, discardKey, drawLabBlocker, type DiscardSet } from './logic/discards.ts';
import { atMost, defaultTarget, orBetter, outcomeHistogram } from './logic/drawMakes.ts';
import { actionIndexOfCount, drawLong, drawShort, drawVar, isDrawNode } from './logic/draws.ts';
import { pct, signedBb } from './logic/format.ts';
import { equityByTier, oppPostAfter } from './logic/studyDraw.ts';
import { useAsync, useDrawSource } from './source.tsx';
import s from './DrawLabDrawer.module.css';

function CardText({ card }: { card: string }) {
  return <span style={{ color: `var(--suit-${card[1]})` }}>{rankChar(rankOf(card))}{SUIT_GLYPH[card[1]]}</span>;
}

interface Row extends DiscardSet { equity: number | null; pAt: number | null }

const hasMass = (r: ArrayLike<number> | null): boolean => {
  if (!r) return false;
  for (let i = 0; i < r.length; i++) if (r[i] > 0) return true;
  return false;
};

/**
 * Draw Lab drawer. It applies only when an exact hand is known at a draw decision (§2.5.8): otherwise it shows an empty
 * state (pick a hand / navigate to a draw node / not available for Badugi) and runs no lookups.
 */
export function DrawLabDrawer(props: DrawLabProps & { dead?: string[] }) {
  const { game, hand, ctx, open, onClose } = props;
  const blocker = drawLabBlocker(game, hand, isDrawNode(ctx.node));
  const bodyRef = useRef<HTMLDivElement>(null);
  // One Drawer for every state. Swapping the empty state for the lab used to remount the dialog, whose initial focus is
  // the Close button, so Enter right after typing a hand into the picker closed the drawer. The picker's text field
  // unmounts once `h=` is written, so focus moves to the drawer body instead of dropping to <body> (where Esc and the
  // Tab trap no longer reach the dialog).
  useEffect(() => {
    const el = bodyRef.current;
    if (!open || !el) return;
    const a = document.activeElement;
    if (!a || a === document.body || !a.isConnected) el.focus({ preventScroll: true });
  }, [open, blocker]);
  const setHand = (cards: string[]) => { if (cards.length === 5) ctx.setQuery({ pinnedHand: cards.join('') }); };
  return (
    <Drawer open={open} side="right" width={560} title="Draw Lab" onClose={onClose}>
      <div ref={bodyRef} className={s.body} data-test="draw-lab" data-empty={blocker ?? undefined} tabIndex={-1} style={{ outline: 'none' }}>
        {blocker === 'badugi' ? (
          <EmptyState icon="info" title="Draw Lab is not available for Badugi" body="No 4-card hand classifier or card model ships for Badugi, so discard sets cannot be ranked. The solver's draw counts are class-level only." />
        ) : blocker === 'no-hand' ? (
          <>
            <EmptyState icon="cards" title="Pick an exact hand first (H)" body="The Draw Lab ranks all 32 discard sets of one exact hand. Pick 5 cards here (or paste one, e.g. 8s5d4c3hKs) to pin it." />
            <HandPick game={game} initial={hand} onHand={setHand} />
          </>
        ) : blocker === 'not-draw' ? (
          <EmptyState icon="info" title="The Draw Lab works at draw decisions" body={`Navigate to a draw node (Pat / D1 / D2 / D3) to rank the discards of ${hand.join(' ')}.`} />
        ) : (
          <DrawLabBody {...props} />
        )}
      </div>
    </Drawer>
  );
}

function HandPick({ game, initial, onHand }: { game: DrawLabProps['game']; initial: readonly string[]; onHand(cards: string[]): void }) {
  const [cards, setCards] = useState<string[]>(() => (initial.length < 5 ? [...initial] : []));
  return <CardPicker value={cards} max={5} game={game} layout="compact" onChange={(c) => { setCards(c); onHand(c); }} />;
}

function DrawLabBody({ game, hand, ctx, open, dead = [] }: DrawLabProps & { dead?: string[] }) {
  const source = useDrawSource();
  const ids = hand.map(cardId);
  const deadIds = dead.map(cardId);
  const key = `${game}:${hand.join('')}:${dead.join('')}`;
  const node = ctx.node;
  const labels = source.postLabels(game);
  const [target, setTarget] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);

  const cm = useAsync<CardModel>(open && !ctx.adapter.cardModel ? `cm:${game}` : null, () => source.cardModel(game));
  const cardModel = ctx.adapter.cardModel ?? cm.data;
  const nTiers = cardModel?.equity.share.length ?? labels.length;
  const tgt = target ?? defaultTarget(game, nTiers);

  // class of the hand (hand table) → solver row
  const cls = useAsync(open ? `cls:${key}` : null, () => source.classOfHand(game, ids));
  const preRows = ctx.adapter.rowsFor('pre');
  const rowKey = cls.data != null ? preRows[cls.data]?.key ?? null : ctx.q.pinnedRow ?? null;
  const ri = rowKey ? node.rows.findIndex((r) => r.key === rowKey) : -1;

  const oppByK = [0, 1, 2, 3].map((k) => oppPostAfter(ctx.adapter, ctx.derive, ctx.path, node, k));
  const outcomes = useAsync(open ? `out:${key}` : null, () => source.drawOutcomes(game, ids, deadIds));
  // model ranking per k (the opponent's post reach depends on the hero's count at an OOP draw node)
  const ranks = useAsync(open && cardModel ? `rank:${key}:${node.id}` : null, async () => {
    const byK: DiscardRank[][] = [];
    const cache = new Map<Float64Array, DiscardRank[]>();
    for (let k = 0; k <= 3; k++) {
      const opp = oppByK[k];
      if (!opp) { byK.push([]); continue; }
      if (!cache.has(opp)) cache.set(opp, await source.rankDiscards(game, ids, deadIds, opp, cardModel!.equity.share));
      byK.push(cache.get(opp)!);
    }
    return byK;
  });

  const groups = useMemo(() => allDiscards(game, hand), [game, hand]);
  const table: Row[][] = (() => {
    const eqTier = oppByK.map((o) => (cardModel && o ? equityByTier(o, cardModel.equity.share) : null));
    const hist = new Map<string, number[]>();
    outcomes.data?.forEach((o) => {
      const discard = hand.filter((c) => !o.keep.includes(cardId(c)));
      hist.set(discardKey(discard), outcomeHistogram(o.tiers, nTiers));
    });
    return groups.map((g) => g.map((d) => {
      const kk = Math.min(3, d.k);
      const fromWorker = ranks.data?.[kk]?.find((r) => discardKey(r.discard) === d.key);
      const h = hist.get(d.key) ?? null;
      const local = h && eqTier[kk] ? h.reduce((sum, p, t) => sum + p * (eqTier[kk]![t] ?? 0), 0) : null;
      // P(≤ target) needs the exact histogram of this set (drawOutcomes covers k ≤ 3); the worker's own pAtMost uses a
      // fixed target, not the chip chosen here, so 4- and 5-card sets read "—".
      return { ...d, equity: fromWorker?.equity ?? local, pAt: h ? atMost(h, tgt) : null };
    }));
  })();

  const solverFor = (k: number) => {
    const ai = actionIndexOfCount(node, k);
    if (ai < 0 || ri < 0) return null;
    const f = node.strategy[ri]?.[ai] ?? null;
    const ev = node.ev?.[ri]?.[ai] ?? null;
    return { f, ev: ev != null && Number.isFinite(ev) ? ev : null };
  };
  const topK = (() => {
    if (ri < 0) return -1;
    let b = -1; let bv = -1;
    [0, 1, 2, 3].forEach((k) => { const x = solverFor(k)?.f ?? -1; if (x > bv) { bv = x; b = k; } });
    return b;
  })();
  const offPath = !oppByK.some(hasMass);
  const pending = outcomes.status === 'loading' || ranks.status === 'loading';
  const failed = outcomes.status === 'error' && (ranks.status === 'error' || ranks.status === 'idle');

  return (
    <>
      <p className={s.header}>
        <strong>The solver decides how many cards (per class). Which cards is a Mix Wiz card-model ranking: no card removal, no later betting.</strong>
      </p>
      <div className={s.handRow}>
        <span className={s.handCards}>{hand.map((c) => <CardText key={c} card={c} />)}</span>
        <span className={s.cls}>{rowKey ? <>class <b>{node.rows[ri]?.label ?? rowKey}</b></> : cls.status === 'loading' ? 'classifying…' : 'class unknown'}</span>
        <EstimateTag kind="model" detail="Tier-vs-tier showdown share (card_model.equity.share); no card removal, no later betting" />
      </div>
      <div className={s.controls}>
        <span>Target for P(final ≤ target):</span>
        <span className={s.targets} role="radiogroup" aria-label="Target tier">
          {labels.slice(0, Math.min(labels.length, 8)).map((l, t) => (
            <Chip key={t} selected={t === tgt} onClick={() => setTarget(t)}>{l.replace(/\s*\(.*\)$/, '')}</Chip>
          ))}
        </span>
      </div>
      {failed ? (
        <AsyncFrame res={outcomes} errorTitle="Draw Lab unavailable">{() => null}</AsyncFrame>
      ) : pending && !outcomes.data ? <SkeletonLines rows={10} /> : (
        <>
          {offPath && (
            <div className={s.offPath} role="note" data-test="draw-lab-offpath">
              Equity unavailable: the opponent never reaches this line (off-path), so there is no post-draw range to play against.
            </div>
          )}
          <div className={s.cols} aria-hidden>
            <span className={s.colModel}><span>Keep · throw (Mix Wiz model)</span><span style={{ textAlign: 'right' }}>Equity</span><span style={{ textAlign: 'right' }}>≤ target</span></span>
            <span className={s.colSolver}>Solver (class-level)</span>
          </div>
          {table.map((rows, k) => {
            if (k >= 4 && !showAll) return null;
            const best = bestIndex(rows, (r) => r.equity);
            const sol = k <= 3 ? solverFor(k) : null;
            return (
              <div key={k} className={s.group} data-test={`draw-lab-k${k}`}>
                <div className={s.rows} role="table" aria-label={`${drawLong(k)}: ${rows.length} discard sets`}>
                  <div className={s.gTitle}>
                    <span className={s.dot} style={{ background: k <= 3 ? drawVar(k) : 'var(--text-faint)' }} />
                    {k === 0 ? 'Pat' : `Draw ${k}`}<span className={s.gSub}>{rows.length} set{rows.length > 1 ? 's' : ''}</span>
                  </div>
                  {rows.map((r, i) => (
                    <div key={r.key} className={s.row} role="row" data-best={i === best && rows.length > 1 ? '' : undefined}>
                      <span className={s.cards} role="cell">
                        <span className={s.keepCards}>{r.keep.length ? r.keep.map((c) => <CardText key={c} card={c} />) : '—'}</span>
                        {r.discard.length > 0 && <span className={s.throw}>{r.discard.map((c) => rankChar(rankOf(c))).join(' ')}</span>}
                        {i === best && rows.length > 1 && <span className={s.star}>best</span>}
                      </span>
                      <span className={s.metric} role="cell" title="Model equity vs the opponent's reach-weighted post range">
                        <span className={s.metricFill} style={{ width: `${(r.equity ?? 0) * 100}%` }} />
                        <span className={s.metricV}>{pct(r.equity, 1)}</span>
                      </span>
                      <span className={s.metric} role="cell" title={r.pAt == null && k >= 4 ? 'Exact outcomes are enumerated for draws of up to 3 cards' : `P(final ≤ ${labels[tgt] ?? `tier ${tgt}`})`}>
                        <span className={s.metricFill} style={{ width: `${(r.pAt ?? 0) * 100}%`, background: 'var(--draw-1)' }} />
                        <span className={s.metricV}>{pct(r.pAt, 0)}</span>
                      </span>
                    </div>
                  ))}
                </div>
                <div className={s.solver} aria-label={`Solver for ${drawShort(k)}`}>
                  {sol ? (
                    <>
                      {k === topK && <span className={s.solverTop}>solver’s choice</span>}
                      <span className={s.solverF}>{drawShort(k)} {pct(sol.f, 1)}</span>
                      <span className={s.solverEv}>EV {sol.ev == null ? '—' : `${signedBb(sol.ev)} bb`}</span>
                    </>
                  ) : <span className={s.solverNa}>{k > 3 ? 'Not an action in this abstraction (draws are Pat…D3).' : ri < 0 ? 'Class not resolved yet.' : 'Not offered at this node.'}</span>}
                </div>
              </div>
            );
          })}
          <button type="button" className={s.toggle} onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
            {showAll ? 'Hide 4- and 5-card draws' : 'Show 4- and 5-card draws (6 more sets)'}
          </button>
          <Caption>
            Equity: tier-vs-tier showdown share against the opponent’s post-draw reach{node.actor ? ` at this ${node.actor.label} decision` : ''}. ≤ target: {orBetter(labels[tgt] ?? `tier ${tgt}`)}.
            {' '}The solver column is the class-level strategy for the hand’s class: every hand in the class plays this mix.
          </Caption>
        </>
      )}
    </>
  );
}
