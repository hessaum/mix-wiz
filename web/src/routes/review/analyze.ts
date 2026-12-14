// Review › Review a hand: grades the hero's decisions of a hand entered in the Wizard or pasted as text (SPEC §2.10.3).
// Each hero step is located in the solved tree (sizes not in the tree map to the nearest and are labelled
// "matched size: …"; `@POS` expands to the folds it stands for), graded with §2.9.5, and excluded jointly when its node
// is off-path (class A or B, D10; off-path nodes are tree nodes, the line continues through them) or the hero's row is
// not on there. Steps outside the solved tree leave the hand "Partially analyzed" with the reason.
// Pure module (relative imports, no React / DOM), so `node --test` runs it with a mock adapter.
import type { SolutionId } from '../../contracts/ids.ts';
import type { ActionView, NodeView, OffPathClass, PathStep, TreeAdapter } from '../../contracts/node.ts';
import type { DecisionRecord, HandRecord } from '../../contracts/practice.ts';
import { gradeDecision, type GradeOutput } from '../../domain/grading.ts';
import { sameToken, isDrawToken, splitStreets } from '../../domain/lineFilter.ts';
import { afterDraws, dealtCards, seatLabelOf, type ParsedHandText } from '../../domain/hhParse.ts';
import { classifyFirstGuess, postTierFirstGuess } from '../../domain/lookup.ts';
import { handSize } from '../../domain/cards.ts';

export interface AnalyzeDeps {
  adapter: TreeAdapter;
  /** `DeriveApi.offPath` of the node reached by `path`. */
  offPath(path: PathStep[]): OffPathClass;
  /** Opponent mix at a node (per display action), reach-weighted; used to explain class B ("BB never stands pat …"). */
  oppMix?(nodeId: string, path: PathStep[], seat: number): number[] | null;
}

export interface AnalyzeInput {
  id: string;
  source: 'manual' | 'paste';
  sol: SolutionId;
  heroSeat: number;
  /** Dealt cards (the saved HandRecord.heroCards is the final hand after the draws). */
  heroCards: string[] | null;
  /** Hero row key in the pre-draw space (class slug). */
  heroClass: string | null;
  /** Hero row key in the post space after draw round k (index k − 1), e.g. 'm3'. */
  heroTiers: (string | null)[];
  /** Full line as entered / written (sizes may differ from the tree). */
  line: string[];
  draws: HandRecord['draws'];
  villains?: HandRecord['villains'];
  end?: HandRecord['end'];
  at: number;
  rawText?: string;
  /** Extra partial reasons decided before analysis (e.g. depth snapped to the nearest solved depth). */
  notes?: string[];
  /**
   * Per written line token: true when the text marks it as the hero's decision ("(hero)"). Hero-seat steps marked
   * false were played by the drill (pre-draw of a drill that starts at the draw) and are not graded. Absent: every
   * hero-seat step is a decision (Wizard).
   */
  heroFlags?: boolean[];
}

/** Reason of a hero-seat step the pasted text does not mark "(hero)". */
export const PRESET_REASON = 'played by the drill, not your decision';
/** Reason of a hero decision whose own row is off at an on-path node. */
export const ROW_OFF_REASON = 'off-path: your class never reaches this line in equilibrium';

export interface AnalyzedStep {
  lineIdx: number;
  token: string;
  isHero: boolean;
  /** Hero-seat step the text did not mark as a hero decision (see `AnalyzeInput.heroFlags`); not graded, not counted. */
  preset?: boolean;
  /** Not in the solved tree. */
  outside: boolean;
  action: ActionView | null;
  nodeId: string | null;
  matchedSize?: string;
  offPath: OffPathClass;
  graded: boolean;
  reason?: string;
  decision?: DecisionRecord;
}

export interface AnalyzeResult {
  hand: HandRecord;
  status: 'analyzed' | 'partial' | 'unsupported';
  reasons: string[];
  steps: AnalyzedStep[];
  graded: number;
  heroSteps: number;
}

