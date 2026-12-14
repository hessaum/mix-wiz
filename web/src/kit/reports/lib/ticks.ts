// Axis tick thinning for the report mini charts. Pure module (node --test). Owner: WP7.

export interface XGroup { label: string; from: number; to: number }

/**
 * Which x positions get a tick label: the first and last of every group, then every `every`-th in between, skipping
 * one that would sit closer than `every` steps to the group's last label. `every` comes from the widest label and the
 * point spacing so labels never overlap (pure; exported for tests).
 */
export function tickPlan(ticks: readonly string[], groups: readonly XGroup[] | undefined, plotW: number, charW = 5.6, gap = 5): boolean[] {
  const n = ticks.length;
  const show = new Array<boolean>(n).fill(false);
  if (n === 0) return show;
  const spacing = n === 1 ? plotW : plotW / (n - 1);
  const widest = Math.max(...ticks.map((t) => t.length)) * charW + gap;
  const every = Math.max(1, Math.ceil(widest / spacing));
  const spans = groups && groups.length ? groups : [{ label: '', from: 0, to: n - 1 }];
  for (const g of spans) {
    show[g.from] = true;
    for (let i = g.from + every; i <= g.to; i += every) if (g.to - i >= every || i === g.to) show[i] = true;
    show[g.to] = true;
  }
  // labels that would still collide (the last of one group next to the first of the next, or a group's last label
  // right after its stepped ones): keep the earlier one, except that the chart's final label always wins
  for (let i = 1; i < n; i++) {
    if (!show[i]) continue;
    let j = i - 1;
    while (j >= 0 && !show[j]) j--;
    if (j < 0 || (i - j) * spacing >= widest) continue;
    if (i === n - 1) show[j] = false;
    else show[i] = false;
  }
  return show;
}
