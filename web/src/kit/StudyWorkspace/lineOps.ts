// Pure line operations of the Study route (SPEC §1.3.2, §2.4, §2.11, §2.12): taking an action at any step, back /
// forward, the seeded range-weighted random line, `@POS` starts, the off-path reason (B/C) and the on-path siblings
// (A), and the "Train this" drill. Relative imports only (node --test). Owner: WP2.
import type { DeriveApi } from '../../contracts/data.ts';
import type { SolutionId } from '../../contracts/ids.ts';
import type { ActionView, NodeView, PathStep, TreeAdapter } from '../../contracts/node.ts';
import type { Drill } from '../../contracts/practice.ts';
import { randInt, sfc32 } from '../../domain/rng.ts';
import { STREET_LABEL } from '../../domain/units.ts';
import { potType } from '../SpotFinder/model.ts';
import { stripLabel } from '../LineStrip/model.ts';
import { matchToken } from '../../data/adapters/common.ts';
import type { PreflopSpot } from '../../data/derive/previewSpots.ts';

export type TakeResult =
  | { kind: 'go'; path: PathStep[]; tokens: string[] }
  | { kind: 'blocked'; state: 'pruned'; action: ActionView }
  | { kind: 'end'; state: 'closed' | 'terminal'; action: ActionView; path: PathStep[]; tokens: string[] };

/** Take display action `actionIdx` at step `stepIndex` (= path.length for the current node). Re-branches the line. */
export function takeAt(adapter: TreeAdapter, path: readonly PathStep[], currentId: string, stepIndex: number, actionIdx: number): TakeResult | null {
  const nodeId = stepIndex < path.length ? path[stepIndex].nodeId : stepIndex === path.length ? currentId : null;
  if (nodeId == null) return null;
  const node = adapter.node(nodeId);
  const a = node?.actions[actionIdx];
  if (!node || !a) return null;
  const next = [...path.slice(0, stepIndex), { nodeId, actionIdx, token: a.token }];
  if (a.child.state === 'pruned') return { kind: 'blocked', state: 'pruned', action: a };
  if (!a.child.id && (a.child.state === 'closed' || a.child.state === 'terminal')) {
    return { kind: 'end', state: a.child.state, action: a, path: next, tokens: adapter.tokensOf(next) };
  }
  if (!a.child.id) return { kind: 'blocked', state: 'pruned', action: a };
  return { kind: 'go', path: next, tokens: adapter.tokensOf(next) };
}

/** A line whose last token takes an action into a closed or terminal child that has no node (mw "to the draw" / "hand
 * over", hu/pre closed): the URL keeps that token and the page shows the end card at the parent (§2.12, §1.3.2). */
export interface LineEnd { path: PathStep[]; parent: PathStep[]; action: ActionView; state: 'closed' | 'terminal'; tokens: string[] }

/** The end state `tokens` describe, or null when they resolve fully or stop short for another reason. */
export function lineEnd(adapter: TreeAdapter, tokens: readonly string[]): LineEnd | null {
  if (!tokens.length) return null;
  let r: ReturnType<TreeAdapter['resolve']>;
  try { r = adapter.resolve([...tokens]); } catch { return null; }
  if (r.status !== 'partial' || r.consumed !== tokens.length - 1) return null;
  const node = adapter.node(r.nodeId);
  if (!node || node.kind === 'terminal') return null;
  const tok = tokens[tokens.length - 1];
  let i = node.actions.findIndex((a) => a.token === tok);
  if (i < 0) i = matchToken(node.actions, tok);
  const a = node.actions[i];
  if (!a || a.child.id || (a.child.state !== 'closed' && a.child.state !== 'terminal')) return null;
  const path = [...r.path, { nodeId: node.id, actionIdx: i, token: a.token }];
  return { path, parent: r.path, action: a, state: a.child.state, tokens: adapter.tokensOf(path) };
}

/** Readable steps of a path: ["LP Open 2.5", "BB Call", "BB D2"]. */
export function stepsText(adapter: TreeAdapter, path: readonly PathStep[]): string[] {
  return path.map((st) => {
    const n = adapter.node(st.nodeId);
    const a = n?.actions[st.actionIdx];
    return `${n?.actor?.label ?? ''} ${a ? stripLabel(a) : st.token}`.trim();
  });
}

/** Multiway: the only seat left after `a` at `node` (a fold that ends the hand), or null. */
export function lastSeatAfter(adapter: TreeAdapter, node: NodeView, a: ActionView): string | null {
  const b = node.betting;
  if (!b || !node.actor) return null;
  const active = [...b.active];
  if (a.family === 'fold') active[node.actor.seat] = false;
  const left = active.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
  return left.length === 1 ? (adapter.seats[left[0]]?.label ?? null) : null;
}

