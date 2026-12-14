// Review › Review a hand › Wizard (SPEC §2.10.3). Owner: WP6.
// 1 solution (SolutionPicker) · 2 seat · 3 cards (CardPicker, or a class when entering class-level) · 4 line: the
// current node's actions as buttons (custom sizes allowed; they map to the nearest size and are labelled "matched size:
// Bet 75% (you: 70%)"), the hero's discards and drawn cards at each hero draw · 5 Analyze. The state lives in the URL
// (`wizardToParams`), so a wizard is a shareable link. Analysis and saving go through the route's `ReviewEngine`.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HandRecord, NodeView, SolutionId, TreeAdapter } from '@contracts';
import { useCatalog } from '@app';
import { Banner, Button, CardPicker, Hand, Segmented, Select, TextField } from '@ds';
import { handSize, seatLabels, solutionKey } from '@domain';
import { SolutionPicker } from '@kit/nav';
import { AnalysisView } from './AnalysisView.tsx';
import { rowLong, solLong } from './format.ts';
import type { ReviewAnalysis, ReviewEngine } from './types.ts';
import {
  cardsAfter, drawCountOf, drawIssues, heroClassOf, heroDrawSteps, heroTierAfter, parseLineText, recordDraws, type WizardDraw, type WizardValue,
} from './wizardModel.ts';
import r from './review.module.css';
import s from './ReviewWizard.module.css';

export interface ReviewWizardProps {
  value: WizardValue;
  onChange(v: WizardValue): void;
  engine: ReviewEngine;
  /** Hand id reused across re-analyses (a re-run overwrites the saved hand). */
  handId: string;
  rawText?: string;
  /** "(hero)" marks of a pasted hand (per written token of `line`); applied while the line is unchanged. */
  heroFlags?: { line: string; flags: boolean[] };
  onDone?(hand: HandRecord): void;
  onOpenHand?(id: string): void;
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; adapter: TreeAdapter };

function useAdapter(engine: ReviewEngine, sol: SolutionId): [Load, () => void] {
  const key = solutionKey(sol);
  const [res, setRes] = useState<{ key: string; load: Load }>({ key: '', load: { state: 'loading' } });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    engine.adapter(sol).then(
      (adapter) => { if (live) setRes({ key, load: { state: 'ready', adapter } }); },
      (e: unknown) => { if (live) setRes({ key, load: { state: 'error', message: e instanceof Error ? e.message : String(e) } }); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, engine]);
  return [res.key === key ? res.load : { state: 'loading' }, () => setAttempt((n) => n + 1)];
}

function Step({ n, title, done, children, aside }: { n: number; title: string; done?: boolean; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className={s.step} data-done={done ? '' : undefined} aria-labelledby={`wz-step-${n}`}>
      <header className={s.stepHead}>
        <span className={s.stepN} aria-hidden>{done ? '✓' : n}</span>
        <h3 id={`wz-step-${n}`} className={s.stepTitle}>{title}</h3>
        {aside && <span className={s.stepAside}>{aside}</span>}
      </header>
      <div className={s.stepBody}>{children}</div>
    </section>
  );
}

/** Wall-clock time of an analysis (outside render). */
const now = () => Date.now();

function tokenFor(kind: 'b' | 'r', v: string): string | null {
  const x = Number(v);
  if (!Number.isFinite(x) || x <= 0) return null;
  return `${kind}${Math.round(x * 100) / 100}`;
}

