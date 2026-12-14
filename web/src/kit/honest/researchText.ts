// D23 / §5.4 wording of the `research` EstimateTag for numbers read from `equity_research` (class × opponents ×
// opponent draw count). Kept apart from EstimateTag.tsx so that file exports components only. Owner: WP2.

/** "Class average vs N opponents drawing k (40,000 samples per cell) — not specific to this spot or depth." */
export function researchText(samples: number | null | undefined): string {
  const n = samples != null && samples > 0 ? ` (${samples.toLocaleString('en-US')} samples per cell)` : '';
  return `Class average vs N opponents drawing k${n} — not specific to this spot or depth.`;
}
