// Example hands of a class (SPEC §2.3.2 expand, §2.3.7, §5.4 `examples`; WP3): Typical (random hands of the class from
// the `.bin` hand table, worker `sampleClassHands`), Worst playable (`class_examples`, canonical suits) and Draw groups
// (`class_examples_draws`, by draw count). Each mode carries its caveat tag.
import { useMemo, useState } from 'react';
import type { ExampleHandsProps, GameSlug } from '@contracts';
import { Button } from '@ds';
import { EstimateTag } from '@kit/honest';
import { cardOfId } from '../read/lib/hand.ts';
import { isPendingImpl, useAsync, useReadSources } from '../read/lib/sources.tsx';
import { MiniHand } from '../read/ui/MiniHand.tsx';
import s from './ExampleHands.module.css';

export interface ExampleHandsExtraProps {
  /** Row index in its space (class index for pre, tier index for post) for the worker sampler. */
  rowIndex?: number;
  space?: 'pre' | 'post';
  count?: number;
  dead?: string[];
}

const DRAW_TITLE = ['Pat', 'Draw 1', 'Draw 2', 'Draw 3'];
const split = (h: string) => h.trim().split(/\s+/).map((c) => `${c[0].toUpperCase()}${c.slice(1).toLowerCase()}`);

export function ExampleHands({ game, rowKey, mode, seed, rowIndex, space, count = 12, dead = [] }: ExampleHandsProps & ExampleHandsExtraProps) {
  const src = useReadSources();
  const badugi = game === 'badugi';
  const [tries, setTries] = useState(0);
  const sp = space ?? (/^m\d+$/.test(rowKey) ? 'post' : 'pre');
  const typical = useAsync(mode === 'typical' && !badugi && rowIndex != null ? `typ:${game}:${sp}:${rowIndex}:${seed}:${count}:${tries}` : null, () => src.worker({
    t: 'sampleClassHands', game: game as GameSlug, kind: sp, row: rowIndex as number, n: count, seed, dead: dead.map((c) => 'cdhs'.indexOf(c[1]) + ('23456789TJQKA'.indexOf(c[0]) * 4)),
  }));
  const worst = useAsync(mode === 'worst' && !badugi ? `cx:${tries}` : null, () => src.classExamples());
  const draws = useAsync(mode === 'draws' && !badugi ? `cxd:${tries}` : null, () => src.classExampleDraws());

  const hands = useMemo(() => {
    if (mode === 'typical' && typical.data) {
      const out: string[][] = [];
      for (let i = 0; i + 4 < typical.data.length; i += 5) out.push(Array.from(typical.data.slice(i, i + 5)).map(cardOfId));
      return out;
    }
    if (mode === 'worst' && worst.data) return (worst.data[game]?.[rowKey] ?? []).map(split);
    return [];
  }, [mode, typical.data, worst.data, game, rowKey]);

  if (badugi) return <p className={s.empty}>Class-level only: no 4-card hand classifier or examples ship with the data.</p>;
  if (mode === 'typical' && rowIndex == null) return <p className={s.empty}>Pick a class to see typical hands.</p>;
  const st = mode === 'typical' ? typical : mode === 'worst' ? worst : draws;
  if (st.status === 'loading' && !st.prev) return <p className={s.empty} role="status">Loading examples…</p>;
  if (st.status === 'error') {
    if (isPendingImpl(st.error)) return <p className={s.empty}>Examples are not available in this build yet.</p>;
    return (
      <div className={s.error} role="alert" title={st.error}>
        <span>Could not load example hands. Check the connection and try again.</span>
        <Button size="sm" variant="secondary" icon="undo" onClick={() => setTries((n) => n + 1)}>Retry</Button>
      </div>
    );
  }

  if (mode === 'draws') {
    const g = draws.data?.[game]?.[rowKey] ?? {};
    const ks = Object.keys(g).sort();
    return (
      <div className={s.wrap}>
        <EstimateTag kind="examples" detail="Solver groupings; some look counter-intuitive" />
        {ks.length === 0 && <p className={s.empty}>No draw groups listed for this class.</p>}
        {ks.map((k) => (
          <div key={k} className={s.group}>
            <div className={s.gHead}>{DRAW_TITLE[Number(k)] ?? `Draw ${k}`} <span className={s.count}>{g[k].length}</span></div>
            <div className={s.list}>{g[k].slice(0, count).map((h, i) => <MiniHand key={i} cards={split(h)} />)}</div>
            {g[k].length > count && <div className={s.more}>+ {g[k].length - count} more</div>}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={s.wrap}>
      <EstimateTag kind="examples" detail={mode === 'typical' ? 'Random hands of this class (hand table)' : 'Worst-playable enumerations (canonical suits)'} />
      {hands.length === 0 ? <p className={s.empty}>No examples listed for this class.</p> : (
        <div className={s.list}>{hands.slice(0, count).map((h, i) => <MiniHand key={i} cards={h} />)}</div>
      )}
      {mode === 'worst' && (worst.data?.[game]?.[rowKey]?.length ?? 0) > count && <div className={s.more}>+ {(worst.data?.[game]?.[rowKey]?.length ?? 0) - count} more</div>}
    </div>
  );
}
