// Pure text helpers of the Infobox (SPEC §2.3.5). bb amounts use the shared formatter at one decimal ("93.4", "2.5",
// "100"); reach without class priors (Badugi, §4.5.1) is "—", never NaN. Relative imports only (node --test). Owner: WP2.
import type { NodeInfo } from '../../contracts/node.ts';
import { fmtBb } from '../../domain/units.ts';

const DRAW_WORD = ['Pat', 'D1', 'D2', 'D3'];

/** bb amount at one decimal, trailing zeros dropped ("93.4", "100"); "—" when not finite. */
export function bb1(x: number): string { return fmtBb(x, 1); }

/** "to draw", "facing 2.5", "to act", "hand over". */
export function actingVerb(info: NodeInfo): string {
  const n = info.node;
  if (n.kind === 'terminal') return 'hand over';
  if (n.kind === 'draw') return 'to draw';
  if (info.toCallBb != null && info.toCallBb > 0) return `facing ${bb1(info.toCallBb)}`;
  return 'to act';
}

/** Draw history line: "BB D2 · LP ?" (current draw node, actor not yet drawn) or "BB D2 · LP Pat". */
export function drawLine(info: NodeInfo): string | null {
  if (!info.drawHistory.length) return null;
  const actorSeat = info.node.actor?.seat ?? null;
  const parts = info.drawHistory.map((d) => {
    const done = d.draws.map((k) => DRAW_WORD[k] ?? `D${k}`);
    const pending = info.node.kind === 'draw' && d.seat === actorSeat;
    const txt = done.length ? done.join(' › ') : pending ? '?' : '—';
    return `${d.label} ${pending && done.length ? `${txt} › ?` : txt}`;
  });
  return parts.join(' · ');
}

/** True when the actor faces a bet that puts them all-in (nothing behind after the call). */
export function facingAllIn(info: NodeInfo): boolean {
  return info.toCallBb != null && info.toCallBb > 0 && info.effStackBb != null && info.effStackBb <= 1e-9;
}

/**
 * Effective stack row value: "91.5 bb" (behind after the call), "all-in" when the bet faced is a jam (a bare "0 bb" next
 * to "To call 93.4" reads as a broke player), null when unknown.
 */
export function effStackText(info: NodeInfo): string | null {
  if (info.effStackBb == null || !Number.isFinite(info.effStackBb)) return null;
  if (facingAllIn(info)) return 'all-in';
  return `${bb1(info.effStackBb)} bb`;
}

/** "12.3%", or "—" for a share that cannot be computed (reach without class priors: NaN / null). */
export function pctText(x: number | null | undefined, dp = 1): string {
  return x != null && Number.isFinite(x) ? `${(x * 100).toFixed(dp)}%` : '—';
}

/** No seat has a computable reach (the game ships no class priors). */
export function reachUnknown(info: NodeInfo): boolean {
  return info.reachBySeat.length > 0 && info.reachBySeat.every((r) => r.reach == null || !Number.isFinite(r.reach));
}
