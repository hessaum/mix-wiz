// Lab › Equity (SPEC §2.8): Situation → Questions → Run. The URL is the source of truth (every edit rewrites the
// params with replaceState); results, history and the focused player are local. Owner: WP8.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EquityRequest, EquityResult, GameSlug, PlayerSpec, Question, SavedRange } from '@contracts';
import { useHotkeys, useMemory, useRouter, useToast } from '@app';
import { Banner, Button, EmptyState, IconButton, Segmented, TextField, Toggle, Tooltip } from '@ds';
import {
  CLASS_CATALOG, GAMES, POST_LABELS, SHORT, appendClassTerm, parseCards, tryCardId, filePrefix, gameLabel, handSize,
  oppDrawLabels, parseHandDsl, type DslClass,
} from '@domain';
import { evalSupported } from '@domain';
import { call, isAbortError, loadCardModel, loadEquityResearch, researchCertificate, useResource } from '@data';
import { CatchMap } from '@kit/draw';
import { CertificateBadge, EstimateTag, researchText } from '@kit/honest';
import {
  LibraryDrawer, PlayerRow, QuestionChips, RangeComposition, RequireClauses, ResultPanel, classSwatch, copyText, drillFor, fmtPct, labResultCertificate,
  isZeroWeightClass, macrosFor, tierSwatch, trainRoute, useSavedRanges, type PlayerCount,
} from '@kit/lab';
import {
  BUDGETS, MAX_PLAYERS, QUESTIONS, autoRunOn, buildRequest, effectivePolicy, engineResolvedKeep, isInputError, knownCards, labBlocker, labParams, maxDraws,
  parseLabParams, policyHeader, policyText, predictExact, queryText, type Budget, type LabState, type Method,
} from './spec.ts';
import { nextDrawCells } from './nextDraw.ts';
import { EMPTY_COUNT, useDslCount, type DslCountState } from './useDslCount.ts';
import { pushHistory, useLabHistory } from './history.ts';
import s from './Lab.module.css';

const FOCUS_KEYS = [1, 2, 3, 4, 5, 6];
const SPLIT_GAMES: readonly GameSlug[] = ['badeucy', 'badacey', 'archie'];

const PRESETS: { label: string; params: Record<string, string> }[] = [
  { label: 'Pat 8 vs 1-card to 7', params: { g: 'deuce', p1: 'c:pat8', p2: 'c:draw1_7', dr: '1', seed: '1' } },
  { label: 'Badeucy scoop check', params: { g: 'badeucy', p1: 'c:pre0', p2: 'c:pre3,pre4', dr: '1', q: 'equity,tiers', seed: '1' } },
  { label: '7-5-4-3 draw vs pat 9', params: { g: 'deuce', p1: 'h:7s5d4c3h/9s', p2: 'c:pat9', dr: '1', seed: '1' } },
];

function classesOf(game: GameSlug): DslClass[] {
  return (CLASS_CATALOG[game] ?? []).map((c, i) => ({ slug: c.slug, label: c.label, short: SHORT[game]?.[i] }));
}
/** DSL text a player's count / composition is read from (hands and Study nodes have none). */
function dslTextOf(p: PlayerSpec): string | null {
  if (p.kind === 'range') return p.text;
  if (p.kind === 'classes') return p.classes.length ? p.classes.map((c) => `#${c.key}${c.weight !== 1 ? `@${c.weight}` : ''}`).join(',') : null;
  return null;
}
/** Enter runs the Lab from anywhere except text fields (the hotkey registry skips those; they run through onEnter) and
 *  open popovers / menus, where Enter belongs to the widget. The hotkey calls preventDefault, so a focused button is
 *  not also activated. */
const inWidget = (): boolean => {
  const a = typeof document !== 'undefined' ? document.activeElement : null;
  return !!a?.closest?.('[role="dialog"], [role="menu"], [role="listbox"], [data-popover]');
};

/** Range-text errors per player (the same check the Run button and the Enter hotkey use). */
function rangeErrorsOf(players: readonly PlayerSpec[], game: GameSlug, classes: DslClass[], macros: Record<string, string>): Record<number, { message: string; at: number } | undefined> {
  const out: Record<number, { message: string; at: number } | undefined> = {};
  players.forEach((p, i) => {
    const text = dslTextOf(p);
    if (!text || !text.trim()) return;
    const r = parseHandDsl(text, game, { classes, macros });
    if (!r.ok) out[i] = { message: r.error, at: p.kind === 'range' ? r.at : -1 };
  });
  return out;
}
const errorMessages = (e: Record<number, { message: string } | undefined>): Record<number, string | undefined> =>
  Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v?.message]));

/** Every run keeps the situation that produced it (`st`), so a greyed or stopped result is labelled with its own inputs. */
type RunState =
  | { status: 'idle' }
  | { status: 'running'; sig: string; st: LabState; req: EquityRequest; result: EquityResult | null; startedAt: number }
  | { status: 'done' | 'cancelled'; sig: string; st: LabState; req: EquityRequest; result: EquityResult | null }
  | { status: 'error'; sig: string; st: LabState; req: EquityRequest; error: string; result: EquityResult | null };

