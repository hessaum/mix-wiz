// Ranges tab (SPEC §2.3.8; WP3): summary row per player (reach of dealt, ≈ combos, node EV, equity vs the other range,
// passing filters), strength profile per player (Abs | Cum; Both overlays hero solid / opponent dashed) or a per-row
// table, Group by Classes / Made·Draw·Trash / Equity buckets, "Copy as Lab range" (whole range or the range taking an
// action, DSL `@` weights) and "Open in Lab".
import { useMemo, useState } from 'react';
import type { RangesTabProps, RowInfo } from '@contracts';
import { useRouter, useToast } from '@app';
import { Button, Segmented, Tooltip } from '@ds';
import { opponentEvNote, opponentNodeEv, solutionTitle } from '@domain';
import { EstimateTag, researchText } from '@kit/honest';
import { StrengthProfile } from '../StrengthProfile/index.tsx';
import { usePassing } from '../read/lib/usePassing.ts';
import { usePublishStudyCtx } from '../read/lib/studyCtx.ts';
import { drawMixAhead, drawMixLabel, lastDrawOnPath, researchEquity, tierEquity } from '../read/lib/equity.ts';
import { EQ_BUCKET_LABEL, equityBucket, fmtCombos, fmtEv, fmtPct, fmtPctSmart, labRangeString, REASON_EQ } from '../read/lib/model.ts';
import { opponentSeat, reachOf, useReadModel } from '../read/lib/useReadModel.ts';
import { Menu } from '../read/ui/Menu.tsx';
import s from './RangesTab.module.css';

interface Side { seat: number; label: string; rows: RowInfo[]; reach: Float64Array; equity: (number | null)[] | null; eqTag: 'model' | 'research' | null; nodeEv: number | null; nodeEvDerived?: boolean; model: boolean }

const LAB_POST_REASON = 'The Lab reads pre-draw class ranges; post-draw tiers have no Lab range syntax';

const sumOf = (r: ArrayLike<number>) => { let t = 0; for (let i = 0; i < r.length; i++) t += Number(r[i]) || 0; return t; };
function meanEq(reach: ArrayLike<number>, eq: (number | null)[] | null): number | null {
  if (!eq) return null;
  let w = 0, t = 0;
  eq.forEach((v, i) => { const r = Number(reach[i]) || 0; if (v != null && r > 0) { w += r; t += r * v; } });
  return w > 0 ? t / w : null;
}

