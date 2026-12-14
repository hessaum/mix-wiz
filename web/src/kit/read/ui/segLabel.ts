// Fit a strategy-bar segment label to its segment (review fix: labels wider than the segment were centred and
// clipped on both sides, "Pat 12.1%" → "at 12.1"). Pure; the bar measures its width and the mono char width.

/** Horizontal padding of a segment label (StratBar.module.css `.lab { padding: 0 2px }`). */
export const SEG_LABEL_PAD = 4;

/**
 * The longest label form that fits `availPx`: "Pat 12.1%" → "Pat 12.1" → "P 12.1" → "12.1" → null (no label).
 * `chPx` is the advance of one character of the (monospace) label font.
 */
export function fitSegLabel(short: string, pct: string, availPx: number, chPx: number): string | null {
  if (!(availPx > 0) || !(chPx > 0)) return null;
  const num = pct.replace(/%$/, '');
  const forms = [`${short} ${pct}`, `${short} ${num}`];
  if (short.length > 2) forms.push(`${short[0]} ${num}`);
  forms.push(num);
  for (const f of forms) if (f.length * chPx + SEG_LABEL_PAD <= availPx) return f;
  return null;
}