export function EquityPage({ params }: { params: Record<string, string> }) {
  const router = useRouter();
  const { memory, set: setMemory } = useMemory();
  const toast = useToast();
  const saved = useSavedRanges();
  const history = useLabHistory();

  const paramsKey = JSON.stringify(params);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const parsed = useMemo(() => parseLabParams(params, memory.game), [paramsKey, memory.game]);
  const st = parsed.state;
  const stRef = useRef(st);
  useLayoutEffect(() => { stRef.current = st; }, [st]);

  const game = st.game;
  const classes = useMemo(() => classesOf(game), [game]);
  const tierLabels = useMemo(() => [...(POST_LABELS[game] ?? [])], [game]);
  const macros = useMemo(() => macrosFor(game, saved), [game, saved]);
  const evalOk = evalSupported(game);
  const n = handSize(game);

  const update = useCallback((fn: (s: LabState) => LabState) => {
    const next = fn(stRef.current);
    stRef.current = next;
    router.navigate({ area: 'lab', page: 'equity', params: labParams(next) }, { replace: true });
  }, [router]);

  // remember the last Lab situation (Home "continue")
  useEffect(() => {
    const href = router.href({ area: 'lab', page: 'equity', params });
    if (st.players.length && memory.lastLab !== href) setMemory({ lastLab: href });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey]);

  // ── focus, picker, drawers, local view state ──
  const [focus, setFocus] = useState(0);
  const focused = Math.min(focus, Math.max(0, st.players.length - 1));
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [unit, setUnit] = useState<'pct' | 'combos'>('pct');
  const [cum, setCum] = useState(false);
  const [view, setView] = useState<'graph' | 'table'>('graph');
  const playersRef = useRef<HTMLDivElement>(null);
  const focusPlayer = (i: number) => {
    if (i >= stRef.current.players.length) return;
    setFocus(i);
    // focus the player card itself (tabIndex -1), not one of its controls, so a following Enter runs instead of
    // re-activating a button
    playersRef.current?.querySelector<HTMLElement>(`[data-test="player-${i + 1}"]`)?.focus();
  };

  // ── counts per player (reported by the slots) ──
  const [counts, setCounts] = useState<Record<number, DslCountState>>({});
  const onCount = useCallback((i: number, c: DslCountState) => setCounts((m) => (m[i] === c ? m : { ...m, [i]: c })), []);

  // ── range parse errors (sync, on the main thread) ──
  const rangeErrors = useMemo(() => rangeErrorsOf(st.players, game, classes, macros), [st.players, game, classes, macros]);
  // the Lab's own checks, then the engine's validateEquityRequest on the request it would send (WP9 R11)
  const blocker = labBlocker(st, errorMessages(rangeErrors), evalOk, macros);
  const predict = useMemo(() => predictExact(st), [st]);

  // ── run ──
  const request = useMemo(() => (blocker ? null : buildRequest(st, macros)), [st, blocker, macros]);
  const sig = request ? JSON.stringify([request, st.seed]) : '';
  const [run, setRun] = useState<RunState>({ status: 'idle' });
  const ctrl = useRef<AbortController | null>(null);
  const lastResult = run.status === 'idle' ? null : run.result;

  const doRun = useCallback(() => {
    const cur = stRef.current;
    // the same check as the Run button (range errors included), so Enter never sends a broken situation
    const curClasses = classesOf(cur.game);
    const curMacros = macrosFor(cur.game);
    const b = labBlocker(cur, errorMessages(rangeErrorsOf(cur.players, cur.game, curClasses, curMacros)), evalSupported(cur.game), curMacros);
    if (b) { toast.show({ kind: 'warn', title: 'Cannot run yet', body: b }); return; }
    const req = buildRequest(cur, curMacros);
    const mySig = JSON.stringify([req, cur.seed]);
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    const startedAt = performance.now();
    setRun((r) => ({ status: 'running', sig: mySig, st: cur, req, result: r.status === 'idle' || r.sig !== mySig ? null : r.result, startedAt }));
    call({ t: 'equity', req, seed: cur.seed, budget: { maxMs: 30000, maxSamples: cur.budget } }, {
      signal: c.signal,
      onProgress: (p) => { if (!c.signal.aborted) setRun({ status: 'running', sig: mySig, st: cur, req, result: p, startedAt }); },
    }).then((res) => {
      if (c.signal.aborted) return;
      setRun({ status: 'done', sig: mySig, st: cur, req, result: res });
      // history keeps the Lab's §2.8 resolved policy text, the same header the result shows
      pushHistory({ params: labParams(cur), header: policyHeader(cur), summary: queryText(cur), equities: res.players.map((p) => p.equity), method: res.method });
    }).catch((e: unknown) => {
      if (isAbortError(e) || c.signal.aborted) return;
      const msg = e instanceof Error ? e.message : String(e);
      const friendly = /NotImplemented/.test(msg) ? 'The equity engine is not available in this build yet.' : msg;
      setRun((r) => ({ status: 'error', sig: mySig, st: cur, req, error: friendly, result: r.status === 'idle' || r.sig !== mySig ? null : r.result }));
    });
  }, [toast]);

  const stop = useCallback(() => {
    if (!ctrl.current) return;
    ctrl.current.abort();
    ctrl.current = null;
    setRun((r) => (r.status === 'running' ? { status: 'cancelled', sig: r.sig, st: r.st, req: r.req, result: r.result } : r));
  }, []);
  useEffect(() => () => ctrl.current?.abort(), []);

  // any input edit cancels a running job and greys the old result
  useEffect(() => {
    if (run.status === 'running' && run.sig !== sig) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  // Auto-run: debounce 300 ms after the last edit
  const auto = autoRunOn(st);
  useEffect(() => {
    if (!auto || !request) return;
    if (run.status !== 'idle' && run.sig === sig) return;
    const t = setTimeout(doRun, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, sig]);

  const running = run.status === 'running';
  // §5.4 method certificate of the shown result (Monte Carlo · N · ±SE / Exact · N runouts / Tier model) + run state
  const resultCert = useMemo(() => (lastResult
    ? labResultCertificate(lastResult, { running, cancelled: run.status === 'cancelled', stoppedOf: run.status === 'cancelled' ? run.st.budget : undefined })
    : null), [lastResult, running, run]);
  const stale = run.status !== 'idle' && run.sig !== sig;
  // the situation the shown result belongs to (the current one before the first run)
  const shownSt = run.status === 'idle' ? st : run.st;
  const header = policyHeader(shownSt);
  const engineHeader = lastResult?.policyText.length ? lastResult.policyText.map((t, i) => (/^P\d/.test(t) ? t : `P${i + 1} ${t}`)).join(' · ') : undefined;
  // the engine's policy text of a result that still matches the inputs (its resolved keeps show on the P rows' "plays:")
  const freshPolicyText = lastResult && !stale ? lastResult.policyText : null;

  // ── copy ──
  const href = router.href({ area: 'lab', page: 'equity', params: labParams(st) });
  const copyLink = useCallback(() => {
    const url = new URL(href, document.baseURI).toString();
    void copyText(url).then((ok) => toast.show({ kind: ok ? 'success' : 'warn', title: ok ? 'Link copied' : 'Copy failed', body: ok ? undefined : url }));
  }, [href, toast]);
  const resultText = useMemo(() => {
    const lines = [queryText(st)];
    if (lastResult) {
      if (resultCert) lines.push(`${resultCert.label}${resultCert.qualifier ? ` (${resultCert.qualifier})` : ''}`);
      // split pots: the engine's win is a scoop
      const winWord = SPLIT_GAMES.includes(shownSt.game) ? 'scoop' : 'win';
      lastResult.players.forEach((p, i) => lines.push(`P${i + 1} ${fmtPct(p.equity)} (${winWord} ${fmtPct(p.win)}, tie ${fmtPct(p.tie)})`));
      if (lastResult.acceptance != null) lines.push(`accept ${fmtPct(lastResult.acceptance)}`);
    }
    return lines.join('\n');
  }, [st, lastResult, resultCert, shownSt.game]);
  const copyResult = () => { void copyText(resultText).then((ok) => toast.show({ kind: ok ? 'success' : 'warn', title: ok ? 'Copied as text' : 'Copy failed' })); };

  const train = () => {
    const p = st.players[0];
    const range = p ? (p.kind === 'hand' ? p.cards.join('') : dslTextOf(p) ?? '') : '';
    router.navigate(trainRoute(drillFor(game, range, `Lab: ${queryText(st).slice(0, 60)}`)));
  };

  // ── hotkeys (Lab scope) ──
  const h = useRef({ doRun, stop, focusPlayer, copyLink, running, focus });
  useLayoutEffect(() => { h.current = { doRun, stop, focusPlayer, copyLink, running, focus }; });
  useHotkeys('lab', [
    { id: 'lab.run', keys: 'Enter', label: 'Run', group: 'Lab', run: () => h.current.doRun(), enabled: () => !inWidget() },
    { id: 'lab.stop', keys: 'Escape', label: 'Stop the run', group: 'Lab', run: () => h.current.stop(), enabled: () => h.current.running },
    ...FOCUS_KEYS.map((k) => ({ id: `lab.focus${k}`, keys: String(k), label: `Focus player ${k}`, group: 'Lab', run: () => h.current.focusPlayer(k - 1) })),
    { id: 'lab.picker', keys: 'H', label: 'Card picker for the focused player', group: 'Lab', run: () => {
      const i = Math.min(h.current.focus, stRef.current.players.length - 1);
      if (stRef.current.players[i]?.kind === 'hand') setPickerFor(i);
    } },
    { id: 'lab.library', keys: 'L', label: 'Range library', group: 'Lab', run: () => setLibOpen((o) => !o) },
    { id: 'lab.view', keys: 'W', label: 'Graph / table', group: 'Lab', run: () => setView((v) => (v === 'graph' ? 'table' : 'graph')) },
    { id: 'lab.link', keys: 'Y', label: 'Copy link', group: 'Lab', run: () => h.current.copyLink() },
  ], []);

  // ── player edits ──
  const setPlayer = (i: number, p: PlayerSpec) => update((cur) => ({ ...cur, players: cur.players.map((x, j) => (j === i ? p : x)) }));
  const removePlayer = (i: number) => {
    update((cur) => ({
      ...cur,
      players: cur.players.filter((_, j) => j !== i),
      require: cur.require.filter((c) => c.p !== i).map((c) => (c.p > i ? { ...c, p: c.p - 1 } : c)),
      howOften: cur.howOften.filter((c) => c.p !== i).map((c) => (c.p > i ? { ...c, p: c.p - 1 } : c)),
    }));
    if (focused >= i && focused > 0) setFocus(focused - 1);
  };
  const addPlayer = () => {
    if (st.players.length >= MAX_PLAYERS) return;
    const firstClass = classes[Math.min(1, classes.length - 1)]?.slug;
    const p: PlayerSpec = st.players.length === 0 ? { kind: 'hand', cards: [], policy: null } : { kind: 'classes', classes: firstClass ? [{ key: firstClass, weight: 1 }] : [], policy: null };
    update((cur) => ({ ...cur, players: [...cur.players, p] }));
    setFocus(st.players.length);
  };
  const setGame = (g: GameSlug) => update((cur) => ({
    ...cur, game: g, dr: Math.min(cur.dr, maxDraws(g)) as LabState['dr'], dead: [],
    players: cur.players.map((p) => (p.kind === 'hand' ? { kind: 'hand', cards: p.cards.slice(0, handSize(g)), policy: null } : p.kind === 'classes' ? { kind: 'classes', classes: [], policy: null } : { ...p, policy: null, history: undefined })),
    require: [], howOften: [],
  }));

  // ── composition of the focused player ──
  const fp = st.players[focused];
  const fCount = counts[focused] ?? EMPTY_COUNT;
  const compRows = useMemo(() => {
    if (!fp || !dslTextOf(fp) || !fCount.byGroup) return null;
    const total = fCount.byGroup.reduce((a, b) => a + b, 0) || 1;
    // the after-Run equity column is P1's class table; other players have no per-class equity, so it is hidden for them
    const p1Table = focused === 0 && lastResult?.classTable && !stale ? new Map(lastResult.classTable.map((c) => [c.key, c.equity])) : null;
    if (st.dr === 0) {
      return tierLabels.map((label, i) => ({ key: `m${i}`, label, swatch: tierSwatch(i, tierLabels.length), combos: fCount.byGroup?.[i] ?? 0, share: (fCount.byGroup?.[i] ?? 0) / total, equity: p1Table?.get(`m${i}`) ?? null }));
    }
    return classes.map((c, i) => ({ c, i }))
      // classes that are never dealt (prior 0 / no hands in the table) are hidden, not listed at 0%
      .filter(({ c, i }) => !isZeroWeightClass(game, c.slug) && !(fCount.classCounts && fCount.classCounts[i] === 0))
      .map(({ c, i }) => ({ key: c.slug, label: c.label ?? c.slug, swatch: classSwatch(game, c.slug, i, classes.length), combos: fCount.byGroup?.[i] ?? 0, share: (fCount.byGroup?.[i] ?? 0) / total, equity: p1Table?.get(c.slug) ?? null }));
  }, [fp, fCount, focused, lastResult, stale, st.dr, tierLabels, classes, game]);
  const liveClasses = useMemo(() => classes.filter((c) => !isZeroWeightClass(game, c.slug)), [classes, game]);
  const onCompAdd = (key: string, exclude: boolean) => {
    if (!fp || /^m\d+$/.test(key)) { toast.show({ kind: 'info', title: 'Tier rows are read-only', body: 'With no draws remaining the composition is shown by final tier.' }); return; }
    if (fp.kind === 'classes' && !exclude) {
      if (!fp.classes.some((c) => c.key === key)) setPlayer(focused, { ...fp, classes: [...fp.classes, { key, weight: 1 }] });
      return;
    }
    const text = dslTextOf(fp) ?? '';
    setPlayer(focused, { kind: 'range', text: appendClassTerm(text, key, exclude), policy: fp.policy, ...(fp.history ? { history: fp.history } : {}) });
  };

  // ── library ──
  const pickSaved = (r: SavedRange, union: boolean) => {
    setLibOpen(false);
    const target = st.players[focused];
    const base = { policy: target?.policy ?? null, ...(target?.history ? { history: target.history } : {}) };
    if (r.source) {
      const p: PlayerSpec = { kind: 'node', sol: r.source.sol, tokens: r.source.tokens, seat: r.source.seat, ...base };
      if (target) setPlayer(focused, p); else update((cur) => ({ ...cur, players: [...cur.players, p] }));
      return;
    }
    if (r.source && union) toast.show({ kind: 'info', title: 'A Study range cannot be combined with range text', body: `Loaded "${r.name}" instead.` });
    const cur = target ? dslTextOf(target) ?? '' : '';
    const text = union && cur.trim() ? `${cur},(${r.text})` : r.text;
    const p: PlayerSpec = { kind: 'range', text, ...base };
    if (target) setPlayer(focused, p); else update((c) => ({ ...c, players: [...c.players, p] }));
    toast.show({ kind: 'success', title: `${union ? 'Added' : 'Loaded'} "${r.name}" into P${Math.min(focused, st.players.length) + 1}` });
  };

  // ── questions availability ──
  const qDisabled: Partial<Record<Question, string>> = {};
  const p1 = st.players[0];
  const p1Exact = p1?.kind === 'hand' && p1.cards.length === n;
  if (!p1Exact) { qDisabled.bestDiscard = 'Needs P1 as an exact hand'; qDisabled.nextDraw = 'Needs P1 as an exact hand'; }
  else if (st.dr === 0) { qDisabled.bestDiscard = 'No draws remaining'; qDisabled.nextDraw = 'No draws remaining'; }
  if (st.players.length < 2) qDisabled.classTable = 'Needs two players';
  else if (p1?.kind === 'hand') qDisabled.classTable = 'P1 is an exact hand (one class)';
  if (game === 'badugi') qDisabled.research = 'No equity research table ships for Badugi';

  const deadText = st.dead.join('');
  const [deadDraft, setDeadDraft] = useState(deadText);
  const [deadErr, setDeadErr] = useState<string | undefined>();
  const [lastDead, setLastDead] = useState(deadText);
  if (lastDead !== deadText) { setLastDead(deadText); setDeadDraft(deadText); setDeadErr(undefined); }
  const commitDead = (t: string) => {
    setDeadDraft(t);
    const norm = t.trim() ? parseCards(t) : [];
    if (!norm) { setDeadErr('Dead cards look like KdQs'); return; }
    setDeadErr(undefined);
    setLastDead(norm.join(''));
    update((cur) => ({ ...cur, dead: [...new Set(norm)] }));
  };

  const usedBy = (i: number): string[] => knownCards({ players: st.players.filter((_, j) => j !== i), dead: st.dead });
  const histRounds = maxDraws(game) === 3 ? 3 - st.dr : 0;
  const issues = parsed.issues;

  const research = useResource(st.questions.includes('research') && game !== 'badugi' ? `research:${game}` : null, (signal) => loadEquityResearch(filePrefix(game), { signal }).then((r) => r.data));
  const cardModel = useResource(st.questions.includes('nextDraw') && game !== 'badugi' ? `cm:${game}` : null, (signal) => loadCardModel(game, { signal }).then((r) => r.data));
  void cardModel;

  return (
    <div className={s.grid}>
      {issues.length > 0 && (
        <Banner kind="warn" title="Some of the link could not be read" body={<ul style={{ margin: 0, paddingLeft: 18 }}>{issues.map((x) => <li key={x.key}>{x.message}</li>)}</ul>} />
      )}
      {/* ── SITUATION ── */}
      <section className={s.section} aria-labelledby="lab-situation">
        <div className={s.sectionHead}>
          <span className={s.sectionTitle} id="lab-situation">Situation</span>
          <span className={s.bar}>
            <Button size="sm" variant="ghost" icon="table" kbd="L" onClick={() => setLibOpen(true)}>Library</Button>
          </span>
        </div>
        <div className={s.bar}>
          <label className={s.field}>Game
            <select className={s.select} aria-label="Game" value={game} onChange={(e) => setGame(e.target.value as GameSlug)}>
              {GAMES.map((g) => <option key={g.slug} value={g.slug}>{g.label}</option>)}
            </select>
          </label>
          <span className={s.field}>Draws remaining
            <Segmented size="sm" ariaLabel="Draws remaining" value={String(st.dr)}
              options={Array.from({ length: maxDraws(game) + 1 }, (_, k) => ({ value: String(k), label: String(k) }))}
              onChange={(v) => update((cur) => ({ ...cur, dr: Number(v) as LabState['dr'], players: cur.players.map((p) => (p.history && p.history.length > 3 - Number(v) ? { ...p, history: p.history.slice(0, 3 - Number(v)) } : p)) }))} />
          </span>
          <span className={`${s.field} ${s.dead}`}>Dead
            <span className={s.deadInput}><TextField value={deadDraft} onChange={commitDead} mono placeholder="KdQs" ariaLabel="Dead cards" error={deadErr} onEnter={doRun} /></span>
          </span>
        </div>
        {st.players.length === 0 ? (
          <div className={s.empty}>
            <EmptyState icon="cards" title="Set up a situation" body="Add players as exact hands, classes or ranges, or start from a preset." />
            <div className={s.presets} style={{ justifyContent: 'center', marginTop: 'var(--sp-5)' }}>
              {PRESETS.map((p) => <Button key={p.label} size="sm" variant="secondary" onClick={() => router.navigate({ area: 'lab', page: 'equity', params: p.params }, { replace: true })}>{p.label}</Button>)}
            </div>
          </div>
        ) : (
          <div className={s.players} ref={playersRef}>
            {st.players.map((p, i) => (
              <PlayerSlot
                key={i} i={i} st={st} p={p} classes={classes} macros={macros} used={usedBy(i)} focused={i === focused}
                onFocus={() => setFocus(i)} onChange={(np) => setPlayer(i, np)} onRemove={st.players.length > 1 ? () => removePlayer(i) : undefined}
                onCount={onCount} rangeError={rangeErrors[i] ?? null} histRounds={histRounds} engineText={freshPolicyText?.[i]}
                pickerOpen={pickerFor === i} onPickerOpen={(o) => setPickerFor(o ? i : null)} onEnter={doRun}
              />
            ))}
          </div>
        )}
        <div className={s.bar} style={{ justifyContent: 'space-between' }}>
          <Button size="sm" variant="ghost" onClick={addPlayer} disabled={st.players.length >= MAX_PLAYERS} disabledReason={`At most ${MAX_PLAYERS} players`}>+ Add player</Button>
          <span className={s.sub}>{st.players.length}/{MAX_PLAYERS} players{st.players.length > 0 ? ` · keys 1–${st.players.length} focus · H picks cards` : ''}</span>
        </div>
        <RequireClauses value={st.require} players={st.players.length} classes={liveClasses.map((c) => ({ slug: c.slug, label: c.label ?? c.slug }))} tiers={tierLabels}
          rounds={Math.max(1, st.dr)} onChange={(v) => update((cur) => ({ ...cur, require: v }))} />
      </section>

      {/* ── RANGE COMPOSITION ── */}
      {fp && dslTextOf(fp) && (
        <section className={s.section} aria-labelledby="lab-comp">
          <div className={s.sectionHead}>
            <span className={s.sectionTitle} id="lab-comp">Range composition · <b>P{focused + 1}</b>
              {fCount.status === 'ready' && <EstimateTag kind={fCount.exact ? 'exact' : 'approx'} detail={fCount.exact ? 'Counted over the hand table' : 'Class counts without dead-card removal'} />}
            </span>
            <span className={s.sub}>{st.dr === 0 ? 'by final tier (no draws remaining)' : 'by starting class'}</span>
          </div>
          {compRows ? (
            <RangeComposition game={game} rows={compRows} unit={unit} cumulative={cum} onToggleUnit={() => setUnit((u) => (u === 'pct' ? 'combos' : 'pct'))} onCumulative={setCum} onAdd={onCompAdd}
              dealt={fCount.total} showEquity={focused === 0 && st.questions.includes('classTable')} />
          ) : (
            <span className={s.sub}>
              {rangeErrors[focused] ? 'Fix the range text to see its composition.'
                : fCount.status === 'error' ? fCount.error?.message
                : game === 'badugi' ? 'Badugi has no hand table, so class ranges cannot be broken down here.'
                  : fCount.status === 'loading' ? 'Loading the hand table (.bin needed for class ranges: 2.6 MB)…' : 'Counting…'}
            </span>
          )}
        </section>
      )}

      <div className={s.split}>
        {/* ── QUESTIONS ── */}
        <section className={s.section} aria-labelledby="lab-q">
          <div className={s.sectionHead}><span className={s.sectionTitle} id="lab-q">Questions</span></div>
          <QuestionChips value={st.questions} onChange={(q) => update((cur) => ({ ...cur, questions: q }))} options={QUESTIONS.map((q) => ({ id: q.id, label: q.label }))} disabled={qDisabled} />
          {st.questions.includes('howOften') && (
            <RequireClauses label="How often (P1…)" addLabel="+ condition" value={st.howOften} players={st.players.length} classes={liveClasses.map((c) => ({ slug: c.slug, label: c.label ?? c.slug }))}
              tiers={tierLabels} rounds={Math.max(1, st.dr)} onChange={(v) => update((cur) => ({ ...cur, howOften: v }))} />
          )}
        </section>
        {/* ── RUN ── */}
        <section className={s.section} aria-labelledby="lab-run">
          <div className={s.sectionHead}><span className={s.sectionTitle} id="lab-run">Run</span></div>
          <div className={s.runBox}>
            <div className={s.runLine}>
              <span className={s.field}>Method
                <Segmented size="sm" ariaLabel="Method" value={st.method} options={[{ value: 'auto', label: 'Auto' }, { value: 'exact', label: 'Exact', disabled: !predict.exact, reason: predict.reason || undefined }, { value: 'mc', label: 'MC' }]}
                  onChange={(v) => update((cur) => ({ ...cur, method: v as Method }))} />
              </span>
              <span className={s.field}>Samples
                <Segmented size="sm" ariaLabel="Sample budget" value={String(st.budget)} options={BUDGETS.map((b) => ({ value: String(b.value), label: b.label }))}
                  onChange={(v) => update((cur) => ({ ...cur, budget: Number(v) as Budget }))} />
              </span>
            </div>
            <div className={s.runLine}>
              <span className={s.seed}>seed <span className={s.mono}>{st.seed}</span>
                <IconButton icon="dice" label="New seed" size="sm" onClick={() => update((cur) => ({ ...cur, seed: (Math.random() * 0xffffffff) >>> 0 }))} />
              </span>
              <Toggle checked={auto} onChange={(v) => update((cur) => ({ ...cur, auto: v }))} label="Auto-run" />
              <CompareControl st={st} onChange={(c) => update((cur) => ({ ...cur, compare: c }))} />
            </div>
            <div className={s.runMain}>
              <Button variant="primary" kbd="⏎" icon="play" onClick={doRun} disabled={!!blocker} disabledReason={blocker ?? undefined} loading={running}>Run</Button>
              <Button variant="ghost" kbd="Esc" onClick={stop} disabled={!running} disabledReason="Nothing is running">Stop</Button>
              {blocker ? <span className={s.blocker} role="status">{blocker}</span>
                : <span className={s.predict}>{st.method === 'mc' ? 'Monte Carlo' : predict.exact ? `Exact · ${predict.outcomes?.toLocaleString('en-US')} outcomes` : `Monte Carlo (${predict.reason})`}{auto ? ' · auto-runs' : ' · Enter runs'}</span>}
            </div>
          </div>
        </section>
      </div>

      {/* ── RESULT ── */}
      <section className={s.section} aria-labelledby="lab-result" aria-live="polite">
        <span className={s.srOnly} id="lab-result">Result</span>
        {!evalOk && <Banner kind="info" title={`Card-exact evaluator for ${gameLabel(game)} not yet verified — showing tier-model equity (no card removal)`} />}
        <ResultPanel
          request={run.status === 'idle' ? request : run.req}
          result={lastResult}
          running={running}
          game={shownSt.game}
          stale={stale || running}
          error={run.status === 'error' ? run.error : null}
          onRetry={run.status === 'error' && isInputError(run.error) ? undefined : doRun}
          policyHeader={header}
          engineHeader={engineHeader}
          status={run.status}
          budget={run.status === 'idle' ? st.budget : run.st.budget}
          blocker={run.status === 'idle' ? blocker : null}
          onRun={blocker ? undefined : doRun}
          certificate={resultCert ? <CertificateBadge cert={resultCert} /> : null}
          tierLabels={tierLabels}
          playerLabels={shownSt.players.map((p, i) => playerShort(shownSt.game, p, effectivePolicy(shownSt, i), lastResult?.policyText[i]))}
          classLabel={(k) => classes.find((c) => c.slug === k)?.label ?? tierLabels[Number(k.slice(1))] ?? k}
          view={view}
          onView={setView}
          queryText={queryText(st)}
          onCopyText={copyResult}
          onCopyLink={copyLink}
          onTrain={st.players.length ? train : undefined}
        >
          {run.status !== 'idle' && lastResult?.nextDraw && run.req.questions.includes('nextDraw') && (() => {
            const rp1 = run.req.players[0];
            if (rp1?.kind !== 'hand' || rp1.cards.length !== handSize(run.req.game)) return null;
            return (
              <NextDraw game={run.req.game} hand={rp1.cards} keep={lastResult.nextDrawKeep ?? []}
                dead={run.st.dead} cells={lastResult.nextDraw} equityBefore={lastResult.players[0]?.equity ?? null} method={lastResult.method} />
            );
          })()}
        </ResultPanel>
        {st.questions.includes('research') && game !== 'badugi' && (
          <ResearchTable game={game} res={research} p1={p1} classes={classes} />
        )}
      </section>

      {/* ── HISTORY ── */}
      {history.length > 0 && (
        <section className={s.section} aria-labelledby="lab-hist">
          <div className={s.sectionHead}><span className={s.sectionTitle} id="lab-hist">History · last {history.length}</span><span className={s.sub}>click restores the situation</span></div>
          <div className={s.history}>
            {history.map((e) => (
              <button key={e.id} type="button" className={s.histItem} data-current={JSON.stringify(e.params) === JSON.stringify(labParams(st)) ? '' : undefined}
                onClick={() => router.navigate({ area: 'lab', page: 'equity', params: e.params }, { replace: true })}>
                <span className={s.sub}>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <span className={s.histText} title={e.summary}>{e.summary}</span>
                <span className={s.histEq}>{e.equities.map((x, i) => `P${i + 1} ${fmtPct(x)}`).join(' · ')}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <LibraryDrawer open={libOpen} game={game} onClose={() => setLibOpen(false)} onPick={pickSaved}
        current={fp ? (fp.kind === 'node'
          ? { text: `n:${fp.sol}:${fp.tokens.join('-')}:${fp.seat}`, label: `P${focused + 1}`, source: { sol: fp.sol, tokens: fp.tokens, seat: fp.seat } }
          : { text: dslTextOf(fp) ?? (fp.kind === 'hand' ? fp.cards.join('') : ''), label: `P${focused + 1}` }) : null}
        onManage={() => router.navigate({ area: 'lab', page: 'library', params: { g: game } })} />
    </div>
  );
}

/** The player's label under its equity bar: cards / range, the Lab's policy text and the keep the engine resolved. */
function playerShort(game: GameSlug, p: PlayerSpec, pol: ReturnType<typeof effectivePolicy>, engineText?: string): string {
  const body = p.kind === 'hand' ? (p.cards.join('') || '—') : p.kind === 'range' ? p.text : p.kind === 'classes' ? p.classes.map((c) => c.key).join(',') : `Study ${p.tokens.join('-') || 'root'}`;
  return pol ? `${body} · ${withEngineKeep(policyText(game, p, pol), p, pol, engineText)}` : body;
}
const withEngineKeep = (text: string, p: PlayerSpec, pol: ReturnType<typeof effectivePolicy>, engineText?: string): string => {
  const k = engineResolvedKeep(p, pol, engineText);
  return k ? `${text} (${k})` : text;
};

// ───────────── one player row with its live count ─────────────
function PlayerSlot({ i, st, p, classes, macros, used, focused, onFocus, onChange, onRemove, onCount, rangeError, histRounds, pickerOpen, onPickerOpen, onEnter, engineText }: {
  i: number; st: LabState; p: PlayerSpec; classes: DslClass[]; macros: Record<string, string>; used: string[]; focused: boolean; onFocus(): void;
  onChange(p: PlayerSpec): void; onRemove?(): void; onCount(i: number, c: DslCountState): void; rangeError: { message: string; at: number } | null;
  histRounds: number; pickerOpen: boolean; onPickerOpen(o: boolean): void; onEnter(): void;
  /** The engine's policy text for this player from a result that matches the current inputs. */
  engineText?: string;
}) {
  const text = dslTextOf(p);
  const deadIds = useMemo(() => used.map((c) => tryCardId(c)).filter((x): x is number => x != null && x >= 0), [used]);
  const nPost = POST_LABELS[st.game]?.length ?? 0;
  const count = useDslCount(text && !rangeError ? { key: `p${i}`, game: st.game, text, classes, macros, dead: deadIds, byPost: st.dr === 0, nPost } : null);
  useEffect(() => { onCount(i, count); }, [i, count, onCount]);
  // a game without a hand table (Badugi) can never count classes or % bands: say so instead of "Loading the hand table"
  const unavailable = count.status === 'ready' && count.needsTable ? `No hand table for ${gameLabel(st.game)}: combo counts for classes and % bands are unavailable` : null;
  const pc: PlayerCount | null = text && !rangeError
    ? { combos: count.combos, share: count.share, pending: count.status === 'pending' || count.status === 'loading', needsTable: count.status === 'loading', exact: count.exact, error: rangeError ? null : count.error?.message ?? null, unavailable }
    : null;
  const pol = effectivePolicy(st, i);
  const defaults = effectivePolicy({ players: st.players.map((x, j) => (j === i ? { ...x, policy: null } : x)), dr: st.dr }, i);
  return (
    <PlayerRow
      index={i} game={st.game} value={p} onChange={onChange} onRemove={onRemove} focused={focused} onFocus={onFocus} dr={st.dr}
      historyRounds={histRounds} classes={classes.filter((c) => !isZeroWeightClass(st.game, c.slug)).map((c) => ({ slug: c.slug, label: c.label ?? c.slug, short: c.short }))} used={used} count={pc} rangeError={rangeError && rangeError.at >= 0 ? rangeError : null}
      defaultPolicyText={policyText(st.game, p, defaults)} resolvedPolicyText={pol ? withEngineKeep(policyText(st.game, p, pol), p, pol, engineText) : undefined}
      pickerOpen={pickerOpen} onPickerOpen={onPickerOpen} onEnter={onEnter}
    />
  );
}

// ───────────── + Compare policy ─────────────
function CompareControl({ st, onChange }: { st: LabState; onChange(c: LabState['compare']): void }) {
  const opts: { value: string; label: string; policy: LabState['compare'] }[] = [
    { value: '', label: 'no compare', policy: null },
    { value: 'pat', label: 'vs pat', policy: { kind: 'pat' } },
    { value: 'f1', label: 'vs draw 1', policy: { kind: 'fixed', k: 1 } },
    { value: 'f2', label: 'vs draw 2', policy: { kind: 'fixed', k: 2 } },
    { value: 'f3', label: 'vs draw 3', policy: { kind: 'fixed', k: 3 } },
    { value: 'h:break9', label: 'vs Break 9-low or worse', policy: { kind: 'heuristic', id: 'break9' } },
    { value: 'h:neverBreak8', label: 'vs Never break 8s', policy: { kind: 'heuristic', id: 'neverBreak8' } },
    { value: 'h:pat10', label: 'vs Pat 10-low or better', policy: { kind: 'heuristic', id: 'pat10' } },
  ];
  const cur = st.compare ? (st.compare.kind === 'pat' ? 'pat' : st.compare.kind === 'fixed' ? `f${st.compare.k}` : st.compare.kind === 'heuristic' ? `h:${st.compare.id}` : '') : '';
  const disabled = st.dr === 0 || st.players.length < 2;
  return (
    <Tooltip content="Runs P1 under a second policy in the same pass (common random numbers) and adds a Δ row">
      <label className={s.field}>+ Compare P1
        <select className={s.select} aria-label="Compare P1 policy" value={cur} disabled={disabled} title={disabled ? 'Needs two players and at least one draw' : undefined}
          onChange={(e) => onChange(opts.find((o) => o.value === e.target.value)?.policy ?? null)}>
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
    </Tooltip>
  );
}

// ───────────── Next-draw map (CatchMap) ─────────────
/** P1 drawing one to the core the engine reports (`nextDrawKeep`); cells mapped by `nextDrawCells`. */
function NextDraw({ game, hand, keep, dead, cells, equityBefore, method }: { game: GameSlug; hand: string[]; keep: string[]; dead: string[]; cells: NonNullable<EquityResult['nextDraw']>; equityBefore: number | null; method: EquityResult['method'] }) {
  const mapped = useMemo(() => nextDrawCells(cells, hand, dead), [cells, hand, dead]);
  return (
    <CatchMap game={game} hand={hand} keep={keep} dead={dead} cells={mapped} actions={null} equityBefore={equityBefore}
      tag={method === 'tier-model' ? 'exact outcome · model equity' : 'exact outcome · MC equity (≤ 4,000 sampled opponent hands)'} title="Next card (P1)" />
  );
}

// ───────────── Research (equity_research: class × opponent draws) ─────────────
function ResearchTable({ game, res, p1, classes }: { game: GameSlug; res: { status: string; data: { samples: number; table: Record<string, Record<string, Record<string, number>>> } | null; error?: string }; p1: PlayerSpec | undefined; classes: DslClass[] }) {
  const [opp, setOpp] = useState('1');
  const labels = oppDrawLabels(game);
  if (res.status === 'loading' || !res.data) return <span className={s.sub}>{res.status === 'error' ? `Research table unavailable: ${res.error ?? ''}` : 'Loading the research table…'}</span>;
  const keys = p1?.kind === 'classes' ? p1.classes.map((c) => c.key) : classes.map((c) => c.slug);
  const cols = ['pat', 'draw1', 'draw2', 'draw3'] as const;
  return (
    <div className={s.grid} style={{ gap: 'var(--sp-4)' }}>
      <div className={s.sectionHead}>
        <span className={s.sectionTitle}>Research · class equity vs opponent draws <EstimateTag kind="research" detail={researchText(res.data.samples)} /> <CertificateBadge cert={researchCertificate(res.data.samples)} compact /></span>
        <Segmented size="sm" ariaLabel="Opponents" value={opp} options={['1', '2', '3'].map((v) => ({ value: v, label: `${v} opp` }))} onChange={setOpp} />
      </div>
      <span className={s.caption}>{researchText(null)}</span>
      <div className={s.matrixWrap}>
        <table className={s.matrix}>
          <thead><tr><th>Class</th>{cols.map((c) => <th key={c}>{labels[c]}</th>)}</tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k}>
                <td>{classes.find((c) => c.slug === k)?.label ?? k}</td>
                {cols.map((c) => { const v = res.data?.table[k]?.[opp]?.[c]; return <td key={c} style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{v != null ? fmtPct(v) : '—'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
