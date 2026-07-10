// Types and loaders for the solved range JSON produced by `deuce solve-all`.

export type Action = string;
export type ClassTable = Record<string, Record<Action, number>>;

export interface ClassInfo {
  slug: string;
  label: string;
}

/** One refined sub-bucket of a display class: holdings that favor a given draw
 * count, with their own solved draw-action mix and within-class population. */
export interface DrawSubBucket {
  draw: number; // favored draw count (0..=3)
  weight: number; // population fraction within the display class
  strat: Record<string, number>; // pat/draw1/draw2/draw3 mix
}
export type SubTable = Record<string, DrawSubBucket[]>;

export interface DrawSolution {
  oop: ClassTable;
  ip: ClassTable;
  // Refined per-favored-draw sub-buckets (absent for the legacy 2-7 path).
  oop_sub?: SubTable;
  ip_sub?: SubTable;
}

export interface RangeFile {
  format: string;
  depth_bb: number;
  iterations: number;
  opener_ev_bb: number;
  /** Certificate for the RAW solver average strategy. */
  exploitability_mbb: number;
  /**
   * Certificate for the display-purified profile actually serialized in this
   * file (exporter snaps rows at PURIFY_THRESHOLD and renormalizes BEFORE
   * aggregation, then re-certifies with an exact tree walk). Present on files
   * exported after purification moved server-side; when set, the frequencies
   * in this file are shown as-is and THIS is the number to display.
   */
  purified_exploitability_mbb?: number;
  post_draw_betting: boolean;
  abstraction_version: number;
  classes: ClassInfo[];
  class_weights: Record<string, number>;
  ranges: {
    rfi: ClassTable;
    bb_3bet: ClassTable;
    opener_vs_3bet: ClassTable;
    // Open-limp line (present only at depths with a post-draw street, >=50bb).
    bb_vs_limp?: ClassTable;
    opener_vs_iso?: ClassTable;
  };
  draws: DrawSolution;
}

// equity_research.json: table[class][numOpponents][oppDraw] = hero equity share
export interface EquityResearch {
  samples: number;
  table: Record<string, Record<string, Record<string, number>>>;
}

// Draw-action render order + colors (pat -> draw1 -> draw2 -> draw3).
export const DRAW_ACTIONS: { key: string; label: string; color: string }[] = [
  { key: "pat", label: "Pat", color: "#22c993" },
  { key: "draw1", label: "Draw 1", color: "#4f8ff7" },
  { key: "draw2", label: "Draw 2", color: "#f0b13f" },
  { key: "draw3", label: "Draw 3", color: "#c95f80" },
];

export const OPP_DRAW_LABELS: Record<string, string> = {
  pat: "vs Pat",
  draw1: "vs Draw 1",
  draw2: "vs Draw 2",
  draw3: "vs Draw 3",
};

// In 5-card HIGH, the opponent's draw COUNT is a proxy for hand TYPE, and that
// mapping is NOT monotonic in strength (a 2-card draw = trips, stronger than the
// two-pair/flush-draw hands that draw 1). So label High's columns by what the
// opponent actually holds. Lowball/split games keep the intuitive draw-count labels.
const HIGH_OPP_DRAW_LABELS: Record<string, string> = {
  pat: "vs made (straight+)",
  draw1: "vs 2-pair / draw",
  draw2: "vs trips",
  draw3: "vs pair / junk",
};
export function oppDrawLabels(slug: string): Record<string, string> {
  return slug === "high" ? HIGH_OPP_DRAW_LABELS : OPP_DRAW_LABELS;
}

export interface Manifest {
  abstraction_version: number;
  iterations: number;
  cash_depths: number[];
  mtt_depths: number[];
}

export type Format = "cash" | "mtt";
export type SpotKey = "rfi" | "bb_3bet" | "opener_vs_3bet" | "bb_vs_limp" | "opener_vs_iso";

