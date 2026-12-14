// Detail panel (SPEC §2.3.7; WP3): the right rail of the Strategy tab with tabs Hand · Filters · Blockers · Node
// (`dt=`). Hand previews the hovered class and holds the pinned one; Filters edits `f=`; Blockers shows card removal on the
// opponent's next decision; Node lists node EV, certificates and notes.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DetailPanelProps, DetailTab, Drill, NodeNote, OffPathClass, StudyCtx } from '@contracts';
import { useRouter } from '@app';
import { DRILL_DISPLAY_DEFAULT, DRILL_HANDS_DEFAULT, DRILL_MODE_DEFAULT, encodeDrill } from '@data';
import { Button, Chip, EmptyState, Segmented, Tabs, TextField, Tooltip } from '@ds';
import { opponentEvNote, opponentNodeEv } from '@domain';
import { CertificateBadge, EstimateTag } from '@kit/honest';
import { DrawToolkit, KeptCores, isDrawToolkitNode } from '@kit/draw';
import { BlockersTab } from '../BlockersTab/index.tsx';
import { ExampleHands } from '../ExampleHands/index.tsx';
import { FILTER_PANEL_ID, FilterPanel, focusFilters } from '../FilterPanel/index.tsx';
import { usePublishStudyCtx } from '../read/lib/studyCtx.ts';
import { blockerRegion, parseHand } from '../read/lib/hand.ts';
import { useReadHover } from '../read/lib/hover.ts';
import { fmtCombos, fmtEv, fmtPct, fmtPctSmart, rowEvFacts, unweightedAggregate, UNWEIGHTED_TEXT, verdictText } from '../read/lib/model.ts';
import { parseFilter, serializeFilter, type ReadFilter } from '../read/lib/filters.ts';
import { opponentSeat, useReadModel, type ReadModel } from '../read/lib/useReadModel.ts';
import { usePinnedHand, type PinnedHand } from '../read/lib/usePinnedHand.ts';
import { MiniHand } from '../read/ui/MiniHand.tsx';
import { StratBar, Swatch } from '../read/ui/StratBar.tsx';
import s from './DetailPanel.module.css';

export interface DetailPanelExtraProps {
  /** "Train this class" (`T`), provided by the Study workspace. */
  onTrain?(rowKey: string): void;
  /** Link "Draw report for all pot types" (Node tab). */
  onDrawReport?(): void;
  /** Opens the shell's Draw Lab drawer (the shell owns `D`); without it the draw toolkit mounts its own drawer. */
  onDrawLab?(): void;
}

/** "Train this class" without a workspace callback: a spot drill on this line restricted to the class (drill builder). */
function trainClassDrill(ctx: StudyCtx, rowKey: string): Drill {
  const sol = ctx.sol;
  const tokens = ctx.q.line;
  const now = Date.now();
  return {
    id: `spot-${now.toString(36)}`, version: 1, name: `${tokens.length ? `Spot ${tokens.join('-')}` : 'Root spot'} · ${ctx.node.rows.find((r) => r.key === rowKey)?.label ?? rowKey}`,
    tags: ['from-study'], createdAt: now, updatedAt: now,
    sol: { family: sol.family, game: sol.game, fmt: sol.fmt, depths: [sol.depth], seats: sol.seats, src: sol.src },
    start: tokens.length ? { kind: 'line', tokens } : { kind: 'root' },
    hero: { seats: ctx.node.actor?.label ? [ctx.node.actor.label] : [], alternate: false },
    hands: { ...DRILL_HANDS_DEFAULT, classes: ctx.node.rows[0]?.space === 'pre' ? [rowKey] : [] },
    mode: { ...DRILL_MODE_DEFAULT, game: 'spot' },
    display: { ...DRILL_DISPLAY_DEFAULT },
  } as Drill;
}

