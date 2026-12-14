// Memory (SPEC §1.4): localStorage['mixwiz.memory.v1'] = { game, lastByFamily, lastArea, lastLab, panels }.
// Used by Home Continue cards and the Study nav menu; NEVER by legacy-hash mapping (D7). Pure. Owner: WP0a.
import type { Memory } from '../../contracts/prefs.ts';
import type { Route } from '../../contracts/route.ts';
import { isFamily, isGameSlug } from '../../domain/games.ts';
import { readJson, writeJson, type KV } from './store.ts';

export const MEMORY_KEY = 'mixwiz.memory.v1';
export const DEFAULT_MEMORY: Memory = { game: 'deuce', lastByFamily: {}, lastArea: '', panels: {} };

export function normalizeMemory(raw: unknown): Memory {
  const out: Memory = { ...DEFAULT_MEMORY, lastByFamily: {}, panels: {} };
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  if (isGameSlug(r.game)) out.game = r.game;
  if (typeof r.lastArea === 'string') out.lastArea = r.lastArea;
  if (typeof r.lastLab === 'string') out.lastLab = r.lastLab;
  if (r.lastByFamily && typeof r.lastByFamily === 'object') {
    for (const [k, v] of Object.entries(r.lastByFamily as Record<string, unknown>)) if (isFamily(k) && typeof v === 'string') out.lastByFamily[k] = v;
  }
  if (r.panels && typeof r.panels === 'object') {
    for (const [k, v] of Object.entries(r.panels as Record<string, unknown>)) if (Array.isArray(v) && v.every((x) => typeof x === 'number')) out.panels[k] = v;
  }
  return out;
}

/** Where Study pane widths lived before `memory.panels` (ds/Split `storageKey="study.<layout>.<size>"`, WP2). */
export const LEGACY_SPLIT_PREFIX = 'mixwiz.split.study.';

/**
 * One-time move of the Study pane widths that ds/Split stored under `mixwiz.split.study.*` into `memory.panels`
 * (same key without the `mixwiz.split.` prefix, same unit: fractions summing to 1). A width already in memory wins.
 * The old keys are removed, so this runs once. Returns the same object when nothing moved.
 */
export function migrateSplitWidths(kv: KV | null, m: Memory): Memory {
  if (!kv || typeof kv.key !== 'function' || typeof kv.length !== 'number') return m;
  const keys: string[] = [];
  try {
    for (let i = 0; i < kv.length; i++) { const k = kv.key(i); if (k?.startsWith(LEGACY_SPLIT_PREFIX)) keys.push(k); }
  } catch { return m; }
  if (!keys.length) return m;
  let panels: Record<string, number[]> | null = null;
  for (const k of keys) {
    const slot = k.slice('mixwiz.split.'.length);
    const v = readJson(kv, k);
    if (!(slot in m.panels) && Array.isArray(v) && v.length >= 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0)) {
      const sum = (v as number[]).reduce((a, b) => a + b, 0);
      (panels ??= { ...m.panels })[slot] = (v as number[]).map((x) => Math.round((x / sum) * 10000) / 10000);
    }
    try { kv.removeItem(k); } catch { /* storage unavailable */ }
  }
  return panels ? { ...m, panels } : m;
}

export function loadMemory(kv: KV | null): Memory {
  const m = normalizeMemory(readJson(kv, MEMORY_KEY));
  const migrated = migrateSplitWidths(kv, m);
  if (migrated !== m) saveMemory(kv, migrated);
  return migrated;
}
export function saveMemory(kv: KV | null, m: Memory): void { writeJson(kv, MEMORY_KEY, m); }

/** The game a route is about, or null (Practice / Review / Home / Library / Settings follow memory.game). */
export function routeGame(r: Route): Memory['game'] | null {
  if (r.area === 'study') return r.sol.game;
  if (r.area === 'hand') return r.game;
  if (r.area === 'lab' && isGameSlug(r.params.g)) return r.params.g;
  return null;
}

/** Memory after a route was applied (`hash` is its canonical serialization). Returns the same object when unchanged. */
export function memoryAfterRoute(m: Memory, r: Route, hash: string): Memory {
  const next: Memory = { ...m };
  let changed = false;
  if (m.lastArea !== r.area) { next.lastArea = r.area; changed = true; }
  const g = routeGame(r);
  if (g && g !== m.game) { next.game = g; changed = true; }
  if (r.area === 'study' && m.lastByFamily[r.sol.family] !== hash) {
    next.lastByFamily = { ...m.lastByFamily, [r.sol.family]: hash };
    changed = true;
  }
  if (r.area === 'lab' && m.lastLab !== hash) { next.lastLab = hash; changed = true; }
  return changed ? next : m;
}