/** Hand-over winner of a terminal reached by a fold (HU: the other seat; mw: the only active seat). */
export function foldWinner(adapter: TreeAdapter, path: readonly PathStep[]): string | null {
  const last = path[path.length - 1];
  const n = last ? adapter.node(last.nodeId) : null;
  const a = n?.actions[last.actionIdx];
  if (!n?.actor || !a || a.family !== 'fold') return null;
  if (n.betting) return lastSeatAfter(adapter, n, a);
  const others = adapter.seats.filter((x) => x.idx !== n.actor!.seat);
  return others.length === 1 ? others[0].label : null;
}

/** Tokens one action back (null at the root). */
export function backTokens(adapter: TreeAdapter, path: readonly PathStep[]): string[] | null {
  if (!path.length) return null;
  return adapter.tokensOf(path.slice(0, -1));
}

/**
 * Redo stack for `]`: when going back from `from` to `to`, push `from`; any other navigation clears the stack unless
 * the new line is a prefix-extension consistent with the top entry.
 */
export function pushRedo(stack: string[][], from: string[]): string[][] { return [...stack, from].slice(-64); }
export function popRedo(stack: string[][]): { tokens: string[] | null; stack: string[][] } {
  if (!stack.length) return { tokens: null, stack };
  return { tokens: stack[stack.length - 1], stack: stack.slice(0, -1) };
}

/** A frequency below this is "never" (off-path reasons, on-path siblings, random-line weights). */
const NEVER = 0.0005;

function isEnterable(a: ActionView, adapter: TreeAdapter): boolean {
  return !!a.child.id && a.child.state !== 'pruned' && !!adapter.node(a.child.id);
}

/** Enterable and not ending the hand (random-line candidates). */
function continues(a: ActionView, adapter: TreeAdapter): boolean {
  if (!isEnterable(a, adapter) || a.child.state === 'terminal' || a.child.state === 'closed') return false;
  return adapter.node(a.child.id!)?.kind !== 'terminal';
}

/**
 * Seeded random line (§2.11 R): walk from the root picking actions by the actor's reach-weighted frequency, up to a
 * random length (1..maxLen). Pruned, missing, closed and terminal children get zero weight, as do actions the actor
 * (weighted by reach) never takes (< 0.05 %) and children `onPath` rejects (off-path A/B: no own row or the opponent
 * never reaches them). When no continuing action keeps any weight the walk ends at the current node, so the line never
 * wanders into 0 % branches and always stops on a decision node.
 */
export function randomLine(
  adapter: TreeAdapter, mixAt: (path: PathStep[], node: NodeView) => number[], seed: number, maxLen = 8,
  onPath?: (path: PathStep[]) => boolean,
): PathStep[] {
  const rnd = sfc32(seed >>> 0);
  const target = 1 + randInt(rnd, maxLen);
  let node = adapter.node(adapter.rootId);
  const path: PathStep[] = [];
  for (let k = 0; node && k < target; k++) {
    if (node.kind === 'terminal' || !node.actions.length) break;
    const mix = mixAt(path, node);
    const at = node;
    const opts = at.actions.map((a, i) => {
      const f = Math.max(0, mix[i] ?? 0);
      const ok = f >= NEVER && continues(a, adapter) && (!onPath || onPath([...path, { nodeId: at.id, actionIdx: i, token: a.token }]));
      return { a, i, w: ok ? f : 0 };
    });
    const total = opts.reduce((t, o) => t + o.w, 0);
    if (total <= 0) break;   // nothing the range actually plays continues: end the walk here
    let r = rnd() * total;
    let pick = opts.find((o) => o.w > 0)!;
    for (const o of opts) { if (o.w <= 0) continue; r -= o.w; if (r <= 0) { pick = o; break; } }
    const child = adapter.node(pick.a.child.id!);
    if (!child || child.kind === 'terminal') break;
    path.push({ nodeId: at.id, actionIdx: pick.i, token: pick.a.token });
    node = child;
  }
  return path;
}

/** `@POS` start (mw): fold every seat from the current node until `seat` acts; null when not reachable by folds. */
export function startAtSeat(adapter: TreeAdapter, path: readonly PathStep[], currentId: string, seat: number): PathStep[] | null {
  const out = [...path];
  let node = adapter.node(currentId);
  for (let k = 0; node && k < 16; k++) {
    if (node.actor?.seat === seat) return out;
    if (node.kind !== 'bet') return null;
    const fi = node.actions.findIndex((a) => a.family === 'fold');
    if (fi < 0) return null;
    const a = node.actions[fi];
    if (!a.child.id) return null;
    out.push({ nodeId: node.id, actionIdx: fi, token: a.token });
    node = adapter.node(a.child.id);
  }
  return null;
}