/** EV basis caption (§5.3) with the family's fold baselines. */
export function evBasisText(ctx: StudyCtx, actor: string, opp: string): string {
  const base = `net bb for ${actor} from the start of the hand, vs ${opp}'s range at this node`;
  if (ctx.sol.family === 'td') return `${base} (SB fold = −0.50).`;
  if (ctx.sol.family === 'hu' && ctx.sol.src === 'full') return `${base} (LP root fold = 0; BB fold = −1.0 cash, −2.5 MTT).`;
  return `${base}.`;
}
const OFF_TAG = 'off-path EV (vs raw profile, not an equilibrium value)';

const TAB_LABEL: Record<DetailTab, string> = { hand: 'Hand', filters: 'Filters', blockers: 'Blockers', node: 'Node' };

export function DetailPanel({ ctx, tab, onTab, onTrain, onDrawReport, onDrawLab }: DetailPanelProps & DetailPanelExtraProps) {
  usePublishStudyCtx(ctx);
  const m = useReadModel(ctx);
  const { navigate } = useRouter();
  const train = onTrain ?? ((k: string) => navigate({ area: 'practice', page: 'drill-new', drill: encodeDrill(trainClassDrill(ctx, k)) }));
  const reportKind = ctx.sol.family === 'hu' && ctx.sol.src === 'full' ? 'pots' : ctx.adapter.capabilities.reports.includes('oppdraw') ? 'oppdraw' : null;
  const drawReport = onDrawReport ?? (reportKind
    ? () => navigate({ area: 'reports', kind: reportKind, params: { a: ctx.adapter.key, ...(ctx.q.line.length ? { n: ctx.q.line.join('-') } : {}) } })
    : undefined);
  // `F` (or the tab) opening Filters moves focus into the panel unless the user is on the tab strip (§2.3.7 "F focuses").
  const bodyRef = useRef<HTMLDivElement>(null);
  const prevTab = useRef(tab);
  useEffect(() => {
    if (prevTab.current !== tab && tab === 'filters') {
      const a = document.activeElement;
      const onTabs = !!a && a !== document.body && !!bodyRef.current?.parentElement?.contains(a) && !bodyRef.current.contains(a);
      if (!onTabs) requestAnimationFrame(() => { if (document.getElementById(FILTER_PANEL_ID)) focusFilters(); });
    }
    prevTab.current = tab;
  }, [tab]);
  const f = m.filter;
  const narrowing = !!(f.classes?.length || f.exclude?.length || f.kind?.length || f.actions?.length || f.mixedOnly || f.closeBb || f.keyRanks?.length || f.pattern);
  const badugi = ctx.sol.game === 'badugi';
  return (
    <div className={s.panel} data-test="detail-panel">
      <Tabs
        value={tab}
        onChange={(v) => onTab(v as DetailTab)}
        tabs={(['hand', 'filters', 'blockers', 'node'] as const).map((t) => ({
          value: t, label: TAB_LABEL[t],
          badge: t === 'filters' && narrowing ? '•' : undefined,
          disabled: t === 'blockers' && badugi, reason: t === 'blockers' && badugi ? 'No 4-card hand table ships for Badugi' : undefined,
        }))}
      />
      <div className={s.body} role="tabpanel" aria-label={TAB_LABEL[tab]} ref={bodyRef}>
        {tab === 'hand' && <HandTab ctx={ctx} m={m} onTrain={train} onDrawLab={onDrawLab} />}
        {tab === 'filters' && (
          <FilterPanel
            node={ctx.node}
            reach={m.reach}
            game={ctx.sol.game}
            value={f}
            hasEv={!!ctx.node.ev}
            fallbackToggle={ctx.adapter.seats.length > 2}
            onChange={(next) => ctx.setQuery({ filter: serializeFilter(next as ReadFilter) })}
          />
        )}
        {tab === 'blockers' && <BlockersPane ctx={ctx} />}
        {tab === 'node' && <NodeTab ctx={ctx} m={m} onDrawReport={drawReport} />}
      </div>
    </div>
  );
}