const VERB: Record<string, string> = {
  p: 'stands pat', d1: 'draws 1', d2: 'draws 2', d3: 'draws 3', f: 'folds', c: 'calls', x: 'checks', l: 'limps', a: 'goes all-in',
};

/** Verb of a token; an action labelled "Complete" (Triple Draw SB) completes rather than calls, a "Limp" limps. */
function verbOf(tok: string, label?: string): string {
  if (label === 'Complete') return 'completes';
  if (label === 'Limp') return 'limps';
  if (VERB[tok]) return VERB[tok];
  if (tok.startsWith('b')) return 'bets';
  if (tok.startsWith('r')) return 'raises';
  return `plays ${tok}`;
}

/**
 * "in a single-raised pot", "in a limped pot", "in a 3-bet pot" … from the pre-draw street. A limp is `l` anywhere before
 * the first raise (multiway: `@SB l`); Triple Draw's SB complete is its first-action `c` (`family` 'td').
 */
export function potTypeText(line: readonly string[], family?: string): string {
  const pre = (splitStreets(line)[0] ?? []).filter((t) => !t.startsWith('@'));
  const raises = pre.filter((t) => /^[ra]/.test(t)).length;
  const firstRaise = pre.findIndex((t) => /^[ra]/.test(t));
  const before = firstRaise < 0 ? pre : pre.slice(0, firstRaise);
  const limped = before.includes('l') || (family === 'td' && pre[0] === 'c');
  const word = family === 'td' && pre[0] === 'c' ? 'completed' : 'limped';
  if (limped) return raises === 0 ? `in a ${word} pot` : raises === 1 ? `in a raised ${word} pot` : `in a re-raised ${word} pot`;
  if (raises <= 1) return 'in a single-raised pot';
  if (raises === 2) return 'in a 3-bet pot';
  return `in a ${raises + 1}-bet pot`;
}

function actionMatchesToken(a: ActionView, tok: string): boolean {
  if (a.token === tok) return true;
  return sameToken(a.token, tok) || sameToken(tok, a.token);
}

function writtenSize(tok: string): { kind: 'r' | 'b'; value: number } | null {
  const m = /^([rb])(\d+(?:\.\d+)?)$/.exec(tok);
  return m ? { kind: m[1] as 'r' | 'b', value: Number(m[2]) } : null;
}

const trimPct = (x: number) => String(Math.round(x * 10) / 10);

/** "Bet 75% (you: 70%)" when the written size differs from the tree's (the UI prefixes "matched size: "). */
function matchedSizeLabel(a: ActionView, tok: string): string | undefined {
  const w = writtenSize(tok);
  if (!w) return undefined;
  if (w.kind === 'b' && a.potPct != null && Math.abs(a.potPct - w.value) > 0.51) return `${a.key.startsWith('raise') ? 'Raise' : 'Bet'} ${trimPct(a.potPct)}% (you: ${trimPct(w.value)}%)`;
  if (w.kind === 'r' && a.sizeBb != null && Math.abs(a.sizeBb - w.value) > 0.051) return `${a.label} (you: ${w.value}bb)`;
  return undefined;
}

/** Nearest aggressive action of the same kind for a sized token (`b70` → the bet closest to 70% pot, `r3` → raise closest to 3bb). */
function nearestSized(actions: readonly ActionView[], tok: string): number {
  const w = writtenSize(tok);
  if (!w) return -1;
  let best = -1;
  let bestD = Infinity;
  actions.forEach((a, k) => {
    if (a.family !== 'aggressive' || a.token[0] !== w.kind) return;
    const v = w.kind === 'b' ? a.potPct : a.sizeBb;
    if (v == null) return;
    const dlt = Math.abs(v - w.value);
    if (dlt < bestD) { bestD = dlt; best = k; }
  });
  return best;
}

/** True when a line can continue below this action: the child is a node, on- or off-path (`empty`: every row of its actor is off). */
export const steppable = (a: ActionView) => a.child.id != null && (a.child.state === 'node' || a.child.state === 'empty');

export interface Located {
  /** The line with `@POS` expanded into the folds it stands for (aligned with `path` up to `consumed`). */
  line: string[];
  /** Index of each `line` token in the written line. */
  src: number[];
  path: PathStep[];
  actions: ActionView[];
  nodes: NodeView[];
  consumed: number;
}