function verb(a: ActionView): string {
  if (a.family === 'draw') { const k = Math.round(a.level); return k === 0 ? 'stands pat' : `draws ${k}`; }
  if (a.family === 'fold') return 'folds';
  if (a.key === 'check') return 'checks';
  if (a.key === 'call') return 'calls';
  if (a.key === 'limp') return 'limps';
  if (a.family === 'allin') return 'goes all-in';
  return `plays ${a.label}`;
}

/** "a single-raised pot", "a limped pot", "an all-in pot" from a spot-finder pot type. */
export function potNoun(pot: string): string {
  const base = pot.startsWith('All-in') ? 'all-in' : pot.toLowerCase().replace(/ pot$/, '');
  return `${/^[aeiou]/.test(base) ? 'an' : 'a'} ${base} pot`;
}

const NO_ENV = (adapter: TreeAdapter) => ({ adapter, offPath: () => 'on' as const, mixAt: () => [] });

/** Where a path step happens, in words: "first in", "vs open", "in a single-raised pot", "on Bet 3 in a 3-bet pot". */
export function stepPlace(adapter: TreeAdapter, path: readonly PathStep[], i: number): string {
  const n = adapter.node(path[i].nodeId);
  const fam = adapter.sol.family;
  const f: 'hu' | 'rc' | 'td' = fam === 'td' ? 'td' : fam === 'rc' ? 'rc' : 'hu';
  const env = NO_ENV(adapter);
  if (!n) return '';
  if (n.street === 'pre') {
    if (i === 0) return 'first in';
    const prior = path.slice(0, i);
    if (fam === 'mw') {
      const acts = prior.map((st) => adapter.node(st.nodeId)?.actions[st.actionIdx]).filter((a): a is ActionView => !!a);
      const r = acts.filter((a) => a.family === 'aggressive' || a.family === 'allin').length;
      if (r === 0) return acts.some((a) => a.family === 'passive') ? 'vs limp' : 'first in';
      return r === 1 ? 'vs open' : `vs ${r}-bet`;
    }
    const { vs } = potType(env, { node: n, path: [...prior] }, f);
    return vs.replace(/^\S+\s+/, '');
  }
  let j = -1;
  for (let k = 0; k < i; k++) if (adapter.node(path[k].nodeId)?.street === 'pre') j = k;
  const pn = j >= 0 ? adapter.node(path[j].nodeId) : null;
  const pot = pn && fam !== 'mw' ? potNoun(potType(env, { node: pn, path: path.slice(0, j) }, f).pot) : null;
  const street = n.street === 'draw1' ? '' : f === 'td' ? `on ${STREET_LABEL.td[n.street]}` : 'after the draw';
  return [street, pot ? `in ${pot}` : ''].filter(Boolean).join(' ');
}

/** First step of the path whose action the actor (weighted by reach) never takes. */
export function offPathReason(adapter: TreeAdapter, derive: Pick<DeriveApi, 'mix' | 'reachAlong'>, path: readonly PathStep[]): string | null {
  for (let i = 0; i < path.length; i++) {
    const st = path[i];
    const n = adapter.node(st.nodeId);
    if (!n?.actor) continue;
    let mix: number[];
    try {
      const r = derive.reachAlong(path.slice(0, i), n.actor.seat);
      const space = n.rows[0]?.space ?? (n.street === 'pre' ? 'pre' : 'post');
      mix = derive.mix(n.id, space === 'post' ? r.post : r.pre);
    } catch { continue; }
    const f = mix[st.actionIdx];
    if (f != null && f < NEVER) {
      const a = n.actions[st.actionIdx];
      const where = stepPlace(adapter, path, i);
      return `${n.actor.label} never ${a ? verb(a) : 'takes this action'}${where ? ` ${where}` : ''}`;
    }
  }
  return null;
}

export interface Sibling { key: string; label: string; freq: number | null; stepIndex: number; actionIdx: number }

/** On-path sibling actions of the parent node (off-path A): the parent's actions the actor actually takes. */
export function onPathSiblings(adapter: TreeAdapter, path: readonly PathStep[], parentMix: number[]): Sibling[] {
  const last = path[path.length - 1];
  if (!last) return [];
  const parent = adapter.node(last.nodeId);
  if (!parent) return [];
  return parent.actions
    .map((a, i) => ({ key: a.key, label: a.label, freq: parentMix[i] ?? null, stepIndex: path.length - 1, actionIdx: i, a }))
    .filter((x) => x.actionIdx !== last.actionIdx && (x.freq == null || x.freq >= NEVER) && isEnterable(x.a, adapter))
    .map(({ a: _a, ...rest }) => { void _a; return rest; });
}

