// Shared hover / focus row for the Strategy tab: the matrix or table writes it, the Detail panel previews it (§2.3.2
// "hover → Detail preview"). One Study workspace exists at a time, so a module-level external store is enough and no
// provider has to be mounted by the route.
import { useSyncExternalStore } from 'react';

let hovered: string | null = null;
const subs = new Set<() => void>();

export function setReadHover(k: string | null): void {
  if (k === hovered) return;
  hovered = k;
  subs.forEach((f) => f());
}
export function getReadHover(): string | null { return hovered; }
export function useReadHover(): string | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => hovered, () => null);
}