export function ReviewWizard({ value: v, onChange, engine, handId, rawText, heroFlags, onDone, onOpenHand }: ReviewWizardProps) {
  const catalog = useCatalog(['hu', 'mw', 'rc', 'td']);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [load, retry] = useAdapter(engine, v.sol);
  const [lineText, setLineText] = useState(v.line.join('-'));
  const [lineBad, setLineBad] = useState<string | null>(null);
  const [syncedLine, setSyncedLine] = useState(v.line.join('-'));
  if (syncedLine !== v.line.join('-')) { setSyncedLine(v.line.join('-')); setLineText(v.line.join('-')); setLineBad(null); }
  const [custom, setCustom] = useState('');
  const [result, setResult] = useState<ReviewAnalysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const game = v.sol.game;
  const labels = seatLabels(v.sol);
  const set = (p: Partial<WizardValue>) => { setResult(null); onChange({ ...v, ...p }); };

  const adapter = load.state === 'ready' ? load.adapter : null;
  const walk = useMemo(() => (adapter ? engine.walk(adapter, v.line) : null), [adapter, engine, v.line]);
  // the placed line: `@POS` written in a pasted multiway line expands to the folds it stands for
  const line = walk ? walk.line : v.line;
  const nextNode: NodeView | null = useMemo(() => {
    if (!adapter || !walk) return null;
    if (walk.consumed < walk.line.length) return null;
    if (walk.actions.length === 0) return adapter.node(adapter.rootId);
    const last = walk.actions[walk.actions.length - 1];
    // off-path children ('empty': no row of their actor is on) are tree nodes too: real hands go there
    return (last.child.state === 'node' || last.child.state === 'empty') && last.child.id ? adapter.node(last.child.id) : null;
  }, [adapter, walk]);
  const endState = walk && walk.consumed === line.length && walk.actions.length > 0 ? walk.actions[walk.actions.length - 1].child.state : null;
  const heroDrawIdx = walk ? heroDrawSteps(walk.nodes, line, v.seat) : [];
  const heroDrawTokens = heroDrawIdx.map((i) => line[i]);
  const cls = heroClassOf(game, v);
  const preRows = adapter ? adapter.rowsFor('pre') : [];
  const postRows = adapter ? adapter.rowsFor('post') : [];
  const issues = drawIssues(v, heroDrawTokens);
  const size = handSize(game);

  const take = (tok: string) => set({ line: [...line, tok] });
  const undo = () => {
    const draws = heroDrawIdx[heroDrawIdx.length - 1] === line.length - 1 ? v.draws.slice(0, heroDrawIdx.length - 1) : v.draws;
    set({ line: line.slice(0, -1), draws });
  };
  const commitLineText = (t: string) => {
    setLineText(t);
    const p = parseLineText(t);
    setLineBad(p.bad);
    if (!p.bad) set({ line: p.tokens });
  };
  const setDraw = (k: number, d: WizardDraw) => {
    const draws = [...v.draws];
    while (draws.length < k) draws.push({ discarded: [], drawn: [] });
    draws[k] = d;
    set({ draws });
  };
  const setTier = (k: number, t: string | null) => {
    const tiers = [...v.tiers];
    while (tiers.length <= k) tiers.push(null);
    tiers[k] = t;
    set({ tiers });
  };

  const analyze = async () => {
    if (!walk) return;
    setBusy(true);
    setError(null);
    try {
      const res = await engine.analyze({
        id: handId, source: v.src, sol: v.sol, heroSeat: v.seat, heroCards: v.cards.length === size ? v.cards : null,
        heroClass: cls, heroTiers: heroDrawTokens.map((_, k) => heroTierAfter(game, v, k + 1, heroDrawTokens)),
        line, draws: recordDraws(v, heroDrawIdx, line), at: now(), ...(rawText ? { rawText } : {}),
        ...(heroFlags && heroFlags.line === v.line.join('-') ? { heroFlags: walk.src.map((k) => heroFlags.flags[k] ?? true) } : {}),
      });
      setResult(res);
      if (res.status !== 'unsupported') {
        await engine.save([res.hand]);
        onDone?.(res.hand);
      }
      requestAnimationFrame(() => resultRef.current?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const nextIsHero = nextNode?.actor?.seat === v.seat;
  const aggressive = nextNode?.actions.filter((a) => a.family === 'aggressive') ?? [];
  const customKind: 'b' | 'r' | null = aggressive.length === 0 ? null : aggressive.some((a) => a.potPct != null && a.token.startsWith('b')) || aggressive.some((a) => a.key.startsWith('bet')) ? 'b' : 'r';
  const customTok = customKind ? tokenFor(customKind, custom) : null;

  return (
    <div className={s.root}>
      {v.src === 'paste' && <Banner kind="info" title="Pre-filled from a pasted hand" body="Check the solution, seat, cards and line, then press Analyze." />}

      <Step n={1} title="Solution" done>
        <div className={s.row}>
          <span className={s.solName}>{solLong(v.sol)}</span>
          <Button size="sm" variant="secondary" kbd="O" onClick={() => setPickerOpen(true)}>Change</Button>
        </div>
        <SolutionPicker open={pickerOpen} initial={v.sol} catalog={catalog} certificatesSeen={{}} onClose={() => setPickerOpen(false)}
          onOpen={(sol) => { setPickerOpen(false); set({ sol, seat: 0, line: [], draws: [], tiers: [], cls: null }); }} />
        {load.state === 'error' && (
          <Banner kind="error" title="This solution could not be loaded" body={load.message} action={{ label: 'Retry', run: retry }} />
        )}
      </Step>

      <Step n={2} title="Your seat" done>
        <Segmented ariaLabel="Your seat" value={String(v.seat)} options={labels.map((l, i) => ({ value: String(i), label: l }))}
          onChange={(x) => set({ seat: Number(x), draws: [], tiers: [] })} />
      </Step>

      <Step n={3} title="Your cards" done={v.cards.length === size || !!v.cls}
        aside={cls ? <span>Class <strong>{rowLong(game, cls)}</strong></span> : null}>
        <CardPicker value={v.cards} max={size as 4 | 5} game={game} layout="compact" onChange={(cards) => set({ cards, cls: null })} />
        {(v.cards.length !== size || heroClassOf(game, { ...v, cls: null }) == null) && preRows.length > 0 && (
          <div className={s.row}>
            <span className={r.dim}>{v.cards.length === size ? 'No instant classifier for this game: pick your class' : 'Or enter class-level:'}</span>
            <Select ariaLabel="Your class" value={v.cls ?? ''} onChange={(x) => set({ cls: x || null })}
              options={[{ value: '', label: '— from cards —' }, ...preRows.map((row) => ({ value: row.key, label: row.label }))]} />
          </div>
        )}
      </Step>

      <Step n={4} title="The line" done={line.length > 0 && (endState === 'terminal' || endState === 'closed')}
        aside={<span className={r.mono}>{line.length} action{line.length === 1 ? '' : 's'}</span>}>
        <TextField mono ariaLabel="Line" value={lineText} onChange={commitLineText} placeholder="r-c-d2-p (or click the actions below)"
          error={lineBad ? `"${lineBad}" is not a line token` : undefined} />
        {load.state === 'loading' && <p className={r.dim}>Loading the tree…</p>}
        {walk && (
          <ol className={s.lineSteps} aria-label="Line steps">
            {line.map((tok, i) => {
              const node = walk.nodes[i];
              const a = walk.actions[i];
              const placed = i < walk.consumed;
              const hero = node?.actor?.seat === v.seat;
              const drawK = heroDrawIdx.indexOf(i);
              return (
                <li key={i} className={s.lineStep} data-hero={hero ? '' : undefined} data-outside={placed ? undefined : ''}>
                  <span className={s.who}>{node?.actor?.label ?? (placed ? '' : '?')}{hero ? ' (you)' : ''}</span>
                  <span className={s.what}>{placed && a ? a.label : <span className={r.neg}>{tok}: not in the solved tree</span>}</span>
                  {placed && a && a.token !== tok && /^[rb]\d/.test(tok) && <span className={s.matched}>matched size</span>}
                  {drawK >= 0 && v.cards.length === size && (
                    <DrawEditor cards={cardsAfter(v, drawK, heroDrawTokens) ?? v.cards} count={drawCountOf(tok)} value={v.draws[drawK] ?? { discarded: [], drawn: [] }} onChange={(d) => setDraw(drawK, d)} />
                  )}
                  {drawK >= 0 && postRows.length > 0 && (v.cards.length !== size || !heroTierAfter(game, { ...v, tiers: [] }, drawK + 1, heroDrawTokens)) && (
                    <span className={s.tierPick}>
                      <span className={r.dim}>Hand after the draw</span>
                      <Select ariaLabel={`Your hand after draw ${drawK + 1}`} value={v.tiers[drawK] ?? ''} onChange={(x) => setTier(drawK, x || null)}
                        options={[{ value: '', label: '— unknown —' }, ...postRows.map((row) => ({ value: row.key, label: row.label }))]} />
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {issues.length > 0 && <ul className={s.issues}>{issues.map((x) => <li key={x}>{x}</li>)}</ul>}
        {nextNode && nextNode.kind !== 'terminal' && (
          <div className={s.next}>
            <span className={s.nextWho}>{nextNode.actor?.label ?? 'Next'}{nextIsHero ? ' (you)' : ''} to act{nextNode.kind === 'draw' ? ' · draw' : ''}</span>
            <div className={s.actions} role="group" aria-label="Next action">
              {nextNode.actions.map((a) => (
                <Button key={a.key} size="sm" variant={nextIsHero ? 'secondary' : 'ghost'} onClick={() => take(a.token)}
                  title={a.child.state === 'empty' ? 'Off-path: no class plays on from here in equilibrium (steps after it stay ungraded)' : undefined}>
                  {a.label}{a.child.state === 'empty' && <span className={s.offTag}> · off-path</span>}
                </Button>
              ))}
            </div>
            {customKind && (
              <div className={s.custom}>
                <TextField ariaLabel={customKind === 'b' ? 'Custom bet, % of pot' : 'Custom raise, to bb'} value={custom} onChange={setCustom}
                  placeholder="Other size" suffix={customKind === 'b' ? '% pot' : 'bb'} mono
                  onEnter={() => { if (customTok) { take(customTok); setCustom(''); } }} />
                <Button size="sm" variant="ghost" disabled={!customTok} disabledReason="Enter a size" onClick={() => { if (customTok) { take(customTok); setCustom(''); } }}>Add</Button>
              </div>
            )}
          </div>
        )}
        {endState === 'terminal' && <p className={r.dim}>The hand is over.</p>}
        {endState === 'closed' && <p className={r.dim}>The solved tree ends here.</p>}
        {endState === 'pruned' && <p className={r.dim}>The line continues in the solver but is not exported here (low reach); later steps stay ungraded.</p>}
        {walk && walk.consumed < line.length && (
          <Banner kind="warn" title="The line leaves the solved tree" body={`From step ${walk.consumed + 1} ("${line[walk.consumed]}") the steps are not in this solution; they stay ungraded.`} />
        )}
        <div className={s.row}>
          <Button size="sm" variant="ghost" icon="undo" disabled={line.length === 0} onClick={undo}>Undo step</Button>
          <Button size="sm" variant="ghost" icon="close" disabled={line.length === 0} onClick={() => set({ line: [], draws: [], tiers: [] })}>Clear line</Button>
        </div>
      </Step>

      <Step n={5} title="Analyze">
        <div className={s.row}>
          <Button variant="primary" kbd="Enter" loading={busy} disabled={!walk || line.length === 0} disabledReason={!walk ? 'Load the solution first' : 'Enter the line first'} onClick={analyze}>Analyze</Button>
          <span className={r.dim}>Each of your decisions is graded against the solver; the hand is saved to Review › Hands.</span>
        </div>
        {error && <Banner kind="error" title="Analysis failed" body={error} />}
        {result && (
          <div ref={resultRef} tabIndex={-1} className={s.result}>
            <AnalysisView result={result} onOpen={onOpenHand} />
          </div>
        )}
      </Step>
    </div>
  );
}

function DrawEditor({ cards, count, value, onChange }: { cards: string[]; count: number; value: WizardDraw; onChange(d: WizardDraw): void }) {
  const [drawnText, setDrawnText] = useState(value.drawn.join(' '));
  if (count === 0) return null;
  const marks = cards.map((c) => value.discarded.includes(c));
  const toggle = (i: number) => {
    const c = cards[i];
    const discarded = value.discarded.includes(c) ? value.discarded.filter((x) => x !== c) : [...value.discarded, c];
    onChange({ ...value, discarded });
  };
  const parsed = (drawnText.match(/[2-9TJQKA][cdhs]/gi) ?? []).map((c) => c[0].toUpperCase() + c[1].toLowerCase());
  return (
    <span className={s.drawEdit}>
      <Hand cards={cards} size="sm" discards={marks} onToggle={toggle} label={<span className={r.dim}>Discards (optional): {value.discarded.length}/{count}</span>} />
      <TextField ariaLabel="Cards drawn (optional)" mono value={drawnText} placeholder={`${count} drawn card${count === 1 ? '' : 's'}`}
        onChange={(t) => {
          setDrawnText(t);
          const cs = (t.match(/[2-9TJQKA][cdhs]/gi) ?? []).map((c) => c[0].toUpperCase() + c[1].toLowerCase());
          onChange({ ...value, drawn: cs });
        }}
        error={parsed.length > count ? `${count} card${count === 1 ? '' : 's'} at most` : undefined} />
    </span>
  );
}

