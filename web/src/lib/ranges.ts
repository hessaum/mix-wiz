// Types and loaders for the solved range JSON produced by `deuce solve-all`.

export type Action = string;
export type ClassTable = Record<string, Record<Action, number>>;

export interface ClassInfo {
  slug: string;
  label: string;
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
  ranges: {
    rfi: ClassTable;
    bb_3bet: ClassTable;
    opener_vs_3bet: ClassTable;
  };
}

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

export async function loadManifest(): Promise<Manifest> {
  const res = await fetch(`${base}ranges/manifest.json`);
  if (!res.ok) throw new Error("failed to load manifest");
  return res.json();
}

export async function loadSpot(format: Format, depth: number): Promise<RangeFile> {
  const res = await fetch(`${base}ranges/${format}_${depth}bb.json`);
  if (!res.ok) throw new Error(`failed to load ${format} ${depth}bb`);
  return res.json();
}
