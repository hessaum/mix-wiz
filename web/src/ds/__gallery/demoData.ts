// Demo data for the ds gallery. Shaped like real Mix Wiz solutions (2-7 cash 100) so the components are seen with
// realistic values; it is illustrative and labelled "demo data" wherever it is shown. Owner: WP1.

export interface DemoClassRow {
  slug: string; label: string; kind: 'made' | 'draw'; prior: number; open: number; limp: number; fold: number; ev: number | null; reach: number;
}

// priors are the deuce cash 100 RangeFile class weights (SPEC §0.3) and open / limp / fold are that file's `rfi` rows
// (public/ranges/cash_100bb.json). RangeFiles carry no per-class EV, so the EV column is illustrative only (node-
// relative: the classes that always fold are 0; D3+ is left empty to show the off tile).
export const DEMO_CLASSES: DemoClassRow[] = [
  { slug: 'pat7', label: 'Pat 7', kind: 'made', prior: 0.0016, open: 1, limp: 0, fold: 0, ev: 2.84, reach: 1 },
  { slug: 'pat8', label: 'Pat 8', kind: 'made', prior: 0.0055, open: 1, limp: 0, fold: 0, ev: 2.11, reach: 1 },
  { slug: 'pat9', label: 'Pat 9', kind: 'made', prior: 0.0133, open: 1, limp: 0, fold: 0, ev: 1.62, reach: 1 },
  { slug: 'pat10', label: 'Pat 10', kind: 'made', prior: 0.0271, open: 1, limp: 0, fold: 0, ev: 1.05, reach: 1 },
  { slug: 'draw1_7', label: 'D1 to 7', kind: 'draw', prior: 0.0316, open: 1, limp: 0, fold: 0, ev: 1.31, reach: 1 },
  { slug: 'draw1_8', label: 'D1 to 8', kind: 'draw', prior: 0.046, open: 1, limp: 0, fold: 0, ev: 0.94, reach: 1 },
  { slug: 'draw1_9', label: 'D1 to 9', kind: 'draw', prior: 0.0763, open: 1, limp: 0, fold: 0, ev: 0.41, reach: 1 },
  { slug: 'draw1_10', label: 'D1 to 10', kind: 'draw', prior: 0.1214, open: 0.9648, limp: 0.0352, fold: 0, ev: 0.12, reach: 1 },
  { slug: 'draw2_strong', label: 'D2 strong', kind: 'draw', prior: 0.1739, open: 0.7984, limp: 0.2016, fold: 0, ev: 0.03, reach: 1 },
  { slug: 'draw2_weak', label: 'D2 weak', kind: 'draw', prior: 0.2434, open: 0, limp: 0, fold: 1, ev: 0, reach: 1 },
  { slug: 'draw3_plus', label: 'D3+', kind: 'draw', prior: 0.26, open: 0, limp: 0, fold: 1, ev: null, reach: 1 },
];

/** Root aggregate of the table above: Open 45.7 / Limp 3.9 / Fold 50.3 (the S1 numbers). */
export const ROOT_MIX = { open: 0.457, limp: 0.039, fold: 0.503 };

export const EV_BY_DEPTH = {
  depths: [25, 50, 100, 150, 200],
  pat9: [0.92, 1.21, 1.62, 1.88, 2.03],
  draw1_8: [0.55, 0.74, 0.94, 1.02, 1.09],
  draw1_10: [-0.06, 0.03, 0.12, 0.16, 0.18],
};

// What a one-card draw makes when holding 8-5-3-2 and discarding a K: 47 unseen cards (3 kings left).
// 8-low: any 4, 6 or 7 (12); 9-low: a 9 (4); T-low: a T (4); J-low or worse: J, Q, K, A (15); pair: 8, 5, 3, 2 (12).
export const DRAW_OUTCOMES = [
  { label: '8-low', value: 12 / 47 },
  { label: '9-low', value: 4 / 47 },
  { label: 'T-low', value: 4 / 47 },
  { label: 'J-low+', value: 15 / 47 },
  { label: 'pair', value: 12 / 47 },
];
