// Lab run history (SPEC §2.8 HISTORY: last 20 runs, click restores). Session memory only; survives page switches.
import { useSyncExternalStore } from 'react';
import type { EquityResult } from '@contracts';

export interface HistEntry { id: number; params: Record<string, string>; header: string; summary: string; equities: number[]; method: EquityResult['method']; at: number }

let entries: HistEntry[] = [];
let seq = 0;
const subs = new Set<() => void>();

export function pushHistory(e: Omit<HistEntry, 'id' | 'at'>): void {
  entries = [{ ...e, id: ++seq, at: Date.now() }, ...entries.filter((x) => JSON.stringify(x.params) !== JSON.stringify(e.params))].slice(0, 20);
  subs.forEach((cb) => cb());
}
const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
const snap = () => entries;
export function useLabHistory(): HistEntry[] { return useSyncExternalStore(subscribe, snap, snap); }
