// "What this draw makes" (SPEC §2.5.5; Detail › Hand at draw nodes, when a card model exists).
// Model: per k ∈ {0..3} a histogram over post tiers from card_model.transition.t (deuce: refined buckets weighted by
// pre_prior). Exact hand: an exact enumeration of the C(47, k) replacements of one kept core per k (worker
// `drawOutcomes`), with the hand's tier if pat marked ("now"). The cumulative toggle reads "8-low or better: 38%".
import { useState } from 'react';
import type { DrawMakesProps, GameSlug } from '@contracts';
import { Toggle } from '@ds';
import { EstimateTag } from '@kit/honest';
import { Caption, Section, SkeletonLines } from './parts/index.tsx';
import { cardFromId, cardId, sortForGame } from './logic/cards.ts';
import { atMost, cumulative, defaultTarget, expectedTier, modelHistogram, orBetter, outcomeHistogram } from './logic/drawMakes.ts';
import { drawShort, drawVar } from './logic/draws.ts';
import { pct } from './logic/format.ts';
import { coreLabel } from './logic/keptCores.ts';
import { tierShort } from './logic/labels.ts';
import { useAsync, useDrawSource, type DrawOutcome } from './source.tsx';
import s from './DrawMakes.module.css';

export interface DrawMakesExtra {
  /** Pre-space row keys in class order (from the adapter); loaded from the game's RangeFile when absent. */
  classes?: string[] | null;
  dead?: string[];
  /** Highlights one draw count (e.g. the selected kept core's k or the solver's top action). */
  activeK?: number | null;
  /**
   * Default kept core per k (card ids), e.g. the best set of the Draw Lab ranking, so every panel opens on the same core.
   * Without it (or when it does not match an option) the core with the best expected tier is used.
   */
  preferKeep?: Partial<Record<number, readonly number[]>> | null;
}

interface Column { k: number; hist: number[] | null; keepLabel: string | null; options: { label: string; idx: number }[]; chosen: number }

