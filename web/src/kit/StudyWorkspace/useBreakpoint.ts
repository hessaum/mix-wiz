// Current responsive breakpoint (SPEC §2.13) from the viewport width; updates on resize. Owner: WP2.
import { useSyncExternalStore } from 'react';
import { bpOf, type Bp } from './model.ts';

function subscribe(cb: () => void) {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}

export function useBreakpoint(): Bp {
  return useSyncExternalStore(subscribe, () => bpOf(window.innerWidth), () => 'xl');
}
