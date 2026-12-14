// OppDrawSelector (SPEC §2.5.3): the PublicDrawBanner wired to the Study context.
// - IP draw node: one selector for the OOP player's count (rewrites the last OOP draw token: r-c-d2 → r-c-d3).
// - Post-draw node: two selectors, one per player; each rewrites its own token. Shift+↑/↓ cycles the opponent's
//   (non-acting player's) count, Shift+←/→ the acting player's own earlier draw.
// - rc: the IP Pat share is split by the OOP count, the rest is shown hatched ("not split in this file").
// - hu/pre: no selector (IP is averaged over the OOP draw), with that note.
// Probabilities come from `derive.oppDrawProbs` (opponents) or `derive.mix` at the draw node with the seat's reach.
import { useMemo } from 'react';
import type { PublicDrawBannerProps, StudyCtx } from '@contracts';
import { useHotkeys } from '@app';
import { PublicDrawBanner, type PartialPat } from './PublicDrawBanner.tsx';
import { cycleCount, drawShort, drawSituation, rewriteDrawToken, type DrawCount, type DrawStep, type DrawSituation } from './logic/draws.ts';
import { useAsync, useDrawSource } from './source.tsx';

export interface OppDrawSelectorProps { ctx: StudyCtx }

type Sel = PublicDrawBannerProps['selectors'][number];

function safe<T>(f: () => T, fallback: T): T {
  try { return f(); } catch { return fallback; }
}

/** P(count) at a draw step, from the seat's reach along the path up to that node. */
function probsAt(ctx: StudyCtx, step: DrawStep): (number | null)[] {
  const viaOpp = safe(() => ctx.derive.oppDrawProbs(ctx.path).find((o) => o.seat === step.seat) ?? null, null);
  if (viaOpp && viaOpp.probs.length === 4) return viaOpp.probs;
  return safe(() => {
    const reach = ctx.derive.reachAlong(ctx.path.slice(0, step.stepIdx), step.seat).pre;
    const node = ctx.adapter.node(step.nodeId);
    const mix = ctx.derive.mix(step.nodeId, reach);
    const out: (number | null)[] = [null, null, null, null];
    node?.actions.forEach((a, i) => { if (a.family === 'draw' && a.level >= 0 && a.level <= 3) out[a.level] = mix[i] ?? null; });
    return out;
  }, [null, null, null, null]);
}

function partialFlag(ctx: StudyCtx, seat: number): boolean {
  if (ctx.adapter.capabilities.oppDrawSelector === 'partial') return true;
  return safe(() => ctx.derive.oppDrawProbs(ctx.path).find((o) => o.seat === seat)?.partial ?? false, false);
}

interface Plan { sit: DrawSituation; opp: DrawStep | null; own: DrawStep | null }

function plan(ctx: StudyCtx): Plan {
  const sit = drawSituation(ctx.adapter, ctx.path, ctx.node);
  if (!sit.round) return { sit, opp: null, own: null };
  if (sit.kind === 'ip-draw') return { sit, opp: sit.round.oop, own: null };
  if (sit.kind === 'post') {
    const me = ctx.node.actor?.seat;
    const { oop, ip } = sit.round;
    const steps = [oop, ip].filter((x): x is DrawStep => !!x);
    return { sit, opp: steps.find((x) => x.seat !== me) ?? null, own: steps.find((x) => x.seat === me) ?? null };
  }
  return { sit, opp: null, own: null };
}

export function OppDrawSelector({ ctx }: OppDrawSelectorProps) {
  const source = useDrawSource();
  const mode = ctx.adapter.capabilities.oppDrawSelector;
  const p = useMemo(() => plan(ctx), [ctx]);

  const select = (step: DrawStep) => (k: DrawCount) => {
    if (k === step.count) return;
    ctx.setQuery({ line: rewriteDrawToken(ctx.q.line, step.stepIdx, k) }, { push: true });
  };

  const selectors: Sel[] = [];
  const roles: ('opp' | 'own')[] = [];
  if (mode !== 'none') {
    if (p.opp) { selectors.push({ seat: p.opp.seat, probs: probsAt(ctx, p.opp), current: p.opp.count, partial: partialFlag(ctx, p.opp.seat) && p.sit.kind === 'ip-draw', onSelect: select(p.opp) }); roles.push('opp'); }
    if (p.own) { selectors.push({ seat: p.own.seat, probs: probsAt(ctx, p.own), current: p.own.count, onSelect: select(p.own) }); roles.push('own'); }
  }

  // rc: the in-position Pat share vs the selected OOP count (snow.ip_pat_by_vs_draw), weighted by the IP reach.
  const partial = selectors[0]?.partial ? p.opp : null;
  const humc = useAsync(partial && ctx.sol.family === 'rc' ? `${ctx.sol.game}:${ctx.sol.fmt}:${ctx.sol.depth}` : null, () => source.humc(ctx.sol));
  let partialPat: PartialPat | null = null;
  if (partial) {
    const k = partial.count ?? 0;
    const table = humc.data?.file.snow.ip_pat_by_vs_draw ?? null;
    let num = 0;
    let den = 0;
    if (table) {
      const rows = ctx.adapter.rowsFor('pre');
      const reach = ctx.reachHero;
      rows.forEach((r, i) => {
        const v = table[r.key]?.[k];
        const w = reach ? reach[i] ?? 0 : (ctx.adapter.priors()?.[i] ?? 1);
        if (v == null || !(w > 0)) return;
        num += w * v;
        den += w;
      });
    }
    partialPat = { pat: den > 0 ? num / den : null, who: ctx.node.actor?.label ?? 'IP', vsLabel: `vs ${drawShort(k)}` };
  }

  const cycle = (sel: Sel | undefined, dir: 1 | -1) => { if (sel) sel.onSelect(cycleCount(sel.current, dir)); };
  const oppSel = p.opp ? selectors.find((x) => x.seat === p.opp!.seat) : undefined;
  const ownSel = p.own ? selectors.find((x) => x.seat === p.own!.seat) : undefined;
  useHotkeys('study', [
    { id: 'study.oppdraw.next', keys: 'Shift+ArrowDown', label: 'Opponent draw count: next', group: 'Draw', enabled: () => !!oppSel, run: () => cycle(oppSel, 1) },
    { id: 'study.oppdraw.prev', keys: 'Shift+ArrowUp', label: 'Opponent draw count: previous', group: 'Draw', enabled: () => !!oppSel, run: () => cycle(oppSel, -1) },
    { id: 'study.owndraw.next', keys: 'Shift+ArrowRight', label: 'Other player’s draw count: next', group: 'Draw', enabled: () => !!ownSel, run: () => cycle(ownSel, 1) },
    { id: 'study.owndraw.prev', keys: 'Shift+ArrowLeft', label: 'Other player’s draw count: previous', group: 'Draw', enabled: () => !!ownSel, run: () => cycle(ownSel, -1) },
  ], [!!oppSel, !!ownSel]);

  const note = mode === 'none' && ctx.node.notes.includes('ip-averaged-over-oop-draw')
    ? 'Single-raised pot only. LP\'s draw is averaged over BB\'s draw count.'
    : null;
  return <PublicDrawBanner info={ctx.info} selectors={selectors} roles={roles} partialPat={partialPat} note={note} />;
}
