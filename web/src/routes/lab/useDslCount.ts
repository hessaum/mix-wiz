// Client of the WP8 count worker: one shared worker, latest-wins per key (older answers are dropped), 120 ms debounce.
import { useEffect, useMemo, useState } from 'react';
import type { GameSlug } from '@contracts';
import type { DslClass } from '@domain';
import { fileNames, rangesUrl } from '@data';
import type { DslCountReq, DslCountRes } from './dslCount.worker.ts';

export interface DslCountState {
  status: 'idle' | 'pending' | 'loading' | 'ready' | 'error';
  combos: number; total: number; share: number; byGroup: number[] | null; exact: boolean; needsTable: boolean;
  classCounts: number[] | null;
  error: { message: string; at: number } | null;
}
export const EMPTY_COUNT: DslCountState = { status: 'idle', combos: NaN, total: 0, share: 0, byGroup: null, exact: false, needsTable: false, classCounts: null, error: null };

type Listener = (r: DslCountRes) => void;
let worker: Worker | null = null;
let busy = false;
let seq = 0;
const queue = new Map<string, DslCountReq>();
const listeners = new Map<number, Listener>();

function pump(): void {
  if (busy || !worker) return;
  const next = queue.entries().next();
  if (next.done) return;
  const [key, req] = next.value;
  queue.delete(key);
  busy = true;
  worker.postMessage(req);
}
function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === 'undefined') return null;
  worker = new Worker(new URL('./dslCount.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<DslCountRes>) => {
    const r = ev.data;
    if (r.ok !== 'loading') busy = false;
    listeners.get(r.id)?.(r);
    if (r.ok !== 'loading') listeners.delete(r.id);
    pump();
  };
  worker.onerror = () => { busy = false; worker?.terminate(); worker = null; };
  return worker;
}

const BIN: readonly GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];

export interface DslCountInput { key: string; game: GameSlug; text: string; classes: DslClass[]; macros: Record<string, string>; dead: number[]; byPost: boolean; nPost: number }

/** Live count of a range text (null input → idle). */
export function useDslCount(input: DslCountInput | null): DslCountState {
  const sig = input && input.text.trim() ? JSON.stringify(input) : '';
  const [st, setSt] = useState<{ sig: string; val: DslCountState }>({ sig: '', val: EMPTY_COUNT });
  useEffect(() => {
    if (!input || !sig) return;
    let live = true;
    const timer = setTimeout(() => {
      const w = ensureWorker();
      if (!w) { setSt({ sig, val: { ...EMPTY_COUNT, status: 'error', error: { message: 'Workers are not available', at: -1 } } }); return; }
      const id = ++seq;
      const hasBin = BIN.includes(input.game);
      const req: DslCountReq = {
        id, game: input.game, text: input.text, classes: input.classes, macros: input.macros, dead: input.dead,
        preUrl: hasBin ? rangesUrl(fileNames.bin(input.game, 'pre')) : null,
        postUrl: hasBin && input.byPost ? rangesUrl(fileNames.bin(input.game, 'post')) : null,
        nPost: input.nPost,
      };
      listeners.set(id, (r) => {
        if (!live) return;
        if (r.ok === 'loading') setSt((cur) => ({ sig: `${sig}#loading`, val: { ...cur.val, status: 'loading' } }));
        else if (r.ok) setSt({ sig, val: { status: 'ready', combos: r.combos, total: r.total, share: r.share, byGroup: r.byGroup, exact: r.exact, needsTable: r.needsTable && !hasBin, classCounts: r.classCounts, error: null } });
        else setSt({ sig, val: { ...EMPTY_COUNT, status: 'error', error: { message: r.error, at: r.at } } });
      });
      const prev = queue.get(input.key);
      if (prev) listeners.delete(prev.id);
      queue.set(input.key, req);
      pump();
    }, 120);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return useMemo(() => {
    if (!sig) return EMPTY_COUNT;
    if (st.sig === sig || st.sig === `${sig}#loading`) return st.val;
    return { ...st.val, status: 'pending' as const };
  }, [sig, st]);
}