/**
 * Steps through the line node by node, through off-path nodes too (they are tree nodes, graded as off-path later);
 * `@POS` expands to the folds before POS acts. Stops at the first token the tree cannot place, or after a step whose
 * child is terminal, pruned or closed.
 */
export function locate(adapter: TreeAdapter, written: readonly string[]): Located {
  const res = adapter.resolve([...written]);
  const out: Located = { line: [], src: [], path: [], actions: [], nodes: [], consumed: 0 };
  const push = (node: NodeView, idx: number, i: number) => {
    const a = node.actions[idx];
    out.line.push(a.token);
    out.src.push(i);
    out.path.push({ nodeId: node.id, actionIdx: idx, token: a.token });
    out.actions.push(a);
    out.nodes.push(node);
  };
  let id = adapter.rootId;
  let i = 0;
  walk: for (; i < written.length; i++) {
    const tok = written[i];
    if (tok.startsWith('@')) {
      const pos = tok.slice(1);
      for (let guard = 0; guard < 16; guard++) {
        const node = adapter.node(id);
        if (!node?.actor || node.kind === 'terminal') break walk;
        if (node.actor.label === pos) continue walk;
        const fi = node.actions.findIndex((a) => a.family === 'fold');
        if (fi < 0 || !steppable(node.actions[fi])) break walk;
        push(node, fi, i);
        id = node.actions[fi].child.id as string;
      }
      break;
    }
    const node = adapter.node(id);
    if (!node || node.kind === 'terminal' || node.actions.length === 0) break;
    // prefer the adapter's resolution (nearest size) while it walks the same nodes, else match by token / nearest size
    let idx = -1;
    const step = res.path[out.path.length];
    if (step && step.nodeId === id) idx = step.actionIdx;
    if (idx < 0) idx = node.actions.findIndex((a) => actionMatchesToken(a, tok));
    if (idx < 0) idx = nearestSized(node.actions, tok);
    if (idx < 0) break;
    push(node, idx, i);
    const a = node.actions[idx];
    if (!steppable(a)) { i++; break; }
    id = a.child.id as string;
  }
  out.consumed = out.path.length;
  for (; i < written.length; i++) { out.line.push(written[i]); out.src.push(i); }
  return out;
}

/** The hero's row at a node: the pre class, or the tier after the `drawsDone` completed draw rounds. */
function heroRowAt(input: AnalyzeInput, node: NodeView, drawsDone: number): string | null {
  if (node.rows.length > 0 && node.rows[0].space === 'post') return input.heroTiers[drawsDone - 1] ?? null;
  return input.heroClass;
}

function safeOffPath(deps: AnalyzeDeps, path: PathStep[]): OffPathClass {
  try { return deps.offPath(path); } catch { return 'on'; }
}