export function RangesTab({ ctx, who, groupBy, graph, cumulative, onChange }: RangesTabProps) {
  usePublishStudyCtx(ctx);
  const m = useReadModel(ctx, { needCardModel: true, needResearch: true });
  const toast = useToast();
  const { navigate } = useRouter();
  const node = ctx.node;
  const game = ctx.sol.game;
  const heroSeat = node.actor?.seat ?? 0;
  const oppSeat = opponentSeat(ctx);
  const mw = ctx.adapter.seats.length > 2;
  const passing = usePassing(node, m.reach, m.filter, game);
  const [pinned, setPinned] = useState<string | null>(null);

  const cm = m.cardModel.data ?? m.cardModel.prev;
  const rs = m.research.data ?? m.research.prev;
  const hero: Side | null = useMemo(() => {
    const r = reachOf(ctx, heroSeat);
    const reach = m.reach ?? (r && r.rows.length === node.rows.length ? r.values : null);
    if (!reach) return null;
    return { seat: heroSeat, label: node.actor?.label ?? 'Hero', rows: node.rows, reach, equity: mw ? null : m.equity?.values ?? null, eqTag: mw ? null : m.equity?.tag ?? null, nodeEv: m.nodeEv, model: !!r?.model };
  }, [ctx, heroSeat, m.reach, m.equity, m.nodeEv, node, mw]);
  const heroDrawMix = useMemo(() => {
    if (mw || oppSeat == null || !rs || m.opp?.rows[0]?.space !== 'pre') return null;
    const reaches: Record<number, ArrayLike<number> | null> = { [oppSeat]: m.opp.values, [heroSeat]: m.reach };
    try { return drawMixAhead(ctx.adapter, node.id, heroSeat, reaches); } catch { return null; }
  }, [mw, oppSeat, rs, m.opp, m.reach, heroSeat, ctx.adapter, node.id]);
  const opp: Side | null = useMemo(() => {
    if (oppSeat == null || !m.opp) return null;
    const o = m.opp;
    let equity: (number | null)[] | null = null;
    let eqTag: Side['eqTag'] = null;
    if (!mw && game !== 'badugi') {
      const heroR = reachOf(ctx, heroSeat);
      if (o.rows[0]?.space === 'post' && cm && heroR?.rows[0]?.space === 'post') {
        equity = tierEquity(cm, heroR.values);
        eqTag = 'model';
      } else if (o.rows[0]?.space === 'pre' && rs) {
        // The opponent's research equity is vs the hero standing pat / drawing k: the hero's actual draw when made,
        // else the hero's next draw decision played forward from here (null when neither is known; no equal weights).
        const heroDraw = lastDrawOnPath(ctx.adapter, ctx.path, heroSeat);
        equity = researchEquity(o.rows, rs, heroDraw, heroDraw == null ? heroDrawMix : null);
        if (!equity.some((v) => v != null)) equity = null;
        else eqTag = 'research';
      }
    }
    // Both node EVs are net bb from hand start and sum to the dead money: +0.5 bb (dead SB) in HU full-hand trees,
    // 0 in TD (`huEvSum`), so the opponent's node EV is that constant minus the actor's.
    const nodeEv = !mw && node.ev ? opponentNodeEv(ctx.sol.family, ctx.sol.src, m.nodeEv) : null;
    return { seat: oppSeat, label: o.label, rows: o.rows, reach: o.values, equity, eqTag, nodeEv, nodeEvDerived: true, model: o.model };
  }, [oppSeat, m.opp, mw, game, cm, rs, ctx, heroSeat, heroDrawMix, node.ev, m.nodeEv]);
  const off = ctx.info.offPath;
  const evShown = off !== 'A' && off !== 'C';
  const postNode = node.rows[0]?.space === 'post';

  const sides = [who !== 'opp' ? hero : null, who !== 'hero' ? opp : null].filter((x): x is Side => !!x);
  const heroEqMean = hero ? meanEq(hero.reach, hero.equity) : null;
  const oppEqMean = opp ? meanEq(opp.reach, opp.equity) : null;
  const eqNone = mw || game === 'badugi';
  const kindsOk = node.rows.some((r) => r.kind) && node.rows.some((r) => r.kind !== node.rows[0]?.kind);
  const eqOk = !!(hero?.equity || opp?.equity);

  const copyRange = async (which: string) => {
    if (!hero) return;
    let w: number[];
    let what = 'Whole range';
    if (which === 'all') w = Array.from(hero.reach);
    else {
      const ai = node.actions.findIndex((a) => a.key === which);
      what = `Range taking ${node.actions[ai]?.label}`;
      w = Array.from(hero.reach, (r, i) => r * (node.strategy[i]?.[ai] ?? 0));
    }
    w = w.map((x, i) => (node.rowStatus[i] === 'on' || hero.rows[0]?.space !== node.rows[0]?.space ? x : 0));
    const text = labRangeString(hero.rows, w);
    try {
      await navigator.clipboard.writeText(text);
      toast.show({ kind: 'success', title: `${what} copied`, body: text.length > 80 ? `${text.slice(0, 80)}…` : text });
    } catch {
      toast.show({ kind: 'info', title: 'Copy this range', body: text, ttlMs: 12000 });
    }
  };
  const openLab = () => {
    const key = ctx.adapter.key;
    const line = ctx.q.line.join('-') || 'root';
    const params: Record<string, string> = { g: game, p1: `n:${key}:${line}:${heroSeat}` };
    if (oppSeat != null) params.p2 = `n:${key}:${line}:${oppSeat}`;
    navigate({ area: 'lab', page: 'equity', params });
  };
  // One click keeps this node's reach-weighted range as an "Imported from Study" entry of the Lab range library
  // (same `n:` reference and `source` the Lab drawer saves for a From-Study player). The Lab store loads on demand.
  const saveSeat = who === 'opp' && opp ? opp.seat : heroSeat;
  const saveLabel = (who === 'opp' && opp ? opp.label : hero?.label) ?? `Seat ${saveSeat}`;
  const saveToLibrary = async () => {
    const key = ctx.adapter.key;
    const tokens = [...ctx.q.line];
    const line = tokens.join('-') || 'root';
    const openLibrary = { label: 'Open library', run: () => navigate({ area: 'lab', page: 'library', params: { g: game } }) };
    try {
      const { listRanges, newRangeId, saveRange } = await import('@kit/lab');
      const dup = listRanges().find((r) => r.source && r.source.sol === key && r.source.seat === saveSeat && r.source.tokens.join('-') === tokens.join('-'));
      if (dup) { toast.show({ kind: 'info', title: 'Already in the Lab library', body: dup.name, action: openLibrary }); return; }
      const name = `${saveLabel} · ${tokens.join(' ') || 'root'}`;
      saveRange({ id: newRangeId(), name, game, text: `n:${key}:${line}:${saveSeat}`, tags: ['study'], source: { sol: key, tokens, seat: saveSeat } });
      toast.show({ kind: 'success', title: 'Saved to the Lab library', body: `${name} · ${solutionTitle(ctx.sol)}`, action: openLibrary });
    } catch {
      toast.show({ kind: 'error', title: 'Could not save to the Lab library' });
    }
  };
  const reachHead = m.reachTotal ?? (hero ? sumOf(hero.reach) : null);

  return (
    <div className={s.wrap} data-test="ranges-tab">
      <header className={s.head}>
        <div className={s.title}>
          <span className={s.kicker}>Ranges · {hero?.label ?? '—'}{opp ? ` vs ${opp.label}` : ''} · node {node.id}</span>
          <span className={s.big}>Range: {reachHead != null ? fmtPct(reachHead, 1) : '—'} of dealt hands reach this node{hero?.model || node.rows[0]?.space === 'post' ? <> <EstimateTag kind="model" detail="Post-draw reach from the card model transitions" /></> : null}</span>
        </div>
        <div className={s.tools}>
          <span className={s.lbl}>Group by</span>
          <Menu
            value={groupBy}
            ariaLabel="Group rows by"
            onChange={(v) => onChange({ groupBy: v })}
            options={[
              { value: 'classes', label: node.rows[0]?.space === 'post' ? 'Tiers' : 'Classes' },
              { value: 'kind', label: 'Made / Draw / Trash', reason: kindsOk ? null : 'This game has no made / draw / trash split for these rows' },
              { value: 'eqbucket', label: 'Equity buckets', reason: eqOk ? null : REASON_EQ },
            ]}
          />
          <Segmented size="sm" ariaLabel="Graph or table" value={graph ? 'g' : 't'} onChange={(v) => onChange({ graph: v === 'g' })} options={[{ value: 'g', label: 'Graph' }, { value: 't', label: 'Table', kbd: 'W' }]} />
          <Segmented
            size="sm"
            ariaLabel="Whose range"
            value={who}
            onChange={(v) => onChange({ who: v })}
            options={[{ value: 'hero', label: hero?.label ?? 'Hero' }, { value: 'opp', label: opp?.label ?? 'Opp', disabled: !opp, reason: 'No opponent range here' }, { value: 'both', label: 'Both', disabled: !opp, reason: 'No opponent range here' }]}
          />
          {mw && oppSeat != null && (
            <Menu
              value={String(oppSeat)}
              ariaLabel="Opponent seat"
              prefix="vs"
              onChange={(v) => ctx.setQuery({ seat: Number(v) })}
              options={ctx.adapter.seats.filter((x) => x.idx !== heroSeat).map((x) => ({ value: String(x.idx), label: x.label }))}
            />
          )}
        </div>
      </header>

      <div className={s.scroll}>
        <table className={s.summary} data-test="ranges-summary">
          <thead>
            <tr><th scope="col">Player</th><th scope="col">Reach (of dealt)</th><th scope="col">≈ Combos</th><th scope="col">Node EV</th><th scope="col">Equity vs other</th><th scope="col">Passing filters</th></tr>
          </thead>
          <tbody>
            {[hero, opp].filter((x): x is Side => !!x).map((x) => {
              const tot = x === hero && m.reachTotal != null ? m.reachTotal : sumOf(x.reach);
              const eq = x === hero ? heroEqMean : oppEqMean ?? (heroEqMean != null && !mw ? 1 - heroEqMean : null);
              const tag = x.eqTag ?? (x === opp ? hero?.eqTag : null);
              return (
                <tr key={x.seat} data-hero={x === hero ? '' : undefined}>
                  <th scope="row">{x.label}</th>
                  <td data-label="Reach (of dealt)">{fmtPct(tot, 1)}</td>
                  <td data-label="≈ Combos">≈ {fmtCombos(tot)} <EstimateTag kind="approx" /></td>
                  <td data-label="Node EV" data-dim={off === 'B' ? '' : undefined} title={off === 'B' ? 'off-path EV (vs raw profile, not an equilibrium value)' : x.nodeEvDerived ? `Derived from the actor’s node EV (${opponentEvNote(ctx.sol.family, ctx.sol.src)}): both are net bb from hand start` : undefined}>
                    {x.nodeEv != null && evShown ? fmtEv(x.nodeEv, 'bb') : '—'}
                  </td>
                  <td data-label="Equity vs other">
                    {eqNone || eq == null ? '—' : <>{fmtPct(eq, 1)} <EstimateTag kind={tag === 'research' ? 'research' : 'model'} detail={tag === 'research' ? researchText(null) : undefined} />{x === opp && !x.equity ? <span className={s.dim}> (= 100% − {hero?.label ?? 'hero'}’s)</span> : null}</>}
                  </td>
                  <td data-label="Passing filters">{x === hero ? fmtPct(passing.passing, 0) : '100%'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {off === 'B' && node.ev && <p className={s.offTag}>off-path EV (vs raw profile, not an equilibrium value)</p>}
      {hero?.eqTag === 'research' && !eqNone && (
        <p className={s.note} data-test="ranges-research-note">
          Pre-draw equity: class-average research table (all-in, no betting), not vs this exact range;{' '}
          {m.oppDraw != null
            ? <>vs {opp?.label ?? 'the opponent'} {m.oppDraw === 0 ? 'standing pat' : `drawing ${m.oppDraw}`}.</>
            : m.oppDrawMix
              ? <>columns weighted by {opp?.label ?? 'the opponent'}’s draw mix from this node ({drawMixLabel(m.oppDrawMix)}).</>
              : null}
        </p>
      )}

      {graph ? (
        <section className={s.sec}>
          <div className={s.secHead}>
            <h3 className={s.h}>Strength profile</h3>
            <span className={s.hint}>x = rows strongest → weakest, bar width ∝ reach; y = equity vs the other range</span>
            <Segmented size="sm" ariaLabel="Absolute or cumulative" value={cumulative ? 'c' : 'a'} onChange={(v) => onChange({ cumulative: v === 'c' })} options={[{ value: 'a', label: 'Abs' }, { value: 'c', label: 'Cum' }]} />
          </div>
          {who === 'both' && hero && opp && hero.rows.length === opp.rows.length ? (
            <StrengthProfile
              rows={hero.rows}
              reach={hero.reach}
              equity={hero.equity}
              mode="filled"
              metric="eq"
              cumulative={cumulative}
              overlay={{ reach: opp.reach, equity: opp.equity }}
              labels={[hero.label, opp.label]}
              pinned={pinned}
              onPin={setPinned}
              ariaLabel={`Strength profiles, ${hero.label} solid, ${opp.label} dashed`}
            />
          ) : (
            sides.map((x) => (
              <div key={x.seat} className={s.profile}>
                {sides.length > 1 && <div className={s.who}>{x.label}</div>}
                <StrengthProfile rows={x.rows} reach={x.reach} equity={x.equity} mode="filled" metric="eq" cumulative={cumulative} labels={[x.label, '']} pinned={pinned} onPin={setPinned} ariaLabel={`${x.label} strength profile`} />
                {!x.equity && x === opp && heroEqMean != null && !eqNone && (
                  <p className={s.note}>Per-row equity for {x.label} is not available at this node (no card-model or research value for these rows); the summary shows 100% − {hero?.label}’s average equity.</p>
                )}
              </div>
            ))
          )}
          {!eqOk && <p className={s.note}>{eqNone ? 'No equity for this family: ' : ''}{REASON_EQ}</p>}
        </section>
      ) : (
        <div className={s.tables}>
          {sides.map((x) => <RangeTable key={x.seat} side={x} groupBy={groupBy} />)}
        </div>
      )}

      <footer className={s.foot}>
        <Menu
          value={'' as string}
          ariaLabel="Copy as Lab range"
          triggerLabel="Copy as Lab range"
          onChange={(v) => void copyRange(v)}
          options={[{ value: 'all', label: 'Whole range', reason: postNode ? LAB_POST_REASON : null }, ...node.actions.map((a) => ({ value: a.key, label: `Range taking ${a.label}`, reason: postNode ? LAB_POST_REASON : null }))]}
        />
        <Button size="sm" variant="secondary" icon="link" onClick={openLab} disabled={postNode} disabledReason={LAB_POST_REASON}>Open in Lab</Button>
        <Button size="sm" variant="ghost" icon="table" onClick={() => void saveToLibrary()} disabled={postNode} disabledReason={LAB_POST_REASON}
          title={`Keep ${saveLabel}'s range at this node in the Lab range library`}>Save to Lab library</Button>
        {postNode && (
          <Tooltip content={LAB_POST_REASON}>
            <span className={s.dim} tabIndex={0}>Lab ranges need pre-draw classes</span>
          </Tooltip>
        )}
      </footer>
    </div>
  );
}

function RangeTable({ side, groupBy }: { side: Side; groupBy: RangesTabProps['groupBy'] }) {
  const tot = sumOf(side.reach);
  type G = { key: string; label: string; reach: number; eqW: number; eqT: number; n: number };
  const groups: G[] = [];
  const add = (key: string, label: string, i: number) => {
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, label, reach: 0, eqW: 0, eqT: 0, n: 0 }; groups.push(g); }
    const r = Number(side.reach[i]) || 0;
    g.reach += r;
    g.n++;
    const e = side.equity?.[i];
    if (e != null && r > 0) { g.eqW += r; g.eqT += r * e; }
  };
  side.rows.forEach((row, i) => {
    if ((Number(side.reach[i]) || 0) <= 0) return;
    if (groupBy === 'kind') add(row.kind ?? 'other', row.kind === 'made' ? 'Made' : row.kind === 'draw' ? 'Draws' : row.kind === 'trash' ? 'Trash' : 'Other', i);
    else if (groupBy === 'eqbucket') {
      const e = side.equity?.[i];
      if (e == null) add('na', 'No equity', i); else { const b = equityBucket(e); add(`b${b}`, EQ_BUCKET_LABEL[b], i); }
    } else add(row.key, row.label, i);
  });
  if (groupBy === 'eqbucket') groups.sort((a, b) => b.key.localeCompare(a.key));
  return (
    <div className={s.scroll}>
      <table className={s.rows} aria-label={`${side.label} range`}>
        <caption className={s.who}>{side.label}</caption>
        <thead>
          <tr><th scope="col">{groupBy === 'classes' ? (side.rows[0]?.space === 'post' ? 'Tier' : 'Class') : 'Group'}</th><th scope="col">Reach (of dealt)</th><th scope="col">Share of range</th><th scope="col">≈ Combos</th><th scope="col">Equity</th></tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key}>
              <th scope="row">{g.label}{groupBy !== 'classes' ? <span className={s.dim}> · {g.n}</span> : null}</th>
              <td>{fmtPct(g.reach, 2)}</td>
              <td>
                <span className={s.share}><span className={s.shareBar} style={{ width: `${tot > 0 ? (g.reach / tot) * 100 : 0}%` }} /></span>
                {fmtPctSmart(tot > 0 ? g.reach / tot : 0)}
              </td>
              <td>≈ {fmtCombos(g.reach)}</td>
              <td>{g.eqW > 0 ? fmtPct(g.eqT / g.eqW, 1) : '—'}</td>
            </tr>
          ))}
          {groups.length === 0 && <tr><td colSpan={5} className={s.dim}>No hands reach this node.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

