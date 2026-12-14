// verify-contrast (SPEC §7.2, §3.1.4 ink rule): every fill / ink pair of both themes (`ds/contrast.ts#allInkPairs`: action,
// draw and grade fills with the ink `inkFor()` picks) reaches 4.5:1, computed both with the app's `contrastRatio` and with
// this script's independent WCAG 2.x implementation. Body text tokens (`--text`, `--text-dim`) must reach 4.5:1 on every
// surface token of `ds/tokens.css`; `--text-faint` (decorative / disabled copy) is reported only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Checker, SRC, isMain, main, type RunOpts } from './lib/harness.ts';
import * as contrast from '../src/ds/contrast.ts';

function lin(c: number): number { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
function lum(hex: string): number {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function wcag(a: string, b: string): number { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

/** `--name: #hex;` declarations of the :root block of tokens.css. */
function rootTokens(): Record<string, string> {
  const css = readFileSync(join(SRC, 'ds', 'tokens.css'), 'utf8');
  const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  const out: Record<string, string> = {};
  for (const m of root.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)) out[m[1]] = m[2];
  return out;
}

export function run(_opts: RunOpts): Checker {
  void _opts;
  const ck = new Checker('verify-contrast');
  ck.guard('ds/contrast.ts ink pairs', () => {
    const pairs = contrast.allInkPairs();
    ck.ok(pairs.length > 0, `ink pairs listed (${pairs.length})`);
    const themes = new Set(pairs.map((p) => p.theme));
    ck.eq([...themes].sort(), ['dark', 'dark-cvd'], 'both themes covered');
    const low = pairs.map((p) => ({ ...p, r: wcag(p.fill, p.ink) })).filter((p) => p.r < 4.5);
    ck.eq(low.map((p) => `${p.theme} ${p.name} ${p.fill}/${p.ink} ${p.r.toFixed(2)}`), [], 'every fill / ink pair ≥ 4.5:1 (independent WCAG)');
    const disagree = pairs.filter((p) => Math.abs(contrast.contrastRatio(p.fill, p.ink) - wcag(p.fill, p.ink)) > 0.01);
    ck.eq(disagree.length, 0, 'ds/contrast.ts contrastRatio agrees with the independent WCAG computation');
    const min = Math.min(...pairs.map((p) => wcag(p.fill, p.ink)));
    ck.info('lowest ink pair', min.toFixed(2));
  });
  const t = rootTokens();
  const surfaces = Object.keys(t).filter((k) => /^surface-\d$/.test(k));
  ck.ok(surfaces.length >= 3 && !!t.text, `tokens.css surfaces (${surfaces.length}) and text tokens found`);
  for (const ink of ['text', 'text-dim']) {
    if (!t[ink]) { ck.fail(`--${ink} defined`); continue; }
    const low = surfaces.filter((s) => wcag(t[ink], t[s]) < 4.5).map((s) => `${s} ${wcag(t[ink], t[s]).toFixed(2)}`);
    ck.eq(low, [], `--${ink} ≥ 4.5:1 on every surface`);
  }
  if (t['text-faint']) {
    const worst = Math.min(...surfaces.map((s) => wcag(t['text-faint'], t[s])));
    ck.info('--text-faint (decorative / disabled copy, exempt from 4.5:1)', `lowest ${worst.toFixed(2)}:1`);
  }
  return ck;
}

if (isMain(import.meta.url)) await main('verify-contrast', run);
