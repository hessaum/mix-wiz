// Types and loaders for the solved range JSON produced by `deuce solve-all`.

export type Action = string;
export type ClassTable = Record<string, Record<Action, number>>;

export interface ClassInfo {
  slug: string;
  label: string;
}

export interface DrawSolution {
  oop: ClassTable;
  ip: ClassTable;
}

export interface RangeFile {
  format: string;
  depth_bb: number;
  iterations: number;
  opener_ev_bb: number;
  exploitability_mbb: number;
  post_draw_betting: boolean;
  abstraction_version: number;
  classes: ClassInfo[];
  class_weights: Record<string, number>;
  ranges: {
    rfi: ClassTable;
    bb_3bet: ClassTable;
    opener_vs_3bet: ClassTable;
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
  { key: "pat", label: "Pat", color: "#27c093" },
  { key: "draw1", label: "Draw 1", color: "#3d8bfd" },
  { key: "draw2", label: "Draw 2", color: "#c79a3d" },
  { key: "draw3", label: "Draw 3", color: "#b5546a" },
];

export const OPP_DRAW_LABELS: Record<string, string> = {
  pat: "vs Pat",
  draw1: "vs Draw 1",
  draw2: "vs Draw 2",
  draw3: "vs Draw 3",
};

export interface Manifest {
  abstraction_version: number;
  iterations: number;
  cash_depths: number[];
  mtt_depths: number[];
}

export type Format = "cash" | "mtt";
export type SpotKey = "rfi" | "bb_3bet" | "opener_vs_3bet";

export const SPOT_LABELS: Record<SpotKey, string> = {
  rfi: "Opening (RFI)",
  bb_3bet: "BB 3-bet vs open",
  opener_vs_3bet: "Opener vs 3-bet",
};

// Action render order (aggressive -> passive -> fold) and colors per spot.
export const SPOT_ACTIONS: Record<SpotKey, { key: string; label: string; color: string }[]> = {
  rfi: [
    { key: "open", label: "Open", color: "#27c093" },
    { key: "fold", label: "Fold", color: "#3a4255" },
  ],
  bb_3bet: [
    { key: "3bet", label: "3-bet", color: "#27c093" },
    { key: "call", label: "Call", color: "#3d8bfd" },
    { key: "fold", label: "Fold", color: "#3a4255" },
  ],
  opener_vs_3bet: [
    { key: "4bet", label: "4-bet", color: "#27c093" },
    { key: "call", label: "Call", color: "#3d8bfd" },
    { key: "fold", label: "Fold", color: "#3a4255" },
  ],
};

const base = import.meta.env.BASE_URL || "/";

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
];

export async function loadManifest(): Promise<Manifest> {
  const res = await fetch(`${base}ranges/manifest.json`);
  if (!res.ok) throw new Error("failed to load manifest");
  return res.json();
}

export async function loadSpot(prefix: string, format: Format, depth: number): Promise<RangeFile> {
  const res = await fetch(`${base}ranges/${prefix}${format}_${depth}bb.json`);
  if (!res.ok) throw new Error(`failed to load ${prefix}${format} ${depth}bb`);
  return res.json();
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

export async function loadEquityResearch(): Promise<EquityResearch> {
  const res = await fetch(`${base}ranges/equity_research.json`);
  if (!res.ok) throw new Error("failed to load equity research");
  return res.json();
}

// ---- multiplayer (6/7/8-max) ----
export interface SixMaxFile {
  game?: string;
  format: string;
  depth_bb: number;
  seats: number;
  max_in?: number;
  iterations: number;
  positions: string[];
  classes: ClassInfo[];
  class_weights: Record<string, number>;
  rfi: Record<string, ClassTable>; // position -> {class -> {fold, open}}
  vs_open: Record<string, ClassTable>; // "OPENER_v_RESPONDER" -> {class -> {fold,call,3bet}}
  vs_3bet?: Record<string, ClassTable>; // "OPENER_v_3BETTOR" -> opener {fold,call,4bet}
  preflop_infosets?: number; // distinct preflop infosets solved (full action tree)
  nash_gap_bb?: number; // ε-Nash certificate: max per-seat best-response gain (bb)
  nash_gap_by_seat?: number[]; // per-seat best-response gain (bb), positions order
  note: string;
}

export const FOURBET_ACTIONS = [
  { key: "4bet", label: "4-bet", color: "#27c093" },
  { key: "call", label: "Call", color: "#3d8bfd" },
  { key: "fold", label: "Fold", color: "#3a4255" },
];
export interface SixMaxManifest {
  spots: string[]; // e.g. ["cash_100bb", "mtt_40bb", ...]
}
export const RFI_ACTIONS = [
  { key: "open", label: "Open", color: "#27c093" },
  { key: "fold", label: "Fold", color: "#3a4255" },
];
export const RESPONSE_ACTIONS = [
  { key: "3bet", label: "3-bet", color: "#27c093" },
  { key: "call", label: "Call", color: "#3d8bfd" },
  { key: "fold", label: "Fold", color: "#3a4255" },
];

export async function loadSixMaxManifest(): Promise<SixMaxManifest | null> {
  const res = await fetch(`${base}ranges/sixmax_manifest.json`);
  if (!res.ok) return null;
  return res.json();
}
export async function loadSixMax(spot: string): Promise<SixMaxFile> {
  const res = await fetch(`${base}ranges/sixmax_${spot}.json`);
  if (!res.ok) throw new Error(`failed to load multiplayer ${spot}`);
  return res.json();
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
};
