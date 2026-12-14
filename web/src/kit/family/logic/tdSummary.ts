// Triple Draw summary helpers (SPEC §2.14.4, §4.4.5). Pure.
/** Street titles per §2.14.4. */
export function tdStreetTitle(key: string): string {
  switch (key) {
    case 'preflop': return 'SB first action';
    case 'preflop_bb': return 'BB vs complete';
    case 'bet0_vs': return 'Facing a raise pre-draw';
    case 'draw1_oop': return 'BB draw 1';
    case 'draw1_ip': return 'SB draw 1';
    case 'draw2_oop': return 'BB draw 2';
    case 'draw2_ip': return 'SB draw 2';
    case 'draw3_oop': return 'BB draw 3';
    case 'draw3_ip': return 'SB draw 3';
  }
  const m = /^bet(\d)_(oop|ip|vs)$/.exec(key);
  if (m) {
    const who = m[2] === 'oop' ? 'BB' : m[2] === 'ip' ? 'SB' : 'facing a bet';
    return `Bet round ${Number(m[1]) + 1} · ${who}`;
  }
  return key;
}

/** Short tab label: "SB first", "BB vs complete", "BB D1", "Bet 2 · BB"… */
export function tdStreetShort(key: string): string {
  switch (key) {
    case 'preflop': return 'SB first';
    case 'preflop_bb': return 'BB vs complete';
    case 'bet0_vs': return 'vs raise';
    case 'draw1_oop': return 'BB D1';
    case 'draw1_ip': return 'SB D1';
    case 'draw2_oop': return 'BB D2';
    case 'draw2_ip': return 'SB D2';
    case 'draw3_oop': return 'BB D3';
    case 'draw3_ip': return 'SB D3';
  }
  const m = /^bet(\d)_(oop|ip|vs)$/.exec(key);
  if (m) return `Bet ${Number(m[1]) + 1} · ${m[2] === 'oop' ? 'BB' : m[2] === 'ip' ? 'SB' : 'vs bet'}`;
  return key;
}

/** Group header of a street key (pre-draw, draw 1, bet 2…), used to cluster tabs. */
export function tdStreetGroup(key: string): string {
  if (key === 'preflop' || key === 'preflop_bb' || key === 'bet0_vs') return 'Pre-draw';
  const d = /^draw(\d)_/.exec(key);
  if (d) return `Draw ${d[1]}`;
  const b = /^bet(\d)_/.exec(key);
  if (b) return `Bet ${Number(b[1]) + 1}`;
  return '';
}

/** FL action header from a bare action string (§2.14.4). */
export function tdActionLabel(action: string, streetKey: string): string {
  switch (action) {
    case 'fold': return 'Fold';
    case 'call': return streetKey === 'preflop' ? 'Complete' : 'Call';
    case 'check': return 'Check';
    case 'bet': return 'Bet';
    case 'raise': return 'Raise';
    case 'pat': return 'Pat';
    case 'draw1': return 'Draw 1';
    case 'draw2': return 'Draw 2';
    case 'draw3': return 'Draw 3';
    default: return action.charAt(0).toUpperCase() + action.slice(1);
  }
}

/** Row keys in display order: `pre_classes` order (pre) or numeric m-index (post; never lexical). */
export function orderRowKeys(keys: readonly string[], preOrder: readonly string[] | null): string[] {
  const isM = (k: string) => /^m\d+$/.test(k);
  if (keys.every(isM)) return [...keys].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  if (preOrder) {
    const known = preOrder.filter((k) => keys.includes(k));
    return [...known, ...keys.filter((k) => !preOrder.includes(k))];
  }
  return [...keys];
}

/** Streets the file omits, with their reason (draw2 / draw3 when late_draws < 2). */
export function omittedStreets(present: readonly string[], lateDraws: number): { key: string; reason: string }[] {
  const out: { key: string; reason: string }[] = [];
  if (lateDraws < 2) {
    for (const key of ['draw2_oop', 'draw2_ip', 'draw3_oop', 'draw3_ip']) {
      if (!present.includes(key)) out.push({ key, reason: `Late draws are pat-only in this abstraction (late_draws = ${lateDraws})` });
    }
  }
  return out;
}

/** The Strategy-tab street of a summary key (for "row click → Strategy at the first node of that street"). */
export function strategyStreetOf(key: string): 'pre' | 'draw1' | 'bet1' | 'draw2' | 'bet2' | 'draw3' | 'bet3' {
  if (key === 'preflop' || key === 'preflop_bb' || key === 'bet0_vs') return 'pre';
  const d = /^draw(\d)_/.exec(key);
  if (d) return `draw${d[1]}` as 'draw1';
  const b = /^bet(\d)_/.exec(key);
  if (b) return `bet${b[1]}` as 'bet1';
  return 'pre';
}

/** Depth-equivalence note (§2.14.4, §5.4). */
export const TD_EQUIVALENCE_NOTE = 'Cash 25–200bb share one strategy; MTT 20–100bb share one; MTT 10bb differs.';

/** "Same strategy as Cash 25, 50, 150, 200bb" from the equivalent solution keys (hash-verified at load), or null. */
export function equivalentPhrase(selfKey: string, equivalent: readonly string[] | null): string | null {
  if (!equivalent) return null;
  const others = equivalent.filter((k) => k !== selfKey).map((k) => k.split(':')).filter((p) => p.length >= 4);
  if (!others.length) return 'No other depth shares this strategy (verified by hash).';
  const fmts = new Map<string, number[]>();
  for (const p of others) fmts.set(p[2], [...(fmts.get(p[2]) ?? []), Number(p[3])]);
  const parts = [...fmts.entries()].map(([f, ds]) => `${f === 'mtt' ? 'MTT' : 'Cash'} ${ds.sort((a, b) => a - b).join(', ')}bb`);
  return `Same strategy as ${parts.join('; ')} (verified by hash).`;
}