export function analyzeHand(input: AnalyzeInput, deps: AnalyzeDeps): AnalyzeResult {
  const { adapter } = deps;
  const reasons: string[] = [...(input.notes ?? [])];
  const loc = locate(adapter, input.line);
  const line = loc.line;
  const actors = line.map(() => -1);
  const steps: AnalyzedStep[] = [];
  const decisions: DecisionRecord[] = [];
  const heroLabel = seatLabelOf(input.sol, input.heroSeat);
  let drawRounds = 0;
  let heroSteps = 0;
  let graded = 0;
  for (let i = 0; i < line.length; i++) {
    const tok = line[i];
    if (i > 0 && isDrawToken(tok) && !isDrawToken(line[i - 1])) drawRounds++;
    if (i >= loc.consumed) {
      const last = loc.actions[loc.actions.length - 1];
      const node = i === loc.consumed ? adapter.node(loc.path.length > 0 ? (last.child.id ?? '') : adapter.rootId) : null;
      const isHeroGuess = node?.actor ? node.actor.seat === input.heroSeat : false;
      if (i === loc.consumed) {
        const at = loc.path.length > 0 ? adapter.tokensOf(loc.path).join('-') : 'the root';
        const why = last && last.child.state === 'pruned' ? `the line after ${at} continues in the solver but is not exported (low reach)`
          : last && last.child.state === 'closed' ? (input.sol.family === 'mw' ? 'multiway post-draw not solved' : `the solved tree ends after ${at}`)
          : last && last.child.state === 'terminal' ? `the hand is over after ${at}`
          : input.sol.family === 'mw' && isDrawToken(tok) ? 'multiway post-draw not solved'
          : `"${tok}" is not in the solved tree after ${at}`;
        reasons.push(`outside the solved tree: ${why}`);
      }
      steps.push({ lineIdx: i, token: tok, isHero: isHeroGuess, outside: true, action: null, nodeId: null, offPath: 'on', graded: false, reason: 'outside the solved tree' });
      continue;
    }
    const node = loc.nodes[i];
    const action = loc.actions[i];
    const pathTo = loc.path.slice(0, i);
    const actorSeat = node.actor?.seat ?? -1;
    actors[i] = actorSeat;
    const isHero = actorSeat === input.heroSeat;
    const matchedSize = matchedSizeLabel(action, tok);
    if (!isHero) {
      steps.push({ lineIdx: i, token: tok, isHero, outside: false, action, nodeId: node.id, matchedSize, offPath: 'on', graded: false });
      continue;
    }
    // A pasted text marks the hero's own decisions "(hero)"; hero-seat rows without the mark were played by the drill
    // (e.g. the pre-draw of a drill that starts at the draw): they are part of the line, not decisions.
    if (input.heroFlags && input.heroFlags[loc.src[i]] === false) {
      steps.push({ lineIdx: i, token: tok, isHero, preset: true, outside: false, action, nodeId: node.id, matchedSize, offPath: 'on', graded: false, reason: PRESET_REASON });
      continue;
    }
    heroSteps++;
    const off = safeOffPath(deps, pathTo);
    const rowKey = heroRowAt(input, node, isDrawToken(tok) ? drawRounds - 1 : drawRounds);
    const rowIdx = rowKey == null ? -1 : node.rows.findIndex((r) => r.key === rowKey);
    const rowOn = rowIdx >= 0 && node.rowStatus[rowIdx] !== 'off' && Math.max(...node.strategy[rowIdx]) > 0.005;
    const mix = rowIdx >= 0 ? node.strategy[rowIdx] : node.actions.map(() => 0);
    // §5.3: no EV where the hero's row is never reached (class A / C node, or the row is off here); B keeps the raw-profile EV
    const evShown = rowIdx >= 0 && node.ev != null && off !== 'A' && off !== 'C' && rowOn;
    const evRow = evShown ? node.ev![rowIdx].map((x) => (Number.isFinite(x) ? x : null)) : null;
    const evAny = rowIdx >= 0 && node.ev ? node.ev[rowIdx].some((x) => Number.isFinite(x)) : false;
    const basis: 'ev' | 'freq' = adapter.capabilities.grading === 'ev' && evAny ? 'ev' : 'freq';
    let reason: string | undefined;
    let g: GradeOutput | null = null;
    if (off === 'A' || off === 'B' || off === 'C') {
      reason = off === 'A' ? `off-path: no ${heroLabel} class reaches this line in equilibrium` : explainB(input, loc, i, deps);
    } else if (rowIdx < 0) {
      reason = rowKey == null ? 'your hand class is unknown here (enter your cards)' : `your class ${rowKey} is not a row of this node`;
    } else if (!rowOn) {
      reason = ROW_OFF_REASON;
    } else {
      g = gradeDecision({ basis, mix, ev: evRow, chosen: loc.path[i].actionIdx, potBb: node.potBb });
    }
    const options = node.actions.map((a, k) => ({ key: a.key, label: a.label, freq: mix[k] ?? 0, ev: evRow ? evRow[k] : null }));
    let target = 0;
    for (let k = 1; k < mix.length; k++) if (mix[k] > mix[target]) target = k;
    const d: DecisionRecord = {
      solKey: adapter.key, tokens: adapter.tokensOf(pathTo), nodeId: node.id, street: node.street, seat: input.heroSeat, rowKey: rowKey ?? '',
      options, chosen: action.key, gradedAs: action.label, target: node.actions[target]?.key ?? action.key,
      grade: g ? g.grade : null, basis, ...(g ? {} : { unscored: 'offpath' as const }), score: g ? g.score : null,
      lossBb: g ? g.lossBb : null, lossPct: g ? g.lossPct : null, freqDiff: g ? g.freqDiff : null,
      decisionType: node.kind === 'draw' ? 'draw' : 'bet', potBb: node.potBb, offPath: off, ...(matchedSize ? { matchedSize } : {}), ms: 0,
    };
    if (g) graded++;
    else if (reason && !reasons.includes(reason)) reasons.push(reason);
    decisions.push(d);
    steps.push({ lineIdx: i, token: tok, isHero, outside: false, action, nodeId: node.id, matchedSize, offPath: off, graded: !!g, reason, decision: d });
  }
  // The line may end on (or pass through) an off-path node after the hero's last decision: report it too.
  if (loc.consumed === line.length && loc.path.length > 0) {
    const last = loc.actions[loc.actions.length - 1];
    if (steppable(last)) {
      const endOff = safeOffPath(deps, loc.path);
      if (endOff !== 'on') {
        const endNode = adapter.node(last.child.id as string);
        const own = endOff === 'A' && endNode?.actor?.seat === input.heroSeat;
        const reason = own ? `off-path: no ${heroLabel} class reaches this line in equilibrium` : explainB(input, loc, loc.path.length, deps);
        if (!reasons.some((x) => x.startsWith('off-path'))) reasons.push(reason);
      }
    }
  }
  const outside = steps.some((s) => s.outside);
  const status: AnalyzeResult['status'] = heroSteps === 0 && !outside ? 'unsupported' : graded === heroSteps && !outside && reasons.length === 0 ? 'analyzed' : 'partial';
  if (heroSteps === 0 && !outside) reasons.push('no hero decision on this line');
  const lastTok = line[line.length - 1];
  const end: HandRecord['end'] = input.end ?? {
    kind: outside ? 'partial' : lastTok === 'f' ? 'fold' : 'showdown', heroNetBb: null, text: outside ? 'Line leaves the solved tree' : '',
  };
  const hand: HandRecord = {
    id: input.id, source: input.source, sessionId: null, idx: 0, sol: input.sol, seed: null, heroSeat: input.heroSeat, heroCards: input.heroCards ? afterDraws(input.heroCards, input.draws) : null,
    heroClassStart: input.heroClass ?? '', draws: input.draws,
    villains: input.villains ?? villainsFrom(input, line, actors),
    decisions, end, status, ...(status === 'partial' ? { partialReason: reasons.join('; ') } : {}),
    ...(input.rawText ? { rawText: input.rawText } : {}), at: input.at,
  };
  return { hand, status, reasons, steps, graded, heroSteps };
}

