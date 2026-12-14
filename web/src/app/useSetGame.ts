// The single "choose the global game" action (SPEC §2.1, §1.4): writes memory.game first, then navigates to the
// current route with the game replaced (Study / Hand / Lab / Reports carry the game in the URL; Home, Practice, Review,
// Library and Settings follow memory.game, so the write alone updates them). Used by the GameChip, the `>game`
// omnibox command and the Alt+↑/↓ hop. Shell-internal (not exported through `@app`). Owner: WP0a.
import { useCallback } from 'react';
import type { GameSlug } from '@contracts';
import { useMemory, useRouter } from './api/context.tsx';
import { withGame } from './router/game.ts';

export function useSetGame(): (g: GameSlug) => void {
  const { route, navigate } = useRouter();
  const { set } = useMemory();
  return useCallback((g: GameSlug) => {
    set({ game: g });
    navigate(withGame(route, g));
  }, [route, navigate, set]);
}
