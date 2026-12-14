// Display purification of legacy files (SPEC §4.3, §5.2, D9; gotchas 10, 48, 60, 75, 95, 96). Pure module. Owner: WP0b.
// Certified files (they carry `purified_exploitability_mbb`) are never touched: their certificate describes exactly what is
// stored. Legacy files are purified once, in the loader, at the exporter's threshold. humc files are never purified, and
// multiway tree rows are kept raw (D9); only the multiway flat tables are purified.

/** Must equal PURIFY_THRESHOLD in crates/deuce-cli/src/export.rs. */
export const PURIFY_THRESHOLD = 0.001;

/** Legacy files (no purified certificate) are purified client-side; certified files never are. */
export function isLegacy(file: { purified_exploitability_mbb?: number | null }): boolean {
  return file.purified_exploitability_mbb == null;
}

/** Snaps entries below the threshold to 0 and renormalizes (a row with no entry at or above it is returned unchanged). */
export function purifyRow(row: Record<string, number>, thresh = PURIFY_THRESHOLD): Record<string, number> {
  let sum = 0;
  for (const k of Object.keys(row)) if (row[k] >= thresh) sum += row[k];
  if (sum <= 0) return { ...row };
  const out: Record<string, number> = {};
  for (const k of Object.keys(row)) out[k] = row[k] >= thresh ? row[k] / sum : 0;
  return out;
}

/** Array form of purifyRow (tree strategy rows). */
export function purifyArr(row: number[], thresh = PURIFY_THRESHOLD): number[] {
  let sum = 0;
  for (const v of row) if (v >= thresh) sum += v;
  if (sum <= 0) return row.slice();
  return row.map((v) => (v >= thresh ? v / sum : 0));
}

/** Purifies every row of a class table in place (`{slug: {action: p}}`). */
export function purifyTableInPlace(t: Record<string, Record<string, number>> | null | undefined): void {
  if (!t) return;
  for (const k of Object.keys(t)) t[k] = purifyRow(t[k]);
}

/** Purifies the strategy rows of every node of a tree file in place (fullhand / tdwalk shape). */
export function purifyNodesInPlace(nodes: Record<string, { strategy?: number[][] }>): void {
  for (const id of Object.keys(nodes)) {
    const n = nodes[id];
    if (Array.isArray(n.strategy)) n.strategy = n.strategy.map((r) => purifyArr(r));
  }
}

/** Largest probability mass a purification would remove from any row of a table (diagnostics, "< 0.1% removed" notes). */
export function maxRemovedMass(rows: Iterable<number[]>, thresh = PURIFY_THRESHOLD): number {
  let worst = 0;
  for (const r of rows) {
    let removed = 0;
    for (const v of r) if (v > 0 && v < thresh) removed += v;
    if (removed > worst) worst = removed;
  }
  return worst;
}
