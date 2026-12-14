// Opponent-draw sensitivity chart (SPEC §2.5.6): at an IP draw node with a class selected, the class's Pat % in each of
// the four sibling subtrees (vs the OOP player's Pat / D1 / D2 / D3) as four bars; probability-0 siblings are hatched.
// The auto sentence comes from the lowest class with ≥ 50 % Pat per opponent count.
import { useMemo } from 'react';
import type { OppSensitivityProps } from '@contracts';
import { Section } from './parts/index.tsx';
import { drawShort, drawSituation } from './logic/draws.ts';
import { pct } from './logic/format.ts';
import { readSiblings, sensitivitySentence } from './logic/sensitivity.ts';
import s from './OppSensitivity.module.css';

export function OppSensitivity({ adapter, path, rowKey, derive }: OppSensitivityProps) {
  const data = useMemo(() => {
    const parentId = path.length ? path[path.length - 1].nodeId : null;
    const node = parentId ? adapter.node(adapter.node(parentId)?.actions[path[path.length - 1].actionIdx]?.child.id ?? '') : null;
    if (!node) return null;
    const sit = drawSituation(adapter, path, node);
    if (sit.kind !== 'ip-draw' || !sit.round) return null;
    const oop = sit.round.oop;
    const probs = (() => {
      try {
        const viaDerive = derive.oppDrawProbs(path).find((o) => o.seat === oop.seat)?.probs ?? null;
        if (viaDerive && viaDerive.length === 4) return viaDerive;
      } catch { /* fall through to the mix at the OOP draw node */ }
      try {
        const oopNode = adapter.node(oop.nodeId);
        const mix = derive.mix(oop.nodeId, derive.reachAlong(path.slice(0, oop.stepIdx), oop.seat).pre);
        const out: (number | null)[] = [null, null, null, null];
        oopNode?.actions.forEach((a, i) => { if (a.family === 'draw' && a.level >= 0 && a.level <= 3) out[a.level] = mix[i] ?? null; });
        return out;
      } catch { return null; }
    })();
    const model = readSiblings(adapter, path, node, probs);
    if (!model) return null;
    return { model, current: sit.round.oop.count, sentence: sensitivitySentence(model) };
  }, [adapter, path, derive]);
  if (!data) return null;
  const { model, current, sentence } = data;
  const ri = model.rows.findIndex((r) => r.key === rowKey);
  const row = ri >= 0 ? model.rows[ri] : null;
  return (
    <Section title="Opponent-draw sensitivity" sub={row ? `${row.label} · Pat % by ${model.oopLabel}’s draw` : `Pat % by ${model.oopLabel}’s draw`} testId="opp-sensitivity">
      {row && (
        <div className={s.chart} role="img" aria-label={`${row.label} stands pat: ${model.siblings.map((sb) => `vs ${drawShort(sb.k)} ${pct(sb.pat[ri], 0)}`).join(', ')}`}>
          {model.siblings.map((sb) => {
            const v = sb.pat[ri];
            const never = sb.prob === 0 || !sb.nodeId;
            return (
              <div key={sb.k} className={s.col} data-current={current === sb.k ? '' : undefined} data-never={never ? '' : undefined} data-missing={v == null ? '' : undefined}
                title={never ? `${model.oopLabel} never ${sb.k === 0 ? 'stands pat' : `draws ${sb.k}`} here (never occurs in equilibrium)` : v == null ? `${row.label} is not in ${model.ipLabel}'s range in this subtree` : undefined}>
                <span className={s.value}>{v == null ? '—' : pct(v, 0)}</span>
                <div className={s.track}><div className={s.bar} style={{ height: `${(v ?? 0) * 100}%` }} /></div>
                <span className={s.label}>vs {drawShort(sb.k)}</span>
                <span className={s.prob}>{never ? 'never' : pct(sb.prob)}</span>
              </div>
            );
          })}
        </div>
      )}
      {sentence && <p className={s.sentence} data-test="sensitivity-sentence"><em>{model.ipLabel}</em> · {sentence}.</p>}
      <div className={s.legend}>
        <span><span className={`${s.sw} ${s.swPat}`} />Pat % of the class in the sibling subtree</span>
        <span><span className={`${s.sw} ${s.swNever}`} />{model.oopLabel}’s count never occurs</span>
        <span>dashed lines: 50 % · 25 %</span>
      </div>
    </Section>
  );
}
