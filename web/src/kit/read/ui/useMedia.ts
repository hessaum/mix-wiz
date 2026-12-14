// Media-query hook (xs = below 600 px, SPEC §2.13).
import { useSyncExternalStore } from 'react';

export const XS_QUERY = '(max-width: 599px)';
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = typeof window !== 'undefined' ? window.matchMedia?.(query) : null;
      mq?.addEventListener('change', cb);
      return () => mq?.removeEventListener('change', cb);
    },
    () => (typeof window !== 'undefined' ? !!window.matchMedia?.(query).matches : false),
    () => false,
  );
}
export const useIsXs = () => useMedia(XS_QUERY);