export const SPOT_LABELS: Record<SpotKey, string> = {
  rfi: "Opening (RFI)",
  bb_3bet: "BB 3-bet vs open",
  opener_vs_3bet: "Opener vs 3-bet",
  bb_vs_limp: "BB vs limp",
  opener_vs_iso: "Limper vs iso-raise",
};

// Shared solver action palette (docs/ui-redesign-spec.md) — the industry
// convention used by GTO Wizard et al.: red raises (deeper as aggression
// escalates), green call/passive, blue fold. Dark text (#0b0f16) on all fills.
export const ACTION_PALETTE = {
  raise: "#ef6a5e",
  fourbet: "#de5245",
  allin: "#c03a2f",
  call: "#53b56f",
  fold: "#5b8fd9",
} as const;

// Action render order (aggressive -> passive -> fold) and colors per spot.
export const SPOT_ACTIONS: Record<SpotKey, { key: string; label: string; color: string }[]> = {
  rfi: [
    { key: "open", label: "Open", color: ACTION_PALETTE.raise },
    { key: "limp", label: "Limp", color: ACTION_PALETTE.call },
    { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
  ],
  bb_3bet: [
    { key: "3bet", label: "3-bet", color: ACTION_PALETTE.raise },
    { key: "call", label: "Call", color: ACTION_PALETTE.call },
    { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
  ],
  opener_vs_3bet: [
    { key: "4bet", label: "4-bet", color: ACTION_PALETTE.fourbet },
    { key: "call", label: "Call", color: ACTION_PALETTE.call },
    { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
  ],
  // Reacting to an open-limp: BB iso-raises or checks behind.
  bb_vs_limp: [
    { key: "raise", label: "Iso-raise", color: ACTION_PALETTE.raise },
    { key: "check", label: "Check", color: ACTION_PALETTE.call },
  ],
  // The limper facing BB's iso-raise.
  opener_vs_iso: [
    { key: "3bet", label: "3-bet", color: ACTION_PALETTE.raise },
    { key: "call", label: "Call", color: ACTION_PALETTE.call },
    { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
  ],
};

/** Spots available for a loaded HU range file: the limp spots appear only when the
 * file carries limp data (depths >=50bb). */
export function spotsFor(range: RangeFile | null): SpotKey[] {
  const base: SpotKey[] = ["rfi", "bb_3bet", "opener_vs_3bet"];
  const hasLimp = !!range && !!range.ranges.bb_vs_limp && Object.keys(range.ranges.bb_vs_limp).length > 0;
  return hasLimp ? [...base, "bb_vs_limp", "opener_vs_iso"] : base;
}

const base = import.meta.env.BASE_URL || "/";

// Bet-size abstraction shown in the UI. Keep in sync with the Rust solver config:
//  - HU / Snow: crates/deuce-game/src/config.rs  BetSizes::for_spot
//  - 6/7/8-max: crates/deuce-sixmax/src/lib.rs   raise_to()
// All amounts are "raise to" totals in big blinds; every size caps to all-in when
// it exceeds the effective stack. Blinds: SB 0.5 / BB 1.0 (+1 bb ante as dead money in MTT).
export interface BetSize {
  label: string;
  value: string;
}
export const HU_BET_SIZES: BetSize[] = [
  { label: "Open", value: "2.5 bb" },
  { label: "3-bet", value: "to 8.5 bb" },
  { label: "4-bet", value: "to 19 bb" },
  { label: "5-bet", value: "all-in" },
  { label: "Post-draw bet", value: "75% pot" },
];
export const MP_BET_SIZES: BetSize[] = [
  { label: "Open", value: "per position: 2 or 3 bb (or jam short)" },
  { label: "3-bet", value: "2.5× or 3.5× prior" },
  { label: "4-bet", value: "2.5× prior" },
  { label: "5-bet", value: "all-in" },
];
export const BLINDS_NOTE = "Blinds 0.5 / 1 bb · MTT adds a 1 bb ante (dead money) · sizes cap to all-in";

// Game variants. `prefix` is prepended to range filenames ("" = 2-7 default).
export interface Variant {
  slug: string;
  label: string;
  prefix: string;
}
export const VARIANTS: Variant[] = [
  { slug: "deuce", label: "2-7 Single Draw", prefix: "" },
  { slug: "a5", label: "A-5 Single Draw", prefix: "a5_" },
  { slug: "high", label: "5-Card High Draw", prefix: "high_" },
  { slug: "badeucy", label: "Badeucy (2-7 / badugi)", prefix: "badeucy_" },
  { slug: "badacey", label: "Badacey (A-5 / badugi)", prefix: "badacey_" },
  { slug: "archie", label: "Archie 66 (6-low / pair-66)", prefix: "archie_" },
];

export async function loadManifest(): Promise<Manifest> {
  const res = await fetch(`${base}ranges/manifest.json`);
  if (!res.ok) throw new Error("failed to load manifest");
  return res.json();
}

// Display purification (LEGACY files only — modern exports purify server-side and
// carry purified_exploitability_mbb, so this runs only for older JSONs). Snaps
// dominated sub-threshold actions to 0 and renormalizes, removing CFR numerical
// dust. Must match `PURIFY_THRESHOLD` in crates/deuce-cli/src/export.rs. Set low
// (0.001) so it strips only <0.1% noise, not genuine equilibrium mixing — a sweep
// showed 3% snapping cost ~0.086 bb of exploitability on deep post-draw spots by
// destroying real thin-value/bluff-catch mixes.
export const PURIFY_THRESHOLD = 0.001;
export function purifyRow(
  row: Record<string, number>,
  thresh = PURIFY_THRESHOLD
): Record<string, number> {
  const sum = Object.values(row).reduce((a, v) => a + (v >= thresh ? v : 0), 0);
  if (sum <= 0) return { ...row };
  const out: Record<string, number> = {};
  for (const k of Object.keys(row)) out[k] = row[k] >= thresh ? row[k] / sum : 0;
  return out;
}
function purifyTable(t?: ClassTable) {
  if (!t) return;
  for (const slug of Object.keys(t)) t[slug] = purifyRow(t[slug]);
}

export async function loadSpot(prefix: string, format: Format, depth: number): Promise<RangeFile> {
  const res = await fetch(`${base}ranges/${prefix}${format}_${depth}bb.json`);
  if (!res.ok) throw new Error(`failed to load ${prefix}${format} ${depth}bb`);
  const rf: RangeFile = await res.json();
  // Files exported after server-side purification carry rows that were
  // purified BEFORE aggregation and re-certified (purified_exploitability_mbb).
  // Show those exactly as certified — no client-side mutation.
  if (rf.purified_exploitability_mbb == null) {
    // Legacy file: purify all action mixes shown/scored in the HU views
    // (display-only; exploitability_mbb then certifies a *different* profile).
    purifyTable(rf.ranges?.rfi);
    purifyTable(rf.ranges?.bb_3bet);
    purifyTable(rf.ranges?.opener_vs_3bet);
    purifyTable(rf.ranges?.bb_vs_limp);
    purifyTable(rf.ranges?.opener_vs_iso);
    purifyTable(rf.draws?.oop);
    purifyTable(rf.draws?.ip);
  }
  return rf;
}

// class_examples.json: per game -> per display-class -> up to 5 example "worst
// playable" holdings (weakest concrete hands of that class), e.g. "8s 7h 6d 3c 2s".
export type ClassExamples = Record<string, Record<string, string[]>>;
let _classExamples: ClassExamples | null = null;
export async function loadClassExamples(): Promise<ClassExamples> {
  if (_classExamples) return _classExamples;
  const res = await fetch(`${base}ranges/class_examples.json`);
  if (!res.ok) throw new Error("failed to load class examples");
  _classExamples = await res.json();
  return _classExamples!;
}

// class_examples_draws.json: per game -> class -> favored-draw count (as string)
// -> example holdings that favor that draw. Used to split a class's holdings in
// the draw-solution view. Absent => fall back to the flat class_examples list.
export type ClassExampleDraws = Record<string, Record<string, Record<string, string[]>>>;
let _classExampleDraws: ClassExampleDraws | null = null;
export async function loadClassExampleDraws(): Promise<ClassExampleDraws> {
  if (_classExampleDraws) return _classExampleDraws;
  const res = await fetch(`${base}ranges/class_examples_draws.json`);
  if (!res.ok) {
    _classExampleDraws = {};
    return _classExampleDraws;
  }
  _classExampleDraws = await res.json();
  return _classExampleDraws!;
}

// ---- full-hand trainer (2-7 / A-5): preflop -> draw -> post-draw tree + EVs ----
export interface FhAction {
  kind: string; // fold|check|call|open|3bet|4bet|bet|raise|jam|draw
  label: string;
  size_bb: number;
  to: number; // child node id (-1 if terminal handled inline)
}
export interface FhNode {
  phase: string; // preflop|draw|postdraw|terminal
  player: number; // 0 = opener (IP), 1 = BB (OOP), -1 = terminal
  space: string; // "pre" | "post" | ""
  pot_bb: number;
  actions: FhAction[];
  strategy: number[][]; // [class][action]
  ev: number[][]; // [class][action] EV in bb
}
export interface FullHandFile {
  game: string;
  format: Format;
  depth_bb: number;
  iterations: number;
  opener_ev_bb: number;
  exploitability_mbb: number;
  // Present once the fullhand exporter purifies server-side; when set, node
  // strategies are already purified + re-certified and are rendered as-is.
  purified_exploitability_mbb?: number;
  pre_classes: { slug: string; label: string }[];
  post_classes: { slug: string; label: string }[];
  root: number;
  nodes: Record<string, FhNode>;
}
export interface FullHandManifest {
  iterations: number;
  spots: string[];
}
export async function loadFullHandManifest(): Promise<FullHandManifest | null> {
  const res = await fetch(`${base}ranges/fullhand_manifest.json`);
  return res.ok ? res.json() : null;
}
/** Purify a raw strategy array (snap sub-threshold actions to 0, renormalize). */
function purifyArr(a: number[], thresh = PURIFY_THRESHOLD): number[] {
  const sum = a.reduce((s, v) => s + (v >= thresh ? v : 0), 0);
  if (sum <= 0) return a.slice();
  return a.map((v) => (v >= thresh ? v / sum : 0));
}
export async function loadFullHand(game: string, format: Format, depth: number): Promise<FullHandFile | null> {
  const res = await fetch(`${base}ranges/fullhand_${game}_${format}_${depth}bb.json`);
  if (!res.ok) return null;
  const f: FullHandFile = await res.json();
  if (f.purified_exploitability_mbb == null) {
    // Legacy file: display-only purification of each node's action mixes.
    for (const id of Object.keys(f.nodes)) {
      const n = f.nodes[id];
      if (Array.isArray(n.strategy)) n.strategy = n.strategy.map((row) => purifyArr(row));
    }
  }
  return f;
}

// ---- fixed-limit triple draw (compact street summaries) ----
export interface TdStreet {
  key: string; // preflop | draw1_oop | bet1_oop | bet1_vs | ...
  space: "pre" | "post";
  actions: string[];
  rows: Record<string, Record<string, number>>; // classSlug -> action -> freq
}
export interface TdSummary {
  game: string;
  format: string;
  depth_bb: number;
  iterations: number;
  cap: number;
  late_draws: number;
  exploitability_mbb: number;
  // See FullHandFile.purified_exploitability_mbb — same server-side contract.
  purified_exploitability_mbb?: number;
  opener_ev_bb: number;
  pre_classes: { slug: string; label: string }[];
  streets: TdStreet[];
}
export interface TdManifest {
  spots: string[];
  cap: number;
}
export async function loadTdManifest(): Promise<TdManifest | null> {
  const res = await fetch(`${base}ranges/td_manifest.json`);
  return res.ok ? res.json() : null;
}
export async function loadTd(game: string, format: Format, depth: number): Promise<TdSummary | null> {
  const res = await fetch(`${base}ranges/td_${game}_${format}_${depth}bb.json`);
  if (!res.ok) return null;
  const f: TdSummary = await res.json();
  if (f.purified_exploitability_mbb == null) {
    // Legacy file: purify the noise floor on each street's action mixes.
    for (const s of f.streets) {
      for (const slug of Object.keys(s.rows)) s.rows[slug] = purifyRow(s.rows[slug]);
    }
  }
  return f;
}
// The pruned step-through walker for fixed-limit triple draw — same FullHandFile
// shape the heads-up full-hand walker renders (preflop -> draw1 -> bet -> draw2 ->
// bet -> draw3 -> bet -> showdown). Rare deep lines are pruned server-side.
export async function loadTdWalk(game: string, format: Format, depth: number): Promise<FullHandFile | null> {
  const res = await fetch(`${base}ranges/tdwalk_${game}_${format}_${depth}bb.json`);
  if (!res.ok) return null;
  const f: FullHandFile = await res.json();
  if (f.purified_exploitability_mbb == null) {
    for (const id of Object.keys(f.nodes)) {
      const n = f.nodes[id];
      if (Array.isArray(n.strategy)) n.strategy = n.strategy.map((row) => purifyArr(row));
    }
  }
  return f;
}

/// Probe which variants have data present.
export async function availableVariants(): Promise<Variant[]> {
  const checks = await Promise.all(
    VARIANTS.map(async (v) => {
      const res = await fetch(`${base}ranges/${v.prefix}cash_100bb.json`, { method: "HEAD" });
      return res.ok ? v : null;
    })
  );
  const present = checks.filter((v): v is Variant => v !== null);
  return present.length ? present : [VARIANTS[0]];
}

// Equity-research file per variant: "" (2-7) -> equity_research.json;
// "a5_"/"high_"/... -> <prefix>equity_research.json.
export async function loadEquityResearch(prefix = ""): Promise<EquityResearch> {
  const res = await fetch(`${base}ranges/${prefix}equity_research.json`);
  if (!res.ok) throw new Error(`failed to load ${prefix}equity research`);
  return res.json();
}

// ---- multiplayer (6/7/8-max) ----
// One legal action at a tree node (interactive action-rotation walker).
export interface TreeAction {
  kind: string; // fold | check | call | raise | allin
  size_bb: number; // "to" amount in bb
  to: string; // child node history key
}
// A reachable preflop decision node: acting seat + strategy + legal actions.
export interface TreeNode {
  seat: number;
  bet_to: number;
  actions: TreeAction[];
  strategy: number[][]; // strategy[classIndex][actionIndex]
  post?: boolean; // post-draw betting node: rows follow `post_classes` (made-hand tiers)
}
export interface SixMaxFile {
  game?: string;
  format: string;
  depth_bb: number;
  seats: number;
  max_in?: number;
  iterations: number;
  positions: string[];
  classes: ClassInfo[];
  post_classes?: ClassInfo[]; // made-hand tiers (best→worst) for post-draw nodes
  post_draw?: boolean; // spot includes a solved post-draw betting subgame
  class_weights: Record<string, number>;
  rfi: Record<string, ClassTable>; // position -> {class -> {fold, open}}
  vs_open: Record<string, ClassTable>; // "OPENER_v_RESPONDER" -> {class -> {fold,call,3bet}}
  vs_3bet?: Record<string, ClassTable>; // "OPENER_v_3BETTOR" -> opener {fold,call,4bet}
  tree?: Record<string, TreeNode>; // history(string) -> node (full action rotation)
  tree_root?: string; // root history (UTG to act)
  preflop_infosets?: number; // distinct preflop infosets solved (full action tree)
  nash_gap_bb?: number; // avg-regret bound INSIDE the abstraction (→0); NOT a real-game ε
  mc_br_bb?: number; // honest real-game exploitability: max-seat best-response gap (bb)
  // Best-response gap (bb) of the display-purified profile serialized in this
  // file. When present, rows were purified server-side before aggregation and
  // this certificate matches what is shown — do not re-purify client-side.
  purified_exploitability_mbb?: number;
  mc_br_by_seat?: number[]; // per-seat real-game best-response gap (bb), positions order, ≥0
  nash_gap_by_seat?: number[]; // legacy alias (older files) — same per-seat best-response gap
  note: string;
}

// Action-kind colors for the walker (warm = aggressive, blue = passive, slate = fold).
// GTO-Wizard action palette: fold = cool blue, call/check = sage green,
// raise = warm salmon, all-in/jam = deep brick red.
export const KIND_COLOR: Record<string, string> = {
  raise: "#ef6a5e",
  allin: "#c03a2f",
  call: "#53b56f",
  check: "#53b56f",
  fold: "#5b8fd9",
  // draw-count actions — distinct solver-style palette (made -> most speculative),
  // matching DRAW_ACTIONS so draws are colored the same everywhere.
  pat: "#22c993",
  draw1: "#4f8ff7",
  draw2: "#f0b13f",
  draw3: "#c95f80",
};

// Human-readable made-hand tier labels for each game's post-draw buckets (index
// order matches the solver's post_bucket), so the post-draw view shows real hands
// ("7-low", "smooth 8", ...) instead of "tier 1/2/3". Mirrors the Rust labels.
const ARCHIE_POST = (() => {
  const LOW = ["wheel", "6-low", "no low"];
  const HIGH = ["straight+", "trips", "two pair", "pair 66+", "no high"];
  return LOW.flatMap((l) => HIGH.map((h) => `${l} / ${h}`));
})();
const splitPost = (low: string[]) => {
  const BAD = ["badugi (≤7)", "badugi (8+)", "3-card", "no badugi"];
  return low.flatMap((l) => BAD.map((b) => `${l} / ${b}`));
};
export const POST_LABELS: Record<string, string[]> = {
  deuce: ["wheel (7-5-4-3-2)", "7-low", "smooth 8", "rough 8 (8-7)", "9-low", "10-low", "jack-high", "queen+ high", "one pair", "two pair or worse"],
  a5: ["wheel (5-low)", "6-low", "7-low", "8-low", "9-low", "10-low", "jack-high", "queen+ high", "one pair", "two pair+"],
  high: ["straight flush / royal", "quads", "full house", "flush", "straight", "trips", "two pair", "high pair (JJ+)", "low pair", "high card"],
  archie: ARCHIE_POST,
  badeucy: splitPost(["7-low", "8-low", "9-low", "10-low", "J+ / pair"]),
  badacey: splitPost(["6-low", "7-low", "8-low", "9-low", "10+ / pair"]),
  badugi: ["badugi ≤5", "badugi 6", "badugi 7", "badugi 8", "badugi 9", "badugi 10+", "3-card", "2-card", "1-card"],
};
/** Map a post-draw tier index to its real made-hand label for `game` (falls back
 * to the data's stored label, e.g. "tier 3", when no mapping exists). */
export function postTierLabel(game: string | undefined, i: number, fallback: string): string {
  return (game ? POST_LABELS[game]?.[i] : undefined) ?? fallback;
}
/** Re-label a post_classes array with real made-hand labels for `game`. */
export function relabelPostClasses<T extends { slug: string; label: string }>(
  game: string | undefined,
  classes: T[]
): T[] {
  return classes.map((c, i) => ({ ...c, label: postTierLabel(game, i, c.label) }));
}
export function actionLabel(a: TreeAction): string {
  switch (a.kind) {
    case "fold": return "Fold";
    case "check": return "Check";
    case "call": return `Call ${a.size_bb}`;
    case "raise": return `Raise ${a.size_bb}`;
    case "allin": return `All-in ${a.size_bb}`;
    default: return a.kind;
  }
}

/** The open (RFI) raise size in bb for a position, read from the action tree.
 * Walks the all-fold line to the node where `pos` first acts and returns its
 * raise (or jam) size. Returns null if the spot has no tree. */
export function openSizeBb(file: SixMaxFile, pos: string): number | null {
  const tree = file.tree;
  const root = file.tree_root;
  if (!tree || root == null) return null;
  const seatIdx = file.positions.indexOf(pos);
  let id: string | undefined = root;
  for (let i = 0; i < file.seats + 2 && id != null; i++) {
    const node: TreeNode | undefined = tree[id];
    if (!node) break;
    if (node.seat === seatIdx) {
      const r: TreeAction | undefined = node.actions.find((a) => a.kind === "raise");
      if (r) return r.size_bb;
      const j: TreeAction | undefined = node.actions.find((a) => a.kind === "allin");
      return j ? j.size_bb : null;
    }
    const fold: TreeAction | undefined = node.actions.find((a) => a.kind === "fold");
    if (!fold) break;
    id = fold.to;
  }
  return null;
}
/** The 3-bet "to" amount in bb for a (opener, 3-bettor) pair, read from the tree.
 * Walks: fold to opener, opener raises, fold to 3-bettor, 3-bettor raises. */
export function threeBetToBb(file: SixMaxFile, opener: string, threebettor: string): number | null {
  const tree = file.tree;
  const root = file.tree_root;
  if (!tree || root == null) return null;
  const oIdx = file.positions.indexOf(opener);
  const tIdx = file.positions.indexOf(threebettor);
  let id: string | undefined = root;
  let opened = false;
  for (let i = 0; i < file.seats * 2 + 2 && id != null; i++) {
    const node: TreeNode | undefined = tree[id];
    if (!node) break;
    if (!opened && node.seat === oIdx) {
      const r: TreeAction | undefined =
        node.actions.find((a) => a.kind === "raise") ?? node.actions.find((a) => a.kind === "allin");
      if (!r) return null;
      opened = true;
      id = r.to;
      continue;
    }
    if (opened && node.seat === tIdx) {
      const r: TreeAction | undefined =
        node.actions.find((a) => a.kind === "raise") ?? node.actions.find((a) => a.kind === "allin");
      return r ? r.size_bb : null;
    }
    const fold: TreeAction | undefined = node.actions.find((a) => a.kind === "fold");
    if (!fold) return null;
    id = fold.to;
  }
  return null;
}
/** Format a bb amount as a short label; renders an at-depth jam as "all-in". */
export function bbLabel(size: number, depthBb: number): string {
  if (Math.abs(size - depthBb) < 1e-6) return "all-in";
  return size % 1 === 0 ? size.toFixed(0) : size.toFixed(1);
}
/** "opens 2bb" / "opens 3bb" / "jams" — the real per-position open from the tree. */
export function openPhrase(file: SixMaxFile, pos: string): string {
  const s = openSizeBb(file, pos);
  if (s == null) return "opens";
  if (Math.abs(s - file.depth_bb) < 1e-6) return "jams";
  const n = s % 1 === 0 ? s.toFixed(0) : String(s);
  return `opens ${n}bb`;
}

export const FOURBET_ACTIONS = [
  { key: "4bet", label: "4-bet", color: ACTION_PALETTE.fourbet },
  { key: "call", label: "Call", color: ACTION_PALETTE.call },
  { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
];
export interface SixMaxManifest {
  spots: string[]; // e.g. ["cash_100bb", "mtt_40bb", ...]
}
export const RFI_ACTIONS = [
  { key: "open", label: "Open", color: ACTION_PALETTE.raise },
  { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
];
export const RESPONSE_ACTIONS = [
  { key: "3bet", label: "3-bet", color: ACTION_PALETTE.raise },
  { key: "call", label: "Call", color: ACTION_PALETTE.call },
  { key: "fold", label: "Fold", color: ACTION_PALETTE.fold },
];

export async function loadSixMaxManifest(): Promise<SixMaxManifest | null> {
  const res = await fetch(`${base}ranges/sixmax_manifest.json`);
  if (!res.ok) return null;
  return res.json();
}
export async function loadSixMax(spot: string): Promise<SixMaxFile> {
  const res = await fetch(`${base}ranges/sixmax_${spot}.json`);
  if (!res.ok) throw new Error(`failed to load multiplayer ${spot}`);
  const f: SixMaxFile = await res.json();
  // The range files don't carry their own game slug — derive it from the spot key (e.g.
  // "a5_7max_mtt_30bb" → "a5") so the view can look up per-game class examples (gameEx[ci.slug]).
  if (!f.game) f.game = parseMpSpot(spot)?.game ?? spot.split("_")[0];
  // Server-purified files are rendered exactly as certified; only legacy files
  // get the display-only client purification (multiway view + trainer).
  if (f.purified_exploitability_mbb == null) {
    for (const group of [f.rfi, f.vs_open, f.vs_3bet]) {
      if (!group) continue;
      for (const key of Object.keys(group)) purifyTable(group[key]);
    }
  }
  return f;
}

// A parsed multiplayer spot key, e.g. "deuce_7max_cash_100bb".
export interface MpSpot {
  key: string;
  game: string; // deuce|a5|high|badeucy|badacey
  seats: number; // 6|7|8
  format: string; // cash|mtt
  depth: number;
}
export function parseMpSpot(key: string): MpSpot | null {
  // {game}_{seats}max_{fmt}_{depth}bb  (game slug may itself contain no underscore)
  const m = key.match(/^([a-z0-9]+)_(\d+)max_(cash|mtt)_(\d+)bb$/);
  if (!m) return null;
  return { key, game: m[1], seats: +m[2], format: m[3], depth: +m[4] };
}
export const MP_GAME_LABEL: Record<string, string> = {
  deuce: "2-7",
  a5: "A-5",
  high: "High",
  badeucy: "Badeucy",
  badacey: "Badacey",
  archie: "Archie 66",
  badugi: "Badugi",
};

// ---- card-removal-aware snow solves (deuce-humc, real-card MCCFR) ----
export interface SnowReport {
  ip_pat_by_vs_draw: Record<string, number[]>; // class -> [vs pat, vs d1, vs d2, vs d3]
  ip_pat_by_blocker: Record<string, number[]>; // class -> [blk0..blk4]
  oop_pat_by_blocker: Record<string, number[]>;
  ip_bluff_after_pat: number[]; // worst-hand bet% by blocker tier (after a snow)
  ip_bluff_after_draw: number[]; // worst-hand bet% by blocker tier (after drawing 3)
}

export interface HumcFile {
  engine: string;
  game: string;
  format: string;
  depth_bb: number;
  iterations: number;
  opener_ev_bb: number;
  abstract_exploit_mbb: number; // bias-free avg-regret bound (→0 = converged)
  post_draw_betting: boolean;
  classes: ClassInfo[];
  class_weights: Record<string, number>;
  ranges: { rfi: ClassTable; bb_3bet: ClassTable; opener_vs_3bet: ClassTable };
  draws: DrawSolution;
  snow: SnowReport;
}

export interface HumcManifest {
  engine: string;
  iterations: number;
  spots: string[]; // e.g. ["humc_deuce_cash_100bb", ...]
}

export interface HumcSpot {
  key: string;
  game: string;
  format: string;
  depth: number;
}
export function parseHumcSpot(key: string): HumcSpot | null {
  const m = key.match(/^humc_([a-z0-9]+)_(cash|mtt)_(\d+)bb$/);
  if (!m) return null;
  return { key, game: m[1], format: m[2], depth: +m[3] };
}

export async function loadHumcManifest(): Promise<HumcManifest | null> {
  const res = await fetch(`${base}ranges/humc_manifest.json`);
  if (!res.ok) return null;
  return res.json();
}
export async function loadHumc(spotKey: string): Promise<HumcFile> {
  const res = await fetch(`${base}ranges/${spotKey}.json`);
  if (!res.ok) throw new Error(`failed to load ${spotKey}`);
  return res.json();
}

// Blocker-tier labels for the snow heatmaps.
export const BLK_LABELS = ["blk 0", "blk 1", "blk 2", "blk 3", "blk 4+"];
export const VS_DRAW_LABELS = ["vs pat", "vs draw 1", "vs draw 2", "vs draw 3"];
