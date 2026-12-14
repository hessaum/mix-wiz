// Prefs (SPEC §1.4): localStorage['mixwiz.prefs.v1'] + the legacy key localStorage['deckColors'] ('4' | '2'),
// read at boot (it wins over the stored pref) and written on change (gotchas 13, 119). Pure. Owner: WP0a.
import type { Prefs } from '../../contracts/prefs.ts';
import { readJson, writeJson, type KV } from './store.ts';

export const PREFS_KEY = 'mixwiz.prefs.v1';
export const DECK_KEY = 'deckColors';

export const DEFAULT_PREFS: Prefs = {
  deck: '4', theme: 'dark', density: 'compact', sizeUnit: 'bb', evUnit: 'bb', flUnit: 'bb', grouping: 'all', scale: 'rh',
  matrixMode: 'auto', hotkeyPreset: 'default', hotkeyHints: true, reduceMotion: 'system', showPickerOnStudy: true, cmpThresholdBb: 0.05,
  layout: 'split', panelSize: 'M', infoboxMode: 'text', classTableCols: null, reviewDensity: 'M', tourDone: false,
};

const ENUMS: Partial<Record<keyof Prefs, readonly string[]>> = {
  deck: ['4', '2'], theme: ['dark', 'dark-cvd'], density: ['compact', 'comfortable'], sizeUnit: ['bb', 'pot'], evUnit: ['bb', 'pot'],
  flUnit: ['bb', 'sb'], grouping: ['all', 'grouped', 'simple', 'graph'], scale: ['rh', 'fh', 'nm'], matrixMode: ['m', 't', 'auto'],
  hotkeyPreset: ['default', 'legacy'], reduceMotion: ['system', 'on', 'off'], layout: ['split', 'split-m', 'focus', 'wide', 'wide-m'],
  panelSize: ['S', 'M', 'L'], infoboxMode: ['text', 'table'], reviewDensity: ['S', 'M', 'L'],
};

/** Keeps only known keys with valid values; everything else falls back to the default. */
export function normalizePrefs(raw: unknown): Prefs {
  const out: Prefs = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const o = out as unknown as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    const v = r[key];
    if (v === undefined) continue;
    const enumVals = ENUMS[key];
    if (enumVals) { if (typeof v === 'string' && enumVals.includes(v)) o[key] = v; continue; }
    const def = DEFAULT_PREFS[key];
    if (key === 'classTableCols') { if (v === null || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) o[key] = v; continue; }
    if (typeof def === 'boolean' && typeof v === 'boolean') o[key] = v;
    if (typeof def === 'number' && typeof v === 'number' && Number.isFinite(v)) o[key] = v;
  }
  return out;
}

export function loadPrefs(kv: KV | null): Prefs {
  const p = normalizePrefs(readJson(kv, PREFS_KEY));
  try {
    const deck = kv?.getItem(DECK_KEY);
    if (deck === '2' || deck === '4') p.deck = deck;
  } catch { /* ignore */ }
  return p;
}

export function savePrefs(kv: KV | null, p: Prefs, prev?: Prefs): void {
  writeJson(kv, PREFS_KEY, p);
  if (!prev || prev.deck !== p.deck) {
    try { kv?.setItem(DECK_KEY, p.deck); } catch { /* ignore */ }
  }
}

/** Root classes driven by prefs (and freeze / webdriver for motion). */
export function rootClasses(p: Prefs, opts: { frozen: boolean; systemReduce: boolean }): Record<string, boolean> {
  const reduce = opts.frozen || p.reduceMotion === 'on' || (p.reduceMotion === 'system' && opts.systemReduce);
  return {
    'deck-2color': p.deck === '2',
    'theme-cvd': p.theme === 'dark-cvd',
    'density-compact': p.density === 'compact',
    'density-comfortable': p.density === 'comfortable',
    'reduce-motion': reduce,
    'motion-on': p.reduceMotion === 'off' && !opts.frozen,
    'no-kbd-hints': !p.hotkeyHints,
  };
}