export function DrawMakes(props: DrawMakesProps & DrawMakesExtra) {
  const { game, rowKey, cardModel, hand, cumulative: cum, onCumulative, dead = [], activeK = null, preferKeep = null } = props;
  const source = useDrawSource();
  const labels = source.postLabels(game);
  const nTiers = cardModel.transition.t[0]?.[0]?.length ?? labels.length;
  const [target, setTarget] = useState<number | null>(null);
  const tgt = target ?? defaultTarget(game, nTiers);
  const [keepChoice, setKeepChoice] = useState<Record<number, number>>({});

  const classesRes = useAsync(props.classes ? null : `classes:${game}`, () => source.preClasses(game).then((c) => c.map((x) => x.slug)));
  const classes = props.classes ?? classesRes.data;
  const classIdx = classes ? classes.indexOf(rowKey) : -1;

  const exact = !!hand && hand.length === 5;
  const ids = exact ? hand!.map(cardId) : [];
  const deadIds = dead.map(cardId);
  const exactKey = exact ? `${game}:${hand!.join('')}:${dead.join('')}` : null;
  const outcomes = useAsync(exactKey, () => source.drawOutcomes(game, ids, deadIds));
  const nowTier = useAsync(exactKey ? `now:${exactKey}` : null, () => source.postTiers(game, [ids]).then((t) => t[0] ?? null));

  const columns: Column[] = (() => {
    if (exact && outcomes.data) {
      return [0, 1, 2, 3].map((k) => {
        const opts = outcomes.data!.filter((o: DrawOutcome) => o.k === k);
        const scored = opts.map((o, idx) => ({ o, idx, h: outcomeHistogram(o.tiers, nTiers) }));
        const want = preferKeep?.[k] ? [...preferKeep[k]!].sort((a, b) => a - b).join(',') : null;
        const preferred = want != null ? scored.find((x) => [...x.o.keep].sort((a, b) => a - b).join(',') === want) ?? null : null;
        const best = preferred ?? scored.reduce((b, x) => (b == null || expectedTier(x.h) < expectedTier(b.h) ? x : b), null as (typeof scored)[number] | null);
        const chosen = keepChoice[k] ?? best?.idx ?? 0;
        const pick = scored.find((x) => x.idx === chosen) ?? best;
        const label = (o: DrawOutcome) => coreLabel(game, sortForGame(game, o.keep.map(cardFromId)), k);
        return { k, hist: pick ? pick.h : null, keepLabel: pick ? label(pick.o) : null, options: scored.map((x) => ({ label: label(x.o), idx: x.idx })), chosen };
      });
    }
    return [0, 1, 2, 3].map((k) => ({ k, hist: classIdx >= 0 ? modelHistogram(game, classIdx, k, cardModel) : null, keepLabel: null, options: [], chosen: 0 }));
  })();

  const show = columns.map((c) => (c.hist ? (cum ? cumulative(c.hist) : c.hist) : null));
  const loadingExact = exact && outcomes.status === 'loading';
  const exactFailed = exact && outcomes.status === 'error';
  const tag = exact && !exactFailed ? <EstimateTag kind="exact" detail="Exact for this hand: every replacement of the kept core, hand-table lookups" /> : <EstimateTag kind="model" detail="From the card model (draw-outcome table); no card removal" />;
  const targetLabel = labels[tgt] ?? `tier ${tgt}`;

  if (classIdx < 0 && !exact) {
    if (!classes) return <Section title="What this draw makes"><SkeletonLines rows={6} /></Section>;
    return (
      <Section title="What this draw makes" tags={tag}>
        <Caption>Only defined for pre-draw hand classes (this row is a post-draw tier).</Caption>
      </Section>
    );
  }

  return (
    <Section
      title="What this draw makes"
      sub={exact ? `${hand!.join(' ')} · exact` : undefined}
      tags={tag}
      actions={<Toggle checked={cum} onChange={onCumulative} label="Cumulative" />}
      testId="draw-makes"
    >
      {loadingExact ? <SkeletonLines rows={8} /> : (
        <>
          {exactFailed && <Caption>Exact enumeration unavailable ({outcomes.error}); showing the card model.</Caption>}
          <div className={s.table} role="table" aria-label={`Post-draw tier distribution per draw count${cum ? ' (cumulative)' : ''}`}>
            <div role="row" style={{ display: 'contents' }}>
              <div className={s.hcell} role="columnheader"><span className={s.hTop}>Final tier</span><span className={s.keep}>{cum ? 'P(this or better)' : 'P(exactly)'}</span></div>
              {columns.map((c) => (
                <div key={c.k} className={s.hcell} role="columnheader" data-active={activeK === c.k ? '' : undefined}>
                  <span className={s.hTop}><span className={s.dot} style={{ background: drawVar(c.k) }} />{drawShort(c.k)}</span>
                  {c.options.length > 1 ? (
                    <button
                      type="button" className={s.keepBtn}
                      title={`Kept core for ${drawShort(c.k)}: click to cycle through the ${c.options.length} options`}
                      aria-label={`Kept core ${c.keepLabel}; next option`}
                      onClick={() => {
                        const i = c.options.findIndex((o) => o.idx === c.chosen);
                        setKeepChoice({ ...keepChoice, [c.k]: c.options[(i + 1) % c.options.length].idx });
                      }}
                    >keep {c.keepLabel}</button>
                  ) : c.keepLabel ? <span className={s.keep}>{c.keepLabel}</span> : <span className={s.keep}>{c.k === 0 ? 'as is' : `${c.k} new`}</span>}
                </div>
              ))}
            </div>
            {Array.from({ length: nTiers }, (_, t) => (
              <div key={t} role="row" style={{ display: 'contents' }}>
                <button type="button" role="rowheader" className={s.tier} data-target={t === tgt ? '' : undefined}
                  title={`Set "${labels[t] ?? `tier ${t}`} or better" as the target`} onClick={() => setTarget(t)}>
                  <span className={s.tierText}>
                    <span className={s.tierLong}>{labels[t] ?? `tier ${t}`}</span>
                    <span className={s.tierShort} aria-hidden>{tierShort(labels[t] ?? `tier ${t}`)}</span>
                  </span>
                  {exact && nowTier.data === t && <span className={s.now} title="Your hand's tier if you stand pat">now</span>}
                </button>
                {columns.map((c, ci) => {
                  const v = show[ci]?.[t] ?? null;
                  return (
                    <div key={c.k} role="cell" className={s.bar} data-target={t === tgt ? '' : undefined} aria-label={`${drawShort(c.k)}: ${pct(v)}`}>
                      <span className={s.fill} data-cum={cum ? '' : undefined} style={{ width: `${(v ?? 0) * 100}%`, background: drawVar(c.k) }} />
                      <span className={s.v} data-zero={!v ? '' : undefined}>{v == null ? '—' : pct(v, v > 0 && v < 0.001 ? 2 : 1)}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className={s.foot} data-test="draw-makes-target">
            <span className={s.footLabel}>{orBetter(targetLabel)}</span>
            {columns.map((c) => <span key={c.k} className={s.footV}>{c.hist ? pct(atMost(c.hist, tgt), 0) : '—'}</span>)}
          </div>
          <Caption>
            {exact
              ? <>Exact: every replacement of the kept core from the 47 unseen cards{dead.length ? ` (minus ${dead.length} dead)` : ''}; each column sums to <span className={s.sum}>{columns.map((c) => (c.hist ? c.hist.reduce((a, b) => a + b, 0).toFixed(3) : '—')).join(' / ')}</span>. Click a kept core to cycle the options. Click a tier to change the target.</>
              : <>Model: the class's draw-outcome table{game === 'deuce' ? ' (refined buckets weighted by their deal prior)' : ''}; no card removal. Click a tier to change the target.</>}
          </Caption>
        </>
      )}
    </Section>
  );
}

/** Whether the toolkit can show DrawMakes for a game (a card model ships). */
export function hasCardModel(game: GameSlug): boolean { return game !== 'badugi'; }
