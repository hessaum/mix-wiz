// Multiway preflop betting state (SPEC §4.4.3, D26): a port of deuce-sixmax `State` / `apply` / `is_terminal`
// (crates/deuce-sixmax/src/lib.rs). Pure module. Owner: WP0b.
// - invested[seat] is the LIVE commit (SB 0.5, BB 1); the MTT ante (1.5) is dead money counted only in the pot.
// - call / check: invested = min(betTo, eff) (set, not added); all-in when it reaches eff.
// - raise / all-in: invested = betTo = size; every other seat neither folded nor all-in must respond.
// - terminal when one active seat is left (hand over) or nobody is left to act (betting closed → to the draw).

/** Port of deuce-sixmax `State` (§4.4.3). */
export interface MwBettingState { invested: number[]; folded: boolean[]; allin: boolean[]; betTo: number; numActive: number; numToAct: number; eff: number; anteBb: number; toAct: number }

const EPS = 1e-9;

/** Root state: SB = seats − 2 posts 0.5, BB = seats − 1 posts 1 (live), betTo 1, everybody to act. */
export function mwInitialState(seats: number, depthBb: number, anteBb: number, firstToAct: number): MwBettingState {
  const invested = new Array<number>(seats).fill(0);
  if (seats >= 2) {
    invested[seats - 2] = 0.5;
    invested[seats - 1] = 1;
  }
  return {
    invested, folded: new Array<boolean>(seats).fill(false), allin: new Array<boolean>(seats).fill(false),
    betTo: 1, numActive: seats, numToAct: seats, eff: depthBb, anteBb, toAct: firstToAct,
  };
}

function nextActor(s: MwBettingState, from: number): number | null {
  const n = s.invested.length;
  for (let step = 1; step <= n; step++) {
    const q = (from + step) % n;
    if (!s.folded[q] && !s.allin[q]) return q;
  }
  return null;
}

/** Applies the acting seat's action (`fold`, `check`, `call`, `raise`, `allin`; sizes are "to" amounts in bb). */
export function mwApply(state: MwBettingState, kind: string, sizeBb: number): MwBettingState {
  const n: MwBettingState = { ...state, invested: [...state.invested], folded: [...state.folded], allin: [...state.allin] };
  const p = state.toAct;
  const k = kind.toLowerCase();
  if (k === 'fold') {
    n.folded[p] = true;
    n.numActive -= 1;
    n.numToAct -= 1;
  } else if (k === 'call' || k === 'check' || k === 'limp') {
    n.invested[p] = Math.min(state.betTo, state.eff);
    if (n.invested[p] >= state.eff - EPS) n.allin[p] = true;
    n.numToAct -= 1;
  } else {
    const to = Math.min(k === 'allin' || k === 'jam' ? Math.max(sizeBb, state.eff) : sizeBb, state.eff);
    n.invested[p] = to;
    n.betTo = to;
    if (to >= state.eff - EPS) n.allin[p] = true;
    let cnt = 0;
    for (let q = 0; q < n.invested.length; q++) if (q !== p && !n.folded[q] && !n.allin[q]) cnt++;
    n.numToAct = cnt;
  }
  const next = nextActor(n, p);
  if (next != null) n.toAct = next;
  return n;
}

/** deuce-sixmax `is_terminal`: one active seat left, or nobody left to act. */
export function mwIsTerminal(state: MwBettingState): boolean { return state.numActive <= 1 || state.numToAct <= 0; }

/**
 * Missing child classification (D26): apply the action, then one active seat left → `terminal` (hand over); every active
 * seat has matched and acted → `closed` (to the draw: all-in draw-equity leaf); otherwise → `pruned` (betting still open,
 * the exporter dropped the line below THR_PRE).
 */
export function mwMissingChildState(state: MwBettingState, kind: string, sizeBb: number): 'terminal' | 'closed' | 'pruned' {
  const n = mwApply(state, kind, sizeBb);
  if (n.numActive <= 1) return 'terminal';
  if (n.numToAct <= 0) return 'closed';
  return 'pruned';
}

/** pot = ante + Σ invested (deuce-sixmax `State::pot`). */
export function mwPot(state: MwBettingState): number {
  return state.anteBb + state.invested.reduce((s, v) => s + v, 0);
}

/** Amount the seat to act must add to call (0 when it may check). */
export function mwToCall(state: MwBettingState): number {
  const p = state.toAct;
  return Math.max(0, Math.min(state.betTo, state.eff) - state.invested[p]);
}