function villainsFrom(input: AnalyzeInput, line: readonly string[], actors: number[]): HandRecord['villains'] {
  const out = new Map<number, number[]>();
  let round = 0;
  for (let i = 0; i < line.length; i++) {
    const t = line[i];
    if (i > 0 && isDrawToken(t) && !isDrawToken(line[i - 1])) round++;
    const s = actors[i];
    if (s < 0 || s === input.heroSeat) continue;
    const arr = out.get(s) ?? [];
    if (isDrawToken(t)) arr[round - 1] = t === 'p' ? 0 : Number(t.slice(1));
    out.set(s, arr);
  }
  if (out.size === 0 && input.sol.family !== 'mw') out.set(1 - input.heroSeat, []);
  return [...out.entries()].map(([seat, dc]) => ({ seat, classLabel: '', drawCounts: Array.from(dc, (x) => x ?? 0) }));
}

/**
 * What the opponent never does: the action family when it never plays any size of it ("never bets"), else the size
 * ("never bets 75% pot", "never raises to 19bb").
 */
function neverText(node: NodeView, idx: number, mix: readonly number[]): string {
  const a = node.actions[idx];
  if (a.family !== 'aggressive') return verbOf(a.token, a.label);
  const famTotal = node.actions.reduce((s, b, k) => s + (b.family === 'aggressive' && b.token[0] === a.token[0] ? (mix[k] ?? 0) : 0), 0);
  if (famTotal < 0.0005) return verbOf(a.token, a.label);
  if (a.potPct != null) return `${a.key.startsWith('raise') ? 'raises' : 'bets'} ${trimPct(a.potPct)}% pot`;
  if (a.sizeBb != null) return `raises to ${trimPct(a.sizeBb)}bb`;
  return `plays ${a.label}`;
}

