// "Continue" on Practice home: the last unfinished session (drill ref, seed, progress) in localStorage.
const KEY = 'mixwiz.practice.last.v1';
export interface LastSession { drill: string; seed: number; name: string; game: string; handNo: number; total: number | null; at: number }

export function readLast(): LastSession | null {
  try { const raw = localStorage.getItem(KEY); return raw ? (JSON.parse(raw) as LastSession) : null; } catch { return null; }
}
export function writeLast(l: LastSession | null): void {
  try { if (l) localStorage.setItem(KEY, JSON.stringify(l)); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}
