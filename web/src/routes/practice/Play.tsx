// Practice › Play `#/practice/play?d=<drill>&seed=<n>` (SPEC §2.9.4–§2.9.9): header, table with the action bar,
// feedback strip, KPI rail, info panel (I) with eye toggles, timebank, auto-next, Rewind, Study / Drill this, and the
// end-of-session summary. Hotkeys in the 'practice' scope (PRACTICE_HOTKEYS ids; digits and Enter for draws and
// sizes; the legacy preset is applied by the hotkey manager). Keys pressed while a hand is dealt or an answer is
// processed are queued and applied in order. The seed is written back to the URL. At xs the action bar is sticky,
// feedback is a bottom sheet and the info panel a drawer (§2.13). Owner: WP5.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { PRACTICE_HOTKEYS, type DecisionRecord, type Drill, type HistoryStore, type HotkeyBinding, type Route, type SolutionId } from '@contracts';
import { useHistoryStore, useHotkeys, useMemory, usePrefs, useRouter, useToast } from '@app';
import { encodeDrill, listDrills, mistakesSpots, saveDrill, setMistakesSpots } from '@data';
import { fmtPlusMinus, updateMistakesDeck } from '@domain';
import { Banner, Button, Drawer, EmptyState, FreqBar, IconButton, Kbd, Skeleton, actionFill } from '@ds';
import { EstimateTag } from '@kit/honest';
import { DrawMakes } from '@kit/draw';
import { FeedbackStrip, KpiRail, PokerTable, cardsAt, decisionWhere, sizesAscending, streetText, type TableExtra } from '@kit/practice';
import { resolveDrillRef } from './presets.ts';
import { PracticeSession, type SessionView } from './engine/session.ts';
import { loadEngineEnv } from './engine/services.ts';
import { HONEST, blockerText, feedbackDetail, heroMixFor, potNote, tableState } from './engine/view.ts';
import { rollFor } from './engine/hand.ts';
import { rowAt } from './engine/sim.ts';
import { ranksLabel } from './engine/cards.ts';
import type { HeroChoice } from './engine/types.ts';
import { SessionSummary, type SummaryItem } from './SessionSummary.tsx';
import { DrillThis } from './DrillThis.tsx';
import { gradingBadge, newId, solText, studyRouteFor } from './shared.ts';
import { writeLast } from './lastSession.ts';
import { dropLive, markStudyTrip, setLive, takeLive } from './liveSession.ts';
import s from './practice.module.css';

type InfoKey = 'strategy' | 'ranges' | 'hand' | 'history';
const INFO_KEYS: InfoKey[] = ['strategy', 'ranges', 'hand', 'history'];
const INFO_LABEL: Record<InfoKey, string> = { strategy: 'Strategy', ranges: 'Ranges', hand: 'Hand', history: 'History' };
type Spot = Extract<Drill['start'], { kind: 'spots' }>['spots'][number];

/** Keyboard intents (queued while a hand is dealt or an answer is processed). */
type Intent = { t: 'fam'; fam: 'fold' | 'passive' | 'allin' } | { t: 'raise' } | { t: 'pat' } | { t: 'digit'; n: number } | { t: 'enter' } | { t: 'next' };
const QUEUE_MAX = 4;
/** Pending key intents per session (outside React state: they never render). */
const queues = new WeakMap<PracticeSession, Intent[]>();
const queueOf = (session: PracticeSession): Intent[] => { let q = queues.get(session); if (!q) { q = []; queues.set(session, q); } return q; };

function sessionFor(key: string, drill: Drill, seed: number, history: HistoryStore): PracticeSession {
  const kept = takeLive(key);
  if (kept) return kept;
  const session = new PracticeSession(drill, seed, {
    loadEnv: (sol: SolutionId) => loadEngineEnv(sol),
    now: () => Date.now(),
    newId,
    onHand: (h) => { history.putHand(h).catch(() => {}); },
    onSession: (r) => { history.putSession(r).catch(() => {}); },
    onDecision: (d, hand, cards) => {
      // the hero's cards at decision time (before that decision's draw), so a replay deals the graded spot
      const deck = mistakesSpots();
      const next = updateMistakesDeck(deck, d, { hand: cards?.join('') ?? undefined, seed: hand.handSeed });
      if (next !== deck) setMistakesSpots(next);
    },
  });
  setLive(key, session);
  void session.start();
  return session;
}