function BlockersPane({ ctx }: { ctx: StudyCtx }) {
  const opp = opponentSeat(ctx);
  if (opp == null) return <EmptyState icon="info" title="No opponent at this node" />;
  return (
    <BlockersTab
      ctx={ctx}
      oppSeat={opp}
      onSeat={(seat) => ctx.setQuery({ seat })}
      onPinRank={(r) => {
        const f = parseFilter(ctx.q.filter);
        const keys = f.keyRanks?.includes(r) ? f.keyRanks : [...(f.keyRanks ?? []), r];
        ctx.setQuery({ filter: serializeFilter({ ...f, keyRanks: keys }), detail: 'filters' });
      }}
    />
  );
}

// ───────────── Hand ─────────────
function HandTab({ ctx, m, onTrain, onDrawLab }: { ctx: StudyCtx; m: ReadModel; onTrain?(k: string): void; onDrawLab?(): void }) {
  const hovered = useReadHover();
  const hand = usePinnedHand(ctx);
  const node = ctx.node;
  const pinned = ctx.q.pinnedRow ?? null;
  // An exact hand whose class differs from the pinned class moves the pin (§2.3.7) once its lookup resolves.
  useEffect(() => {
    if (hand.status === 'ready' && hand.rowKey && hand.rowKey !== ctx.q.pinnedRow && node.rows.some((r) => r.key === hand.rowKey)) {
      ctx.setQuery({ pinnedRow: hand.rowKey });
    }
  }, [hand.status, hand.rowKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = hovered && hovered !== pinned ? hovered : pinned ?? hand.rowKey;
  const i = key ? node.rows.findIndex((r) => r.key === key) : -1;
  const row = i >= 0 ? node.rows[i] : null;
  const preview = !!hovered && hovered !== pinned;

  return (
    <div className={s.hand}>
      {!row ? (
        <EmptyState icon="pin" title="Hover or pin a class" body="Hover a tile to preview it here; click (or L) pins it. Paste an exact hand below to find its class." />
      ) : (
        <ClassDetail ctx={ctx} m={m} i={i} preview={preview} pinned={row.key === pinned} onTrain={onTrain} />
      )}
      {hand.status === 'ready' && hand.rowKey && hand.rowKey === pinned && (
        <p className={s.note} role="status">Pinned to {node.rows.find((r) => r.key === hand.rowKey)?.label ?? hand.rowKey}, the {node.rows[0]?.space === 'post' ? 'tier' : 'class'} of the exact hand.</p>
      )}
      <ExactHand ctx={ctx} hand={hand} />
      {isDrawToolkitNode(ctx) ? (
        <section className={s.sec} data-test="draw-toolkit">
          <DrawToolkit ctx={ctx} rowKey={row?.key ?? null} hand={hand.cards} dead={[]} onDrawLab={onDrawLab} />
        </section>
      ) : row && node.kind === 'draw' && row.space === 'pre' && ctx.sol.game !== 'badugi' ? (
        <section className={s.sec}>
          <KeptCores game={ctx.sol.game} rowKey={row.key} k={-1} label={row.label} />
        </section>
      ) : null}
      {row && row.space === 'pre' && <Examples ctx={ctx} rowKey={row.key} rowIndex={i} />}
    </div>
  );
}

function ClassDetail({ ctx, m, i, preview, pinned, onTrain }: { ctx: StudyCtx; m: ReadModel; i: number; preview: boolean; pinned: boolean; onTrain?(k: string): void }) {
  const node = ctx.node;
  const row = node.rows[i];
  const strat = node.strategy[i] ?? [];
  const status = node.rowStatus[i];
  const priors = ctx.adapter.priors();
  const reach = m.reach ? m.reach[i] : null;
  const facts = rowEvFacts(node, i);
  const off: OffPathClass = ctx.info.offPath;
  // §5.3: A / C nodes show "—"; B nodes show the raw-profile EVs dimmed with the off-path tag and no "best" badge.
  const evOk = !!node.ev && status === 'on' && off !== 'A' && off !== 'C';
  const dimEv = off === 'B';
  const actor = node.actor?.label ?? 'the actor';
  const opp = ctx.adapter.seats.find((x) => x.idx === opponentSeat(ctx))?.label ?? 'the opponent';
  const pot = node.potBb;
  const unit = m.evUnit;

  return (
    <section className={s.sec} data-test="hand-detail" data-row={row.key}>
      <header className={s.classHead}>
        <div className={s.classTitle}>
          <span className={s.className}>{row.label}</span>
          <span className={s.short}>{row.short}</span>
          {pinned && <Chip selected onRemove={() => ctx.setQuery({ pinnedRow: undefined })}>pinned</Chip>}
          {preview && <span className={s.previewTag}>preview</span>}
        </div>
        {onTrain && status === 'on' && <Button size="sm" variant="secondary" kbd="T" onClick={() => onTrain(row.key)}>Train this class</Button>}
      </header>
      <dl className={s.stats}>
        {priors && row.space === 'pre' && <div><dt>Hands</dt><dd>{fmtPct(priors[i] ?? 0)} of dealt</dd></div>}
        {reach != null && <div><dt>Reach here</dt><dd>{fmtReach(reach)}</dd></div>}
        {reach != null && <div><dt>Combos</dt><dd>≈ {fmtCombos(reach)} <EstimateTag kind="approx" /></dd></div>}
      </dl>
      {status === 'impossible' ? <p className={s.note}>Impossible class: weight 0 in this deal distribution.</p>
        : status === 'off' ? <p className={s.note}>Not in range at this node (reach ≈ 0). The listed strategy is the solver's unreached default.</p>
          : status === 'fallback' ? <p className={s.note}>Fallback row: never visited by the solver; uniform over legal actions.</p> : null}
      {status !== 'impossible' && (
        <>
          <p className={s.cap}>Strategy (class-level: every hand in {row.label} plays this mix)</p>
          <StratBar actions={node.actions} values={strat} height={14} ariaLabel={`${row.label} strategy`} muted={status !== 'on'} />
          <table className={s.mix}>
            <tbody>
              {node.actions.map((a, ai) => {
                const ev = evOk ? node.ev?.[i]?.[ai] : null;
                const has = ev != null && Number.isFinite(ev);
                const best = evOk && facts.best === ai;
                const d = has && facts.evBest != null ? (ev as number) - facts.evBest : null;
                return (
                  <tr key={a.key} data-best={best && !dimEv ? '' : undefined}>
                    <th scope="row"><Swatch action={a} size={10} /> {a.label}</th>
                    <td className={s.num}>{fmtPctSmart(strat[ai] ?? 0)}</td>
                    {node.ev && <td className={s.num} data-dim={dimEv ? '' : undefined}>{has ? `EV ${fmtEv(ev, unit, pot)}` : '—'}</td>}
                    {node.ev && (
                      <td className={s.delta} data-dim={dimEv ? '' : undefined}>
                        {best ? <span className={s.best} data-muted={dimEv ? '' : undefined}>{dimEv ? 'top (raw)' : 'best'}</span> : d != null ? <>Δ {fmtEv(d, unit, pot)}{pot && unit === 'bb' ? <span className={s.dim}> ({(Math.abs(d) / pot * 100).toFixed(1)}% pot)</span> : null}</> : ''}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className={s.verdict} data-test="verdict">{verdictText(node.actions, strat)}{facts.indifferent ? <span className={s.dim}> · ≈ indifferent (top two within 0.05 bb)</span> : null}</p>
          {node.ev && dimEv && <p className={s.offTag} data-test="offpath-ev-tag">{OFF_TAG}</p>}
          {node.ev && (off === 'A' || off === 'C') && <p className={s.note}>EV not shown: no equilibrium value exists at this off-path node.</p>}
          {node.ev ? (
            <p className={s.cap}>EV basis: {evBasisText(ctx, actor, opp)}{evOk && !dimEv && facts.mixLoss != null && facts.mixLoss > 0.005 ? ` Mix gives up ${fmtEv(facts.mixLoss, unit, pot)} vs best.` : ''}</p>
          ) : (
            <p className={s.cap}>No per-class EV in this solution; frequencies only.</p>
          )}
        </>
      )}
    </section>
  );
}

function ExactHand({ ctx, hand }: { ctx: StudyCtx; hand: PinnedHand }) {
  const game = ctx.sol.game;
  const [draft, setDraft] = useState<{ src: string | undefined; text: string }>({ src: ctx.q.pinnedHand, text: ctx.q.pinnedHand ?? '' });
  const text = draft.src === ctx.q.pinnedHand ? draft.text : ctx.q.pinnedHand ?? '';
  const setText = (v: string) => setDraft({ src: ctx.q.pinnedHand, text: v });
  const parsed = text ? parseHand(text, game === 'badugi' ? 4 : 5) : null;
  const region = blockerRegion(game);
  const apply = () => { if (parsed) ctx.setQuery({ pinnedHand: parsed.join('') }); };
  return (
    <section className={s.sec} data-test="exact-hand">
      <h3 className={s.h}>Exact hand</h3>
      {game === 'badugi' ? <p className={s.note}>Exact-hand lookup not available for Badugi (no classifier ships).</p> : (
        <>
          <div className={s.row}>
            <TextField
              value={text}
              onChange={setText}
              onEnter={apply}
              mono
              placeholder="e.g. 9s7d5c4h2c"
              error={text && !parsed ? 'Five distinct cards, like 9s7d5c4h2c' : undefined}
              ariaLabel="Exact hand"
            />
            <Button size="sm" variant="secondary" disabled={!parsed} onClick={apply}>Look up</Button>
            {ctx.q.pinnedHand && <Button size="sm" variant="ghost" onClick={() => ctx.setQuery({ pinnedHand: undefined })}>Clear</Button>}
          </div>
          {hand.cards && (
            <div className={s.handLine}>
              <MiniHand cards={hand.cards} />
              {hand.status === 'loading' && <span className={s.dim} role="status">Looking up…</span>}
              {hand.status === 'error' && <span className={s.dim}>Lookup unavailable{hand.error && /NotImplemented/.test(hand.error) ? ' in this build yet' : ''}.</span>}
              {hand.status === 'ready' && (
                <span>
                  → class <b>{hand.classLabel ?? '—'}</b> ✔
                  {hand.tierLabel && <> · tier if pat: <b>{hand.tierLabel}</b></>}
                </span>
              )}
              {hand.blocker && region && (
                <Tooltip content={`Blocker tier = number of the hand's 5 cards in ${region.label} (0…4, where 4 means 4+)`}>
                  <span className={s.blk} tabIndex={0}>
                    blocker tier {hand.blocker.tier}{hand.blocker.ranks.length ? ` (${hand.blocker.ranks.map((r) => (r === 'T' ? '10' : r)).join(', ')} lie in ${region.label})` : ''}
                  </span>
                </Tooltip>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Examples({ ctx, rowKey, rowIndex }: { ctx: StudyCtx; rowKey: string; rowIndex: number }) {
  // Typical (random hands of the class from the hand table, real suits) by default: the worst-playable lists use canonical
  // suits and many render as flushes or straight flushes, which are busted hands in lowball.
  const [mode, setMode] = useState<'typical' | 'worst'>('typical');
  if (ctx.sol.game === 'badugi') return null;
  return (
    <section className={s.sec}>
      <div className={s.secHead}>
        <h3 className={s.h}>Examples</h3>
        <Segmented size="sm" ariaLabel="Example kind" value={mode} onChange={(v) => setMode(v as 'typical' | 'worst')} options={[{ value: 'typical', label: 'Typical' }, { value: 'worst', label: 'Worst playable' }]} />
      </div>
      <ExampleHands game={ctx.sol.game} rowKey={rowKey} mode={mode} seed={1} rowIndex={rowIndex} space="pre" count={8} />
    </section>
  );
}

// ───────────── Node ─────────────
const NOTE_TAG: Record<NodeNote, { kind: 'model' | 'est' | 'pooled' | 'borrowed' | 'preview' | 'approx'; text: string }> = {
  'srp-only': { kind: 'est', text: 'Single-raised pots only at this depth.' },
  'ip-averaged-over-oop-draw': { kind: 'pooled', text: "IP's mix is averaged over the opponent's draw counts." },
  'pooled-summary': { kind: 'pooled', text: 'Pooled across every node of this street type.' },
  'flat-table-merged-sizes': { kind: 'est', text: 'Flat table: bet sizes are merged.' },
  'legacy-purified': { kind: 'est', text: 'Legacy file: mixes below the purification threshold were removed by the loader.' },
  'raw-tree-not-purified': { kind: 'est', text: 'Raw solver tree: small frequencies are not purified.' },
  'class-level-abstraction': { kind: 'est', text: 'Class-level abstraction: every hand of a class plays one strategy.' },
  'post-tier-model': { kind: 'model', text: 'Post-draw rows are made-hand tiers; reach comes from the card model.' },
  'pruned-actions-present': { kind: 'est', text: 'Some actions lead to lines that are not exported (⌀).' },
  'all-actions-pruned': { kind: 'est', text: 'Every continuation of this node is pruned.' },
  'late-draw-pat-only': { kind: 'est', text: 'Later draws are modelled as pat-only.' },
  'mw-equity-leaf': { kind: 'model', text: 'A closed pot here ends at the all-in draw-equity leaf (no post-draw betting in this pot).' },
  'mw-pruned-children': { kind: 'est', text: 'Some actions continue in the solver but are not exported (⌀, low reach); they are not hand ends.' },
  'borrowed-priors': { kind: 'borrowed', text: 'Class priors borrowed from the heads-up deal distribution.' },
  'borrowed-post-model': { kind: 'borrowed', text: 'Post-draw card model borrowed from a related game.' },
  'no-priors': { kind: 'est', text: 'No class priors ship for this game: tiles are unweighted.' },
  preview: { kind: 'preview', text: 'Preflop + draw solve shown while the full tree loads.' },
};

/** Reach as "45.74% of dealt": two decimals, clamped to [0, 100%] (rounded priors must never read as more than all hands). */
function fmtReach(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return `${fmtPct(Math.min(1, Math.max(0, x)), 2)} of dealt`;
}

function NodeTab({ ctx, m, onDrawReport }: { ctx: StudyCtx; m: ReadModel; onDrawReport?(): void }) {
  const node = ctx.node;
  const certs = useMemo(() => ctx.adapter.certificates.filter((c) => c.scope === 'node' || c.scope === 'solution'), [ctx.adapter]);
  const seats = ctx.info.reachBySeat;
  // One source for the actor's reach: the per-seat value (the same number the seat list and the infobox show), else the
  // read model's on-row total when the derive layer has no seat reach.
  const actorEntry = seats.find((x) => x.seat === node.actor?.seat && Number.isFinite(x.reach));
  const actorReach = actorEntry ? actorEntry.reach : m.reachTotal;
  const actorModel = !!actorEntry?.model;
  const off = ctx.info.offPath;
  const evShown = off !== 'A' && off !== 'C';
  // Node EV per player, net bb from hand start. The two EVs sum to the dead money neither player posted: +0.5 bb
  // (the dead SB) in HU full-hand trees, 0 in TD; see `huEvSum`. Families without that identity show the actor only.
  const actorLabel = node.actor?.label ?? 'actor';
  // No class priors (Badugi TD): the equal-weight average is not a node value, so no node EV (m.nodeEv is null)
  const unweighted = unweightedAggregate(node, m.reach);
  const nodeEvRows: { label: string; ev: number | null; derived: boolean }[] = node.ev ? [{ label: actorLabel, ev: m.nodeEv, derived: false }] : [];
  const oppEvNote = opponentEvNote(ctx.sol.family, ctx.sol.src);
  if (node.ev && ctx.adapter.seats.length === 2) {
    const other = ctx.adapter.seats.find((x) => x.idx !== node.actor?.seat);
    const ev = opponentNodeEv(ctx.sol.family, ctx.sol.src, m.nodeEv);
    if (other && (ev != null || m.nodeEv == null)) nodeEvRows.push({ label: other.label, ev, derived: true });
  }
  return (
    <div className={s.nodeTab} data-test="node-tab">
      <section className={s.sec}>
        <h3 className={s.h}>Node {node.id}</h3>
        <dl className={s.kv}>
          <div><dt>To act</dt><dd>{node.actor?.label ?? '—'}{ctx.info.position ? ` (${ctx.info.position})` : ''}</dd></div>
          {node.potBb != null && <div><dt>Pot</dt><dd>{node.potBb.toFixed(1)} bb</dd></div>}
          {ctx.info.toCallBb != null && ctx.info.toCallBb > 0 && <div><dt>To call</dt><dd>{ctx.info.toCallBb.toFixed(1)} bb</dd></div>}
          {ctx.info.effStackBb != null && <div><dt>Eff. stack</dt><dd>{ctx.info.effStackBb} bb</dd></div>}
          {nodeEvRows.map((x) => (
            <div key={x.label}>
              <dt>Node EV ({x.label})</dt>
              <dd data-dim={off === 'B' ? '' : undefined}>{x.ev != null && evShown ? fmtEv(x.ev, m.evUnit, node.potBb) : '—'}{unweighted && x.ev == null && <> <span className={s.dim}>needs class priors</span> <EstimateTag kind="est" detail={UNWEIGHTED_TEXT} /></>}{x.derived && x.ev != null && evShown ? <span className={s.dim} title="Both node EVs are net bb from the start of the hand; together they equal the money neither player posted."> ({oppEvNote})</span> : null}</dd>
            </div>
          ))}
          {actorReach != null && <div><dt>Reach</dt><dd>{fmtReach(actorReach)}{actorModel && <> <EstimateTag kind="model" /></>}</dd></div>}
        </dl>
        {seats.length > 0 && (
          <ul className={s.seatList}>
            {seats.map((x) => (
              <li key={x.seat}>
                <span>{x.label}</span>
                <span className={s.num}>{fmtReach(x.reach)}</span>
                {x.model && <EstimateTag kind="model" />}
              </li>
            ))}
          </ul>
        )}
        {!node.ev && <p className={s.note}>No per-class EV in this solution.</p>}
        {node.ev && off === 'B' && <p className={s.offTag}>{OFF_TAG}</p>}
        {node.ev && <p className={s.cap}>EV = {evBasisText(ctx, node.actor?.label ?? 'the actor', ctx.adapter.seats.find((x) => x.idx === opponentSeat(ctx))?.label ?? 'the opponent')}{ctx.info.anteNote ? ' MTT: the 1.5 bb big-blind ante is dead money.' : ''}</p>}
      </section>
      {certs.length > 0 && (
        <section className={s.sec}>
          <h3 className={s.h}>Quality</h3>
          <div className={s.certs}>{certs.map((c) => <CertificateBadge key={c.id} cert={c} />)}</div>
        </section>
      )}
      {node.notes.length > 0 && (
        <section className={s.sec}>
          <h3 className={s.h}>Notes</h3>
          <ul className={s.notes}>
            {node.notes.map((n) => (
              <li key={n}><EstimateTag kind={NOTE_TAG[n]?.kind ?? 'est'} detail={NOTE_TAG[n]?.text} /> <span>{NOTE_TAG[n]?.text ?? n}</span></li>
            ))}
          </ul>
        </section>
      )}
      {node.kind === 'draw' && onDrawReport && (
        <button type="button" className={s.link} onClick={onDrawReport}>Draw report for all pot types →</button>
      )}
    </div>
  );
}