/** "Train this" drill: the current line as a one-spot drill (§2.11 T). */
export function trainDrill(sol: SolutionId, tokens: string[], heroLabel: string | null, now: number, defaults: Pick<Drill, 'hands' | 'mode' | 'display'>): Drill {
  return {
    id: `spot-${now.toString(36)}`, version: 1, name: tokens.length ? `Spot ${tokens.join('-')}` : 'Root spot', tags: ['from-study'],
    createdAt: now, updatedAt: now,
    sol: { family: sol.family, game: sol.game, fmt: sol.fmt, depths: [sol.depth], seats: sol.seats, src: sol.src },
    start: tokens.length ? { kind: 'line', tokens } : { kind: 'root' },
    hero: { seats: heroLabel ? [heroLabel] : [], alternate: false },
    hands: { ...defaults.hands },
    mode: { ...defaults.mode, game: 'spot' },
    display: { ...defaults.display },
  };
}

/** Pair sizes that tell sized preview spots apart (recorded by the guard; null fields = unknown / not in the file). */
export interface PreviewSizes {
  /** BB iso sizes when the file has two (ascending). */
  iso?: readonly number[] | null;
  /** BB 3-bet sizes over the open when the file has two: [3-bet, small 3-bet], capped at the stack. */
  threeBet?: readonly number[] | null;
  /** The BB may jam over the open (its own spot `opener_vs_3bet_jam`). */
  threeBetJam?: boolean;
  depth?: number | null;
}

/**
 * Pre-draw spot of a hu node for the D4 preview guard: rfi=[], bb_3bet=[r], opener_vs_3bet=[r,r], bb_vs_limp=[l],
 * opener_vs_iso=[l,r], bb_vs_openjam=[a], opener_vs_3bet_jam=[r,a]. With two iso sizes (`isoSizes`, ascending) a sized iso
 * token picks the nearest: the larger → opener_vs_iso_big. With two 3-bet sizes a sized 3-bet token picks the nearest:
 * the smaller → opener_vs_3bet_small. A sized token that cannot be told apart (sizes unknown) gives null (no preview),
 * as does `r-a` unless the sizes say what it is (the BB's jam, or a 3-bet at the stack). `sizes` may be the legacy iso
 * size list.
 */
export function previewSpot(tokens: readonly string[], sizes: readonly number[] | PreviewSizes | null = null): PreflopSpot | null {
  const sz: PreviewSizes = Array.isArray(sizes) ? { iso: sizes as readonly number[] } : ((sizes as PreviewSizes | null) ?? {});
  const isoSizes = sz.iso ?? null;
  const tb = sz.threeBet ?? null;
  const t = tokens.map((x) => x.replace(/[\d.]+$/, ''));
  const k = t.join('-');
  const sizeOf = (tok: string | undefined) => { const m = /^r([\d.]+)$/.exec(tok ?? ''); return m ? Number(m[1]) : null; };
  if (k === '') return 'rfi';
  if (k === 'r') return 'bb_3bet';
  if (k === 'r-r') {
    const size = sizeOf(tokens[1]);
    if (size == null) return tb && tb.length > 1 ? 'opener_vs_3bet_small' : 'opener_vs_3bet';
    if (!tb || !tb.length) return null;
    if (tb.length < 2) return Math.abs(size - tb[0]) < 0.01 ? 'opener_vs_3bet' : null;
    return Math.abs(size - tb[1]) < Math.abs(size - tb[0]) ? 'opener_vs_3bet_small' : 'opener_vs_3bet';
  }
  if (k === 'r-a') {
    if (sz.threeBetJam) return 'opener_vs_3bet_jam';
    // no jam option: an all-in 3-bet (the 3-bet "to" at the stack)
    return tb && tb.length && sz.depth != null && tb[0] >= sz.depth - 1e-9 ? 'opener_vs_3bet' : null;
  }
  if (k === 'a') return 'bb_vs_openjam';
  if (k === 'l') return 'bb_vs_limp';
  if (k === 'l-r') {
    const size = sizeOf(tokens[1]);
    if (size == null) return 'opener_vs_iso';
    if (!isoSizes || !isoSizes.length) return null;
    if (isoSizes.length < 2) return Math.abs(size - isoSizes[0]) < 0.01 ? 'opener_vs_iso' : null;
    return Math.abs(size - isoSizes[1]) < Math.abs(size - isoSizes[0]) ? 'opener_vs_iso_big' : 'opener_vs_iso';
  }
  if (k === 'l-a' && isoSizes && isoSizes.length > 1) return 'opener_vs_iso_big';
  return null;
}