/** "off-path (BB never stands pat in a single-raised pot)": the opponent action whose reach-weighted frequency is 0. */
function explainB(input: AnalyzeInput, loc: Located, upto: number, deps: AnalyzeDeps): string {
  for (let j = 0; j < upto; j++) {
    const node = loc.nodes[j];
    const seat = node.actor?.seat;
    if (seat == null || seat === input.heroSeat) continue;
    const mix = deps.oppMix?.(node.id, loc.path.slice(0, j), seat);
    if (!mix) continue;
    const a = loc.path[j].actionIdx;
    if ((mix[a] ?? 0) < 0.0005) {
      const who = seatLabelOf(input.sol, seat);
      return `off-path (${who} never ${neverText(node, a, mix)} ${potTypeText(loc.line.slice(0, j), input.sol.family)})`;
    }
  }
  return 'off-path: the opponent never reaches this line';
}

/** Analysis input of a parsed hand text (Paste hand). Post tiers: the `· tier mN` tags, else the cards after each draw. */
export function inputFromParsed(p: ParsedHandText, opts: { id?: string; at?: number } = {}): AnalyzeInput | null {
  const h = p.hand;
  if (!p.ok || !h || !h.sol || h.heroSeat == null || !p.line) return null;
  const game = h.sol.game;
  const cards = h.heroCards && h.heroCards.length === handSize(game) ? dealtCards(h.heroCards, h.draws ?? []) : null;
  let heroClass = h.heroClassStart || null;
  if (!heroClass && cards) { try { heroClass = classifyFirstGuess(game, cards); } catch { heroClass = null; } }
  const rounds = splitStreets(p.line).filter((s) => isDrawToken(s[0])).length;
  const tiers: (string | null)[] = Array.from({ length: rounds }, () => null);
  if (cards) {
    let cur = [...cards];
    const draws = [...(h.draws ?? [])].sort((a, b) => a.round - b.round);
    for (let k = 1; k <= rounds; k++) {
      const d = draws.find((x) => x.round === k);
      if (d) {
        if (d.drawn.length !== d.discarded.length) break;
        cur = [...cur.filter((c) => !d.discarded.includes(c)), ...d.drawn];
      } else if (p.steps?.some((s) => s.isHero && s.street === `draw${k}` && s.token !== 'p')) break;
      try { const t = postTierFirstGuess(game, cur); tiers[k - 1] = t == null ? null : `m${t}`; } catch { tiers[k - 1] = null; }
    }
  }
  for (const st of p.steps ?? []) {
    if (!st.isHero || !st.tier) continue;
    const done = splitStreets([...st.prefix, st.token]).filter((s) => isDrawToken(s[0])).length - (isDrawToken(st.token) ? 1 : 0);
    if (done >= 1) tiers[done - 1] = st.tier;
  }
  return {
    id: opts.id ?? h.id ?? `p_${Date.now().toString(36)}`, source: 'paste', sol: h.sol, heroSeat: h.heroSeat, heroCards: cards,
    heroClass, heroTiers: tiers, line: p.line, ...(p.steps && p.steps.length === p.line.length ? { heroFlags: p.steps.map((st) => st.isHero) } : {}), draws: h.draws ?? [], ...(h.villains?.length ? { villains: h.villains } : {}),
    ...(h.end && (h.end.heroNetBb != null || h.end.text) ? { end: h.end } : {}), at: opts.at ?? h.at ?? Date.now(), ...(h.rawText ? { rawText: h.rawText } : {}),
  };
}