function useMedia(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

export default function Play() {
  const { route, global, navigate } = useRouter();
  const { memory } = useMemory();
  const r = route as Extract<Route, { area: 'practice' }>;
  const drill = useMemo(() => resolveDrillRef(r.drill, memory.game), [r.drill, memory.game]);
  const [randomSeed] = useState(() => (Math.random() * 2 ** 31) >>> 0);
  const seed = r.seed ?? (global.freeze ? 1 : randomSeed);

  // seed write-back (§2.9.9)
  useEffect(() => {
    if (drill && r.seed == null) navigate({ ...r, seed }, { replace: true });
  }, [drill, r, seed, navigate]);

  if (!drill) {
    return (
      <div className={s.page}>
        <EmptyState icon="warn" title="Drill not found" body={r.drill ? `No drill matches "${r.drill}".` : 'No drill was given.'}
          action={{ label: 'Practice home', run: () => navigate({ area: 'practice', page: 'home' }) }} />
      </div>
    );
  }
  return <PlayInner key={`${r.drill}|${seed}`} drill={drill} drillRef={r.drill ?? drill.id} seed={seed} />;
}

function PlayInner({ drill: drill0, drillRef, seed }: { drill: Drill; drillRef: string; seed: number }) {
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const toast = useToast();
  const history = useHistoryStore();
  const session = useMemo(() => sessionFor(`${drillRef}|${seed}`, drill0, seed, history), [drillRef, seed, drill0, history]);
  const v: SessionView = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const drill = session.drill;
  const legacy = prefs.hotkeyPreset === 'legacy';
  const xs = useMedia('(max-width: 599px)');

  const env = v.env;
  const hand = v.hand;
  const node = env && hand ? env.adapter.node(hand.nodeId) : null;
  const deciding = hand?.status === 'hero' && !v.paused && v.status === 'play';
  const ready = v.status === 'play' && !v.processing;
  const decisionKey = hand ? `${hand.idx}:${hand.path.length}:${hand.status}:${v.paused}` : '';
  const [discards, setDiscards] = useKeyed<boolean[]>(decisionKey, () => []);
  const [sizesOpen, setSizesOpen] = useKeyed<boolean>(decisionKey, () => false);
  const [infoOpen, setInfoOpen] = useState(drill.mode.learning);
  const [hidden, setHidden] = useState<InfoKey[]>(drill.display.hiddenInfo ?? []);
  const [freq, setFreq] = useKeyed<number[]>(decisionKey, () => (node ? node.actions.map(() => Math.round(100 / node.actions.length)) : []));
  const [drillThis, setDrillThis] = useState<{ d: DecisionRecord; hand?: string; seed?: number } | null>(null);
  const [summaryClosed, setSummaryClosed] = useState(false);
  const [tick, setTick] = useState<{ key: string; left: number } | null>(null);
  const [autoInfoClosed, setAutoInfoClosed] = useKeyed<boolean>(decisionKey, () => false);

  const act = useCallback(async (c: HeroChoice) => {
    if (!deciding) return false;
    await session.act(c, { hinted: drill.display.hints });
    return true;
  }, [deciding, session, drill.display.hints]);

  // timebank (§2.9.4): ticks are keyed by the decision, so a new decision starts from the full bank
  useEffect(() => {
    if (!deciding || drill.mode.timebank === 0) return;
    const end = Date.now() + drill.mode.timebank * 1000;
    const key = decisionKey;
    const t = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setTick({ key, left });
      if (left <= 0) { window.clearInterval(t); void session.timeout(); }
    }, 250);
    return () => window.clearInterval(t);
  }, [decisionKey, deciding]); // eslint-disable-line react-hooks/exhaustive-deps
  const timeLeft = deciding && drill.mode.timebank ? (tick?.key === decisionKey ? tick.left : drill.mode.timebank) : null;

  // auto-next after a hand ends (not while feedback stops)
  useEffect(() => {
    if (hand?.status !== 'ended' || drill.mode.autoNext === 'off' || v.status !== 'play') return;
    const fb = v.feedback;
    const stop = drill.mode.pauseAfter === 'each' || (drill.mode.pauseAfter === 'mistake' && fb?.grade != null && ['miss', 'blunder', 'off'].includes(fb.grade));
    if (stop) return;
    const ms = drill.mode.autoNext === 'instant' ? 400 : drill.mode.autoNext === '1s' ? 1000 : 3000;
    const t = window.setTimeout(() => { void session.next(); }, ms);
    return () => window.clearTimeout(t);
  }, [decisionKey, v.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Display › Instant reveal: the info panel (Strategy of the answered decision) shows after each answer
  const infoShown = infoOpen || (drill.display.resultsImmediately && v.feedback != null && !xs && !autoInfoClosed);
  const toggleInfo = (open = !infoShown) => { setInfoOpen(open); if (!open) setAutoInfoClosed(true); };

  // Practice home "Continue"
  useEffect(() => {
    if (v.status === 'complete') { writeLast(null); return; }
    if (v.handNo > 0) writeLast({ drill: drillRef, seed, name: drill.name, game: drill.sol.game, handNo: v.handNo, total: v.total, at: Date.now() });
  }, [v.handNo, v.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const ts = env && hand ? tableState(env, hand, { discards, paused: v.paused, showClassLabel: drill.hands.showClassLabel }) : null;
  const hints = env && hand && ts && (drill.display.hints || v.revealed) ? heroMixFor(env, hand, ts.actions) : null;
  const pendingRoll = drill.mode.rng !== 'off' && hand?.status === 'hero' && !v.paused ? rollFor(hand) : null;

  const study = (d: DecisionRecord | null, cards?: string[] | null) => {
    if (!d) return;
    const to = studyRouteFor(d, cards?.join(''), { drill: drillRef, seed });
    if (!to) return;
    markStudyTrip();
    navigate(to, { entry: 'practice' });
  };
  const realCards = (cards: string[] | null | undefined) => (hand?.cardsKind === 'real' ? cards ?? null : null);
  const feedbackCards = hand && v.feedback ? hand.decInfo[v.feedbackIdx]?.cards ?? null : null;
  const studyCurrent = () => {
    if (v.feedback) { study(v.feedback, realCards(feedbackCards)); return; }
    if (!hand || !node || !env) return;
    const row = rowAt(node, hand.seats[hand.heroSeat]);
    study({ solKey: hand.solKey, tokens: hand.path.map((p) => p.token), rowKey: row != null ? node.rows[row]?.key ?? '' : '' } as DecisionRecord, realCards(hand.heroCards));
  };
  const cont = () => {
    if (v.paused) session.resume();
    else void session.next();
  };
  // a finished session has no next hand: the Next / Continue buttons (and Space / N, see fire) reopen the summary
  const contOrSummary = () => { if (v.status === 'complete') setSummaryClosed(false); else cont(); };
  const rewind = () => { if (!session.rewind()) toast.show({ kind: 'info', title: 'Nothing to rewind' }); };
  const reset = () => {
    const prev = session.resetCounters();
    const { scores, streak, bestStreak } = v;
    toast.show({ kind: 'info', title: 'Session counters cleared', body: 'History and all-time stats are untouched.', action: { label: 'Undo', run: () => session.restoreCounters(prev, scores, streak, bestStreak) }, ttlMs: 8000 });
  };
  const toggleHidden = (k: InfoKey) => {
    const next = hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k];
    setHidden(next);
    if (!drill.builtIn && drill.id !== 'mistakes' && listDrills().some((d) => d.id === drill.id)) saveDrill({ ...drill, display: { ...drill.display, hiddenInfo: next } });
  };

  // ── keys ──
  const isDraw = node?.kind === 'draw';
  const aggr = ts ? sizesAscending(ts.actions) : [];
  const findFam = (fam: string) => ts?.actions.find((a) => a.family === fam);
  const digit = (n: number): boolean => {
    if (!deciding || !ts) return false;
    if (drill.mode.input === 'frequency') return false;
    if (isDraw) {
      if (drill.mode.drawInput === 'count') {
        if (n > 3) return false;
        const k = n as 0 | 1 | 2 | 3;
        const ok = ts.actions.some((a) => a.family === 'draw' && (a.level === k || (drill.mode.difficulty === 'simple' && k > 0 && a.level > 0)));
        if (ok) { void act({ kind: 'drawCount', k }); return true; }
        return false;
      }
      if (n >= 1 && n <= (hand?.heroCards?.length ?? 0)) setDiscards((d) => { const x = [...d]; x[n - 1] = !x[n - 1]; return x; });
      return false;
    }
    if (env?.family === 'td' && n >= 1 && n <= ts.actions.length && !sizesOpen) { void act({ kind: 'action', key: ts.actions[n - 1].key }); return true; }
    if (sizesOpen && n >= 1 && n <= aggr.length) { void act({ kind: 'action', key: aggr[n - 1].key }); return true; }
    return false;
  };
  const confirmDraw = (): boolean => {
    if (!deciding) return false;
    if (drill.mode.input === 'frequency') { void act({ kind: 'freq', dist: freq.map((x) => x / Math.max(1, freq.reduce((a, b) => a + b, 0))) }); return true; }
    if (isDraw && drill.mode.drawInput === 'cards') {
      const marked = discards.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
      if (ts?.actions.some((a) => a.level === marked.length)) { void act({ kind: 'draw', discard: marked }); return true; }
    }
    return false;
  };
  /** Runs an intent against the current state; true when it reached the session (so the queue waits for it). */
  const run = (it: Intent): boolean => {
    switch (it.t) {
      case 'fam': { if (!deciding || isDraw) return false; const a = findFam(it.fam); if (!a) return false; void act({ kind: 'action', key: a.key }); return true; }
      case 'raise': {
        if (!deciding || isDraw || !aggr.length) return false;
        if (aggr.length === 1 || legacy) { void act({ kind: 'action', key: aggr[0].key }); return true; }
        setSizesOpen((o) => !o);
        return false;
      }
      case 'pat': if (deciding && isDraw) { void act({ kind: 'drawCount', k: 0 }); return true; } return false;
      case 'digit': return digit(it.n);
      case 'enter': return confirmDraw();
      case 'next': if (v.status === 'complete' || v.status === 'error') return false; cont(); return true;
    }
  };
  const fire = (it: Intent) => {
    if (ready) { run(it); return; }
    if (v.status === 'complete' && it.t === 'next') { setSummaryClosed(false); return; }
    const q = queueOf(session);
    if ((v.status === 'dealing' || v.status === 'loading' || v.processing) && q.length < QUEUE_MAX) q.push(it);
  };
  // drain queued keys in order once the session is ready again (one session call per state change)
  useEffect(() => {
    if (!ready) return;
    const q = queueOf(session);
    while (q.length) {
      const it = q.shift() as Intent;
      if (run(it)) break;
    }
  });
  const answerEnabled = (bet: boolean | null) => () => !ready || (deciding && (bet == null || bet === !isDraw));
  const bindings: HotkeyBinding[] = [
    { id: PRACTICE_HOTKEYS.fold.id, keys: PRACTICE_HOTKEYS.fold.keys, label: 'Fold', group: 'Practice', run: () => fire({ t: 'fam', fam: 'fold' }), enabled: answerEnabled(true) },
    { id: PRACTICE_HOTKEYS.call.id, keys: PRACTICE_HOTKEYS.call.keys, label: 'Check / Call', group: 'Practice', run: () => fire({ t: 'fam', fam: 'passive' }), enabled: answerEnabled(true) },
    { id: PRACTICE_HOTKEYS.raise.id, keys: PRACTICE_HOTKEYS.raise.keys, label: legacy ? 'Bet / Raise (smallest size)' : 'Bet / Raise (sizes)', group: 'Practice', run: () => fire({ t: 'raise' }), enabled: answerEnabled(true) },
    { id: PRACTICE_HOTKEYS.allin.id, keys: PRACTICE_HOTKEYS.allin.keys, label: 'All-in', group: 'Practice', run: () => fire({ t: 'fam', fam: 'allin' }), enabled: answerEnabled(true) },
    { id: PRACTICE_HOTKEYS.pat.id, keys: PRACTICE_HOTKEYS.pat.keys, label: 'Stand pat', group: 'Practice', run: () => fire({ t: 'pat' }), enabled: answerEnabled(false) },
    { id: PRACTICE_HOTKEYS.next.id, keys: PRACTICE_HOTKEYS.next.keys, label: 'Continue / next hand (skip before answering)', group: 'Practice', run: () => fire({ t: 'next' }) },
    { id: PRACTICE_HOTKEYS.nextN.id, keys: PRACTICE_HOTKEYS.nextN.keys, label: 'Next hand', group: 'Practice', run: () => fire({ t: 'next' }) },
    { id: PRACTICE_HOTKEYS.rewind.id, keys: PRACTICE_HOTKEYS.rewind.keys, label: 'Rewind (unscored)', group: 'Practice', run: rewind },
    { id: PRACTICE_HOTKEYS.study.id, keys: PRACTICE_HOTKEYS.study.keys, label: 'Study this spot', group: 'Practice', run: studyCurrent },
    { id: PRACTICE_HOTKEYS.reveal.id, keys: PRACTICE_HOTKEYS.reveal.keys, label: 'Reveal (unscored)', group: 'Practice', run: () => session.reveal() },
    { id: PRACTICE_HOTKEYS.info.id, keys: PRACTICE_HOTKEYS.info.keys, label: 'Info panel', group: 'Practice', run: () => toggleInfo() },
    { id: PRACTICE_HOTKEYS.close.id, keys: PRACTICE_HOTKEYS.close.keys, label: 'Close panels', group: 'Practice', run: () => { if (sizesOpen) setSizesOpen(false); else toggleInfo(false); } },
    { id: 'practice.confirm', keys: 'Enter', label: 'Confirm draw / submit frequencies', group: 'Practice', run: () => fire({ t: 'enter' }), enabled: answerEnabled(null) },
    ...[0, 1, 2, 3, 4, 5, 6].map((n) => ({ id: `practice.digit.${n}`, keys: String(n), label: n === 0 ? 'Pat (count mode)' : `Draw ${n} / card ${n} / size ${n}`, group: 'Practice', run: () => fire({ t: 'digit', n }), enabled: answerEnabled(null) })),
  ];
  useHotkeys('practice', bindings, [deciding, isDraw, legacy, sizesOpen, ready]);

  // ── header ──
  const badge = gradingBadge(drill);
  const headRoll = pendingRoll ?? v.feedback?.rngRoll ?? null;
  const header = (
    <header className={s.playHead}>
      <div className={s.playTitle}>
        <IconButton icon="chevron-left" size="sm" label="Practice home" onClick={() => navigate({ area: 'practice', page: 'home' })} />
        <span className={s.playName}>{drill.name}</span>
        <span className={s.dim}>{v.sol ? solText({ ...drill, sol: { ...drill.sol, depths: [v.sol.depth] } }) : solText(drill)}</span>
      </div>
      <div className={s.playMeta}>
        <span>Hand <span className={s.num}>{v.handNo}{v.total != null ? `/${v.total}` : ''}</span></span>
        <span className={s.badge} data-kind={badge.kind}>{badge.text}</span>
        {drill.mode.rng !== 'off' && (
          <span>RNG {drill.mode.rng === 'high' ? 'High' : 'Low'}{drill.display.showRng && headRoll != null ? <> <span aria-hidden>⚄</span> <span className={s.num}>{headRoll}</span></> : ''}</span>
        )}
        <span>{drill.mode.timebank ? (timeLeft != null ? <span className={s.num} data-low={timeLeft <= 5 ? '' : undefined}>⏱ {timeLeft}s</span> : `timebank ${drill.mode.timebank}s`) : 'timebank off'}</span>
        <span className={s.dim}>seed {seed}</span>
        <IconButton icon="matrix" size="sm" label="Info panel" kbd="I" active={infoShown} onClick={() => toggleInfo()} />
      </div>
    </header>
  );

  if (v.status === 'loading' || (!hand && v.status !== 'error')) {
    return (
      <div className={s.playPage}>
        {header}
        <div className={s.playGrid}>
          <div className={s.playMain}>
            <div className={s.loadingTable} role="status">
              <Skeleton shape="block" height={300} />
              <span className={s.loadingText}>Loading the solution and dealing the first hand…</span>
            </div>
            <Skeleton shape="block" height={56} />
          </div>
          <div className={s.playSide}><Skeleton shape="block" height={240} /></div>
        </div>
      </div>
    );
  }
  if (v.status === 'error' && !hand) {
    return (
      <div className={s.playPage}>
        {header}
        <Banner kind="error" title="This drill cannot deal a hand" body={v.error ?? ''} action={{ label: 'Retry', run: () => { dropLive(); navigate({ area: 'practice', page: 'play', drill: drillRef, seed }, { replace: true }); window.location.reload(); } }} />
      </div>
    );
  }
  if (!env || !hand || !ts) return null;

  const fbDetail = v.feedback ? feedbackDetail(env, hand, v.feedbackIdx) : null;
  const ended = hand.status === 'ended';
  const complete = v.status === 'complete';
  const keepText = isDraw && drill.mode.drawInput === 'cards' && hand.heroCards ? ranksLabel(hand.heroCards.filter((_, i) => !discards[i]), env.game) : undefined;
  const badugi = env.game === 'badugi' || (!hand.heroCards && hand.cardsKind === 'none');
  const heroPre = hand.seats[hand.heroSeat].preRow;
  const heroPost = hand.seats[hand.heroSeat].postRow;
  const heroClass = heroPost != null && hand.seats[hand.heroSeat].draws.length ? env.adapter.rowsFor('post')[heroPost]?.label : heroPre != null ? env.adapter.rowsFor('pre')[heroPre]?.label : undefined;
  const sheetMode = xs && v.feedback != null && (v.paused || ended);
  const extra: TableExtra = {
    potNote: potNote(env, node),
    illustrative: hand.cardsKind === 'illustrative' ? (env.family === 'td' ? HONEST.tdIllustrative : 'Illustrative cards of your class (class-level dealing).') : null,
    classCard: badugi && heroClass ? { label: heroClass, sub: env.game === 'badugi' ? HONEST.badugiPrior : undefined } : null,
    cardCount: env.game === 'badugi' ? 4 : 5,
    hints, legacy, inactive: !deciding, sizesOpen, onSizesOpen: setSizesOpen, keepText,
    countNote: hand.cardsKind === 'real' ? undefined : env.cardModel ? `class-level draw: your new tier is sampled from the ${env.cardModelBorrowed ? 'borrowed heads-up ' : ''}card model` : 'class-level draw: your new tier is sampled uniformly (tagged)',
    freq: drill.mode.input === 'frequency' && deciding ? { value: freq, onChange: setFreq, onSubmit: () => { confirmDraw(); } } : null,
    newIdx: hand.heroDraws.length ? hand.heroDraws[hand.heroDraws.length - 1].drawn.map((c) => hand.heroCards?.indexOf(c) ?? -1).filter((i) => i >= 0) : undefined,
    status: complete ? 'Session complete · Space for the summary' : ended ? 'Hand over · Space for the next hand' : v.paused ? 'Stopped for feedback · Space to continue' : v.status === 'dealing' ? 'Dealing…' : null,
    rng: pendingRoll != null && deciding ? { roll: pendingRoll, mode: drill.mode.rng as 'high' | 'low' } : null,
    next: complete && !sheetMode ? { label: 'Session summary', run: contOrSummary }
      : ended && !sheetMode && v.status === 'play' ? { label: v.total != null && v.handNo >= v.total ? 'Finish session' : 'Next hand', run: cont } : null,
  };

  // Strategy (§2.9.4): the pending decision only with hints, Coach mode or reveal; otherwise the last answered one
  const pendingOpen = hand.status === 'hero' && !v.paused && (v.revealed || drill.display.hints || drill.mode.learning);
  const lastHeroIdx = (() => { for (let i = hand.decisions.length - 1; i >= 0; i--) if (hand.decisions[i].unscored !== 'autopat') return i; return -1; })();
  const answeredIdx = v.feedback ? v.feedbackIdx : ended ? lastHeroIdx : -1;
  const answered = answeredIdx >= 0 ? hand.decisions[answeredIdx] : null;
  const strategy = pendingOpen
    ? <StrategyInfo env={env} nodeId={hand.nodeId} heroRow={node ? rowAt(node, hand.seats[hand.heroSeat]) : null} caption={`This decision${v.revealed ? ' (revealed: unscored)' : drill.display.hints ? ' (hints on)' : ' (Coach mode)'}`} />
    : answered
      ? <StrategyInfo env={env} nodeId={answered.nodeId} heroRow={env.adapter.node(answered.nodeId)?.rows.findIndex((r) => r.key === answered.rowKey) ?? null} caption={`Your last answer: ${decisionWhere(answered)}`} />
      : <p className={s.dim}>Hidden until you answer (or turn on hints / Coach mode).</p>;

  const infoPanel = (
    <InfoPanel
      hidden={hidden}
      onToggle={toggleHidden}
      strategy={strategy}
      ranges={<RangesInfo env={env} hand={hand} showVillain={drill.display.showVillainRange} />}
      handInfo={<HandInfo env={env} hand={hand} showOdds={drill.display.showDrawOdds} />}
      historyInfo={<HistoryInfo hand={hand} env={env} />}
    />
  );
  const summaryItems: SummaryItem[] = v.hands.flatMap((h) => h.decisions.map((d, i) => ({ d, cards: cardsAt(h, i).cards, seed: h.seed ?? undefined })));

  return (
    <div className={s.playPage} data-xs-pad={xs ? (sheetMode ? 'sheet' : 'bar') : undefined}>
      {header}
      {v.note && <div className={s.note} role="status">{v.note}</div>}
      <div className={s.playGrid} data-info={infoShown ? '' : undefined}>
        <div className={s.playMain}>
          <PokerTable mode="play" state={ts} onAction={(a) => void act(a)} onToggleDiscard={(i) => setDiscards((d) => { const x = [...d]; x[i] = !x[i]; return x; })} extra={extra} />
          {v.revealed && !v.feedback && hints && (
            <div className={s.reveal} role="status">Revealed (this decision is unscored): {ts.actions.map((a, i) => `${a.label} ${Math.round((hints[i] ?? 0) * 100)}%`).join(' · ')}</div>
          )}
          {v.feedback && (
            <div className={sheetMode ? s.fbSheet : undefined}>
              <FeedbackStrip
                decision={v.feedback}
                onChange={rewind}
                onStudy={() => study(v.feedback, realCards(feedbackCards))}
                onDrill={() => v.feedback && setDrillThis({ d: v.feedback, hand: feedbackCards?.join('') ?? undefined, seed: hand.handSeed })}
                onContinue={contOrSummary}
                detail={{
                  kept: fbDetail?.kept, note: fbDetail?.note, discardCheck: fbDetail?.discardCheck, rowLabel: fbDetail?.rowLabel, classLevel: true,
                  banner: v.feedback.unscored === 'timeout' ? timeoutText(v.feedback) : null, canRewind: v.canRewind, studyKey: legacy ? 'G' : 'S',
                  continueLabel: complete ? 'Session summary' : ended ? 'Next hand' : 'Continue', clicked: fbDetail?.clicked, dist: fbDetail?.dist, played: fbDetail?.played,
                  evBasis: fbDetail?.evBasis, tags: fbDetail?.tags, facts: fbDetail?.facts,
                }}
              />
            </div>
          )}
          {ended && hand.end && (
            <section className={s.endCard} aria-label="Hand result">
              <div><strong>{hand.end.text}</strong>{hand.end.heroNetBb != null && <span className={s.num}> · you {fmtPlusMinus(hand.end.heroNetBb, 2)} bb</span>}</div>
              {hand.end.kind === 'showdown' && env.cardModelBorrowed && <div><EstimateTag kind="borrowed" detail={HONEST.tdPostTiers} /> <span className={s.dim}>showdown share from the borrowed heads-up card model</span></div>}
              {hand.villainText.map((t) => <div key={t} className={s.dim}>{t}</div>)}
              {hand.decisions.some((d) => d.unscored === 'autopat') && <div className={s.dim}>{HONEST.latePat}</div>}
              {hand.end.kind === 'offtree' && <div><Button size="sm" kbd="Z" onClick={rewind}>Rewind</Button></div>}
            </section>
          )}
          {v.status === 'error' && v.error && <Banner kind="error" title="Could not deal the next hand" body={v.error} />}
        </div>
        <div className={s.playSide}>
          <KpiRail session={v.record} onReset={reset} scores={v.scores} streak={v.streak} bestStreak={v.bestStreak} showStreak={drill.display.showStreak} grading={badge.kind} />
          {!xs && infoShown && infoPanel}
          {(xs || !infoShown) && <p className={s.dim}><Kbd keys={['I']} /> info panel</p>}
        </div>
      </div>
      {xs && <Drawer open={infoOpen} side="right" title="Info" onClose={() => toggleInfo(false)}>{infoPanel}</Drawer>}
      {v.status === 'complete' && !summaryClosed && (
        <SessionSummary
          view={v}
          items={summaryItems}
          onClose={() => setSummaryClosed(true)}
          onRunAgain={() => { dropLive(); navigate({ area: 'practice', page: 'play', drill: drillRef, seed: (Math.random() * 2 ** 31) >>> 0 }); }}
          onReview={() => navigate({ area: 'review', page: 'hands', params: { f: `session:${v.record.id}` } })}
          onRetryMistakes={(spots) => playSpots(spots, `retry-${v.record.id}`, `Retry: ${drill.name}`)}
          onRewind={(spot) => playSpots([spot], `replay-${v.record.id}`, `Replay: ${drill.name}`)}
          onStudy={(it) => study(it.d, it.cards)}
          onDrill={(it) => setDrillThis({ d: it.d, hand: it.cards?.join('') ?? undefined, seed: it.seed })}
        />
      )}
      {drillThis && <DrillThis decision={drillThis.d} hand={drillThis.hand} seed={drillThis.seed} onClose={() => setDrillThis(null)} />}
    </div>
  );

  function playSpots(spots: Spot[], id: string, name: string) {
    const d: Drill = { ...drill, id, name, builtIn: false, start: { kind: 'spots', spots }, mode: { ...drill.mode, game: 'spot', handsPerSession: spots.length } };
    dropLive();
    navigate({ area: 'practice', page: 'play', drill: encodeDrill(d), seed: 1 });
  }
}

function timeoutText(d: DecisionRecord): string {
  if (d.chosen === 'check') return 'Time ran out: auto-checked';
  if (d.chosen === 'fold') return 'Time ran out: auto-folded';
  return 'Time ran out: stood pat';
}

/** State that resets whenever `key` changes (per-decision UI state without effects). */
function useKeyed<T>(key: string, init: () => T): [T, (f: T | ((x: T) => T)) => void] {
  const [st, setSt] = useState<{ k: string; v: T } | null>(null);
  const value = st && st.k === key ? st.v : init();
  const set = useCallback((f: T | ((x: T) => T)) => {
    setSt((p) => {
      const cur = p && p.k === key ? p.v : init();
      return { k: key, v: typeof f === 'function' ? (f as (x: T) => T)(cur) : f };
    });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, set];
}

// ───────────── info panel ─────────────
function InfoPanel({ hidden, onToggle, strategy, ranges, handInfo, historyInfo }: { hidden: InfoKey[]; onToggle(k: InfoKey): void; strategy: React.ReactNode; ranges: React.ReactNode; handInfo: React.ReactNode; historyInfo: React.ReactNode }) {
  const body: Record<InfoKey, React.ReactNode> = { strategy, ranges, hand: handInfo, history: historyInfo };
  return (
    <section className={s.info} aria-label="Info panel">
      <div className={s.infoHead}>Info</div>
      {INFO_KEYS.map((k) => {
        const off = hidden.includes(k);
        return (
          <div key={k} className={s.infoSection}>
            <div className={s.infoTitle}>
              <span>{INFO_LABEL[k]}</span>
              <IconButton icon={off ? 'eye-off' : 'eye'} size="sm" label={`${off ? 'Show' : 'Hide'} ${INFO_LABEL[k]}`} active={!off} onClick={() => onToggle(k)} />
            </div>
            {!off && <div className={s.infoBody}>{body[k]}</div>}
          </div>
        );
      })}
    </section>
  );
}

function StrategyInfo({ env, nodeId, heroRow, caption }: { env: NonNullable<SessionView['env']>; nodeId: string; heroRow: number | null; caption: string }) {
  const node = env.adapter.node(nodeId);
  if (!node || node.actions.length === 0) return <p className={s.dim}>No decision node.</p>;
  const rows = node.rows.map((r, i) => ({ r, i })).filter(({ i }) => node.rowStatus[i] === 'on' || node.rowStatus[i] === 'fallback' || i === heroRow);
  const fills = node.actions.map((a) => actionFill({ family: a.family, level: a.level, key: a.key }));
  return (
    <div className={s.stratList}>
      <div className={s.stratCaption}>{caption}</div>
      <div className={s.dim}>{node.actions.map((a) => a.short || a.label).join(' · ')} · class-level σ</div>
      {rows.map(({ r, i }) => (
        <div key={r.key} className={s.stratRow} data-hero={i === heroRow ? '' : undefined}>
          <span className={s.stratLabel}>{r.short || r.label}{i === heroRow ? ' (you)' : ''}</span>
          <FreqBar height={14} showLabels="never" segments={node.actions.map((a, j) => ({ key: a.key, value: node.strategy[i]?.[j] ?? 0, color: fills[j].color, ink: fills[j].ink, label: a.label }))}
            ariaLabel={`${r.label}: ${node.actions.map((a, j) => `${a.label} ${Math.round((node.strategy[i]?.[j] ?? 0) * 100)}%`).join(', ')}`} />
        </div>
      ))}
    </div>
  );
}

function RangesInfo({ env, hand, showVillain }: { env: NonNullable<SessionView['env']>; hand: NonNullable<SessionView['hand']>; showVillain: boolean }) {
  if (!env.derive) return <p className={s.dim}>Reach is not available for this solution.</p>;
  const seats = hand.seats.filter((x) => x.seat === hand.heroSeat || showVillain);
  const out = seats.map((x) => {
    let reach: Float64Array | null;
    let space: 'pre' | 'post' = 'pre';
    let model = false;
    try {
      const r = env.derive?.reachAlong(hand.path, x.seat);
      if (r?.post) { reach = r.post; space = 'post'; model = r.model; } else reach = r?.pre ?? null;
    } catch { reach = null; }
    const rows = env.adapter.rowsFor(space);
    const total = reach ? reach.reduce((a, b) => a + b, 0) : 0;
    const top = reach ? Array.from(reach).map((w, i) => ({ w: total ? w / total : 0, label: rows[i]?.short ?? String(i) })).filter((o) => o.w > 0.005).sort((a, b) => b.w - a.w).slice(0, 8) : [];
    return { seat: x.seat, top, model };
  });
  return (
    <div className={s.stratList}>
      {out.map((o) => (
        <div key={o.seat}>
          <div className={s.dim}>
            {env.adapter.seats[o.seat]?.label}{o.seat === hand.heroSeat ? ' (you)' : ''}
            {o.model && <EstimateTag kind={env.cardModelBorrowed ? 'borrowed' : 'model'} detail={env.cardModelBorrowed ? HONEST.tdPostTiers : undefined} />}
          </div>
          <div className={s.reachList}>{o.top.length ? o.top.map((t) => <span key={t.label} className={s.num}>{t.label} {(t.w * 100).toFixed(0)}%</span>) : <span className={s.dim}>no reach</span>}</div>
        </div>
      ))}
      {!showVillain && <p className={s.dim}>Opponent range: enable it in the drill’s Display tab.</p>}
    </div>
  );
}

function HandInfo({ env, hand, showOdds }: { env: NonNullable<SessionView['env']>; hand: NonNullable<SessionView['hand']>; showOdds: boolean }) {
  const [cum, setCum] = useState(true);
  const h = hand.seats[hand.heroSeat];
  const pre = h.preRow != null ? env.adapter.rowsFor('pre')[h.preRow]?.label : null;
  const post = h.postRow != null && h.draws.length ? env.adapter.rowsFor('post')[h.postRow]?.label : null;
  const node = env.adapter.node(hand.nodeId);
  const preKey = h.preRow != null ? env.adapter.rowsFor('pre')[h.preRow]?.key : null;
  const drawStep = hand.status === 'hero' && node?.kind === 'draw' && h.draws.length === 0;
  const real = hand.cardsKind === 'real' && hand.heroCards;
  return (
    <div className={s.stratList}>
      <dl className={s.dl}>
        <dt>Start class</dt><dd>{pre ?? hand.heroClassStart ?? '–'}</dd>
        {post && <><dt>Tier</dt><dd>{post}</dd></>}
        <dt>Cards</dt><dd>{hand.cardsKind === 'real' ? 'real' : hand.cardsKind === 'illustrative' ? 'illustrative (class-level)' : 'class-level only'}</dd>
        {env.family === 'rc' && real && <><dt>Blocker</dt><dd>{blockerText(env, hand.heroCards ?? [])}</dd></>}
        <dt>Hand seed</dt><dd className={s.mono}>{hand.handSeed}</dd>
      </dl>
      {showOdds && (
        drawStep && real && env.cardModel && preKey
          ? <DrawMakes game={env.game} rowKey={preKey} cardModel={env.cardModel} hand={hand.heroCards} dead={hand.dead} cumulative={cum} onCumulative={setCum} />
          : <p className={s.dim}>Draw odds (exact outs for your hand) appear at your draw decisions{real ? '' : ' with real cards'}.</p>
      )}
    </div>
  );
}

function HistoryInfo({ hand, env }: { hand: NonNullable<SessionView['hand']>; env: NonNullable<SessionView['env']> }) {
  if (!hand.line.length) return <p className={s.dim}>No actions yet.</p>;
  return (
    <ol className={s.histList}>
      {hand.line.map((l, i) => <li key={i}><span className={s.dim}>{streetText(env.family, l.street)}</span> {env.adapter.seats[l.seat]?.label} {l.label}</li>)}
    </ol>
  );
}
