// Pane-size arithmetic for Split (pure, tested). Sizes are fractions that sum to 1. Owner: WP1.

/** Normalises any positive weights (fractions, percentages, pixels) to fractions summing to 1. */
export function normalizeSizes(sizes: readonly number[], n: number): number[] {
  const w = Array.from({ length: n }, (_, i) => (Number.isFinite(sizes[i]) && sizes[i] > 0 ? sizes[i] : 1));
  const t = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / t);
}

/**
 * Moves the divider between pane `i` and `i + 1` by `delta` (fraction of the container). Only those two panes
 * change; each keeps at least its minimum (`minFrac[k]`, fraction of the container).
 */
export function moveDivider(sizes: readonly number[], i: number, delta: number, minFrac: readonly number[]): number[] {
  const out = [...sizes];
  const a = out[i];
  const b = out[i + 1];
  if (a == null || b == null) return out;
  const pair = a + b;
  const lo = Math.min(minFrac[i] ?? 0, pair);
  const hi = Math.max(lo, pair - (minFrac[i + 1] ?? 0));
  const na = Math.max(lo, Math.min(hi, a + delta));
  out[i] = na;
  out[i + 1] = pair - na;
  return out;
}

/** Reads persisted sizes; null when missing or of the wrong arity. */
export function parseStoredSizes(raw: string | null, n: number): number[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === 'number' && x > 0 && Number.isFinite(x))) return null;
    return normalizeSizes(v as number[], n);
  } catch {
    return null;
  }
}

// ───────────── controlled / uncontrolled state (pure; the component keeps one SplitModel in React state) ─────────────

/** Reported sizes remembered for echo detection (a consumer may persist asynchronously, so echoes can lag). */
export const ECHO_DEPTH = 8;

/** Comparison key of a fraction vector, tolerant of the consumer rounding what it stores. */
export const echoKey = (fr: readonly number[]): string => fr.map((x) => x.toFixed(3)).join(',');

/**
 * `fr`: the rendered fractions; `base`: the reset target; `sent`: echo keys of fractions reported to a controlled
 * consumer and not yet echoed back; `sizesSig` / `defSig`: the props the model was last synced with.
 */
export interface SplitModel { sizesSig: string; defSig: string; fr: number[]; base: number[]; sent: string[] }

export interface SplitInputs { sizes: readonly number[]; defaultSizes?: readonly number[]; n: number; controlled: boolean }

const sigOf = (n: number, xs: readonly number[] | undefined): string => (xs ? `${n}:${xs.join(',')}` : '');

/** The model at mount; `stored` (localStorage, uncontrolled only) wins over `sizes` for the rendered panes. */
export function initSplit({ sizes, defaultSizes, n }: SplitInputs, stored: number[] | null = null): SplitModel {
  const cur = normalizeSizes(sizes, n);
  return { sizesSig: sigOf(n, sizes), defSig: sigOf(n, defaultSizes), fr: stored ?? cur, base: defaultSizes ? normalizeSizes(defaultSizes, n) : cur, sent: [] };
}

/**
 * Re-syncs the model with new props (returns the same object when nothing changed). A new `sizes` that is one of the
 * reported values (a controlled consumer's echo, even a late one) leaves the panes put and drops that report and the
 * older ones; any other `sizes` (a preset, a new pane count, or every change when uncontrolled) moves the panes and,
 * without `defaultSizes`, becomes the reset target. `defaultSizes`, when given, is always the reset target.
 */
export function syncSplit(st: SplitModel, { sizes, defaultSizes, n, controlled }: SplitInputs): SplitModel {
  const sizesSig = sigOf(n, sizes);
  const defSig = sigOf(n, defaultSizes);
  if (st.sizesSig === sizesSig && st.defSig === defSig) return st;
  let { fr, base, sent } = st;
  if (st.sizesSig !== sizesSig) {
    const next = normalizeSizes(sizes, n);
    const at = controlled && next.length === fr.length ? sent.indexOf(echoKey(next)) : -1;
    if (at < 0) { fr = next; base = next; sent = []; } else sent = sent.slice(at + 1);
  }
  if (defaultSizes) base = normalizeSizes(defaultSizes, n);
  return { sizesSig, defSig, fr, base, sent };
}

/** Remembers a report (most recent last, deduplicated, at most ECHO_DEPTH). */
export function rememberSent(sent: readonly string[], fr: readonly number[]): string[] {
  const k = echoKey(fr);
  return [...sent.filter((x) => x !== k), k].slice(-ECHO_DEPTH);
}
