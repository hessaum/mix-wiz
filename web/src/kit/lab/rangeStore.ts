// Range library store (SPEC §1.4 `localStorage['mixwiz.ranges.v1']`, §2.8 Library drawer). Owner: WP8.
// SavedRange entries with `source` are "Imported from Study"; entries tagged `macro` define `$name` macros.
import { useSyncExternalStore } from 'react';
import type { GameSlug, SavedRange } from '@contracts';

export const RANGES_KEY = 'mixwiz.ranges.v1';
export const MACRO_TAG = 'macro';
const MAX_RANGES = 500;

let cache: SavedRange[] | null = null;
const subs = new Set<() => void>();

function isSaved(x: unknown): x is SavedRange {
  if (!x || typeof x !== 'object') return false;
  const r = x as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.name === 'string' && typeof r.game === 'string' && typeof r.text === 'string' && Array.isArray(r.tags);
}

function read(): SavedRange[] {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(RANGES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed) ? parsed.filter(isSaved) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: SavedRange[]): void {
  cache = next.slice(0, MAX_RANGES);
  try { localStorage.setItem(RANGES_KEY, JSON.stringify(cache)); } catch { /* quota or private mode: keep in memory */ }
  subs.forEach((cb) => cb());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === RANGES_KEY) { cache = null; subs.forEach((cb) => cb()); } });
}

export function listRanges(): SavedRange[] { return read(); }
export function newRangeId(): string { return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }
export function saveRange(r: SavedRange): void {
  const all = read();
  const i = all.findIndex((x) => x.id === r.id);
  write(i >= 0 ? all.map((x) => (x.id === r.id ? r : x)) : [r, ...all]);
}
export function deleteRange(id: string): void { write(read().filter((x) => x.id !== id)); }
/** Macro definitions for a game: `$name` → text (names are lower-case identifiers). */
export function macrosFor(game: GameSlug, all: readonly SavedRange[] = read()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of all) if (r.game === game && r.tags.includes(MACRO_TAG) && /^[A-Za-z0-9_]+$/.test(r.name)) out[r.name] = r.text;
  return out;
}
export function exportRanges(): string { return JSON.stringify(read(), null, 2); }
export function importRanges(json: string): { ok: true; count: number } | { ok: false; reason: string } {
  try {
    const data: unknown = JSON.parse(json);
    if (!Array.isArray(data)) return { ok: false, reason: 'Expected a JSON array of saved ranges' };
    const good = data.filter(isSaved);
    if (good.length === 0) return { ok: false, reason: 'No valid saved ranges in the file' };
    const byId = new Map(read().map((r) => [r.id, r]));
    for (const r of good) byId.set(r.id, r);
    write([...byId.values()]);
    return { ok: true, count: good.length };
  } catch {
    return { ok: false, reason: 'Not valid JSON' };
  }
}

const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
/** Live list of saved ranges (re-renders on change, also across tabs). */
export function useSavedRanges(): SavedRange[] { return useSyncExternalStore(subscribe, read, read); }
