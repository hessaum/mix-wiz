// Composition drawer (SPEC §2.3.2 `E`; WP3): the pinned class expanded: its mix, typical random hands (`.bin`),
// worst-playable enumerations, solver draw groups and the top-card grouping counts, captioned "Every hand in this class
// plays one strategy in this abstraction".
import { useMemo, useState } from 'react';
import type { StudyCtx } from '@contracts';
import { useRouter } from '@app';
import { Drawer, Segmented } from '@ds';
import { EstimateTag } from '@kit/honest';
import { ExampleHands } from '../ExampleHands/index.tsx';
import { fmtCombos, fmtPct, fmtPctSmart, verdictText } from '../read/lib/model.ts';
import { cardGroups, LOWBALL_CARD_GAMES } from '../read/lib/cardGroups.ts';
import { useAsync, useReadSources } from '../read/lib/sources.tsx';
import { StratBar } from '../read/ui/StratBar.tsx';
import s from './CompositionDrawer.module.css';

export interface CompositionDrawerProps { ctx: StudyCtx; rowKey: string; open: boolean; onClose(): void }

export function CompositionDrawer({ ctx, rowKey, open, onClose }: CompositionDrawerProps) {
  const src = useReadSources();
  const { global } = useRouter();
  const node = ctx.node;
  const i = node.rows.findIndex((r) => r.key === rowKey);
  const row = i >= 0 ? node.rows[i] : null;
  const space = row?.space ?? 'pre';
  const game = ctx.sol.game;
  const [mode, setMode] = useState<'typical' | 'worst' | 'draws'>('typical');
  const priors = ctx.adapter.priors();
  const reach = ctx.reachHero && ctx.reachHero.length === node.rows.length ? ctx.reachHero[i] : null;
  const lowball = LOWBALL_CARD_GAMES.includes(game) && space === 'pre';
  const cm = useAsync(open && lowball ? `cardMatrix:${game}` : null, () => src.worker({ t: 'cardMatrix', game }));
  const tops = useMemo(() => {
    const d = cm.data ?? cm.prev;
    if (!d || i < 0) return null;
    return cardGroups(game, d, node.rows.length, 'top').map((g) => ({ label: g.label, share: g.share[i] ?? 0 })).filter((g) => g.share > 0);
  }, [cm.data, cm.prev, game, node.rows.length, i]);

  if (!open || !row) return null;
  const strat = node.strategy[i] ?? [];
  const seed = global.seed ?? 1;
  const maxTop = tops ? Math.max(...tops.map((t) => t.share), 0.0001) : 1;
  return (
    <Drawer open={open} side="right" width={440} title={<>{row.label} <span className={s.short}>{row.short}</span></>} onClose={onClose}>
      <div className={s.body} data-test="composition-drawer">
        <p className={s.caption}>Every hand in this class plays one strategy in this abstraction.</p>
        <dl className={s.stats}>
          {priors && space === 'pre' && <div><dt>Hands</dt><dd>{fmtPct(priors[i] ?? 0)} of dealt</dd></div>}
          {reach != null && <div><dt>Reach here</dt><dd>{fmtPct(reach, 2)} of dealt</dd></div>}
          {reach != null && <div><dt>Combos</dt><dd>≈ {fmtCombos(reach)} <EstimateTag kind="approx" /></dd></div>}
        </dl>
        {node.rowStatus[i] === 'on' ? (
          <>
            <StratBar actions={node.actions} values={strat} height={18} labels ariaLabel={`${row.label} strategy`} />
            <p className={s.verdict}>{verdictText(node.actions, strat)}</p>
            <ul className={s.mix}>
              {node.actions.map((a, ai) => (strat[ai] ?? 0) > 0 && <li key={a.key}><span>{a.label}</span><b>{fmtPctSmart(strat[ai])}</b></li>)}
            </ul>
          </>
        ) : <p className={s.caption}>Not in range at this node.</p>}

        <section className={s.section}>
          <h3 className={s.h}>Hands in this class</h3>
          {game === 'badugi' ? <p className={s.caption}>Class-level only: no 4-card hand classifier or examples ship with the data.</p> : (
            <>
              <Segmented
                value={mode}
                ariaLabel="Example kind"
                size="sm"
                onChange={(v) => setMode(v as 'typical' | 'worst' | 'draws')}
                options={[
                  { value: 'typical', label: 'Typical' },
                  { value: 'worst', label: 'Worst playable', disabled: space !== 'pre', reason: 'Enumerations exist for pre-draw classes only' },
                  { value: 'draws', label: 'Draw groups', disabled: space !== 'pre', reason: 'Draw groups exist for pre-draw classes only' },
                ]}
              />
              <ExampleHands game={game} rowKey={row.key} mode={mode} seed={seed} rowIndex={i} space={space} count={16} />
            </>
          )}
        </section>

        {lowball && (
          <section className={s.section}>
            <h3 className={s.h}>By top card</h3>
            {tops ? (
              <ul className={s.tops}>
                {tops.map((t) => (
                  <li key={t.label}>
                    <span className={s.topLab}>{t.label}</span>
                    <span className={s.topTrack}><span className={s.topBar} style={{ width: `${(t.share / maxTop) * 100}%` }} /></span>
                    <span className={s.topVal}>{fmtPctSmart(t.share)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className={s.caption} role="status">{cm.status === 'error' ? 'Top-card counts are not available yet.' : 'Counting hands…'}</p>}
          </section>
        )}
      </div>
    </Drawer>
  );
}
