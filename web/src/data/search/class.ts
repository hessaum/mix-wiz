// Omnibox Class provider (SPEC §2.1): "pat 8", "1→7", "draw2 strong", short codes. In Study it pins the class; elsewhere
// it opens Reports › Class across spots. Owner: WP0b.
import type { GameSlug } from '../../contracts/ids.ts';
import type { Route } from '../../contracts/route.ts';
import type { OmniboxResult } from '../../contracts/app.ts';
import { CLASS_CATALOG, classShort } from '../../domain/classes.ts';
import { gameLabel } from '../../domain/games.ts';
import { norm, withStudyQuery } from './common.ts';

/** Class: "pat 8", "1→7", short codes. */
export function searchClasses(q: string, ctx: { route: Route; game: GameSlug }): OmniboxResult[] {
  const text = q.trim();
  if (!text || text.startsWith('>')) return [];
  const nq = norm(text);
  if (!nq) return [];
  const game = ctx.route.area === 'study' ? ctx.route.sol.game : ctx.game;
  const scored: { slug: string; label: string; short: string; score: number }[] = [];
  for (const c of CLASS_CATALOG[game] ?? []) {
    const short = classShort(game, c.slug);
    const keys = [c.slug, c.label, short, c.slug.replace(/_/g, ' ')].map(norm);
    let score = 0;
    for (const k of keys) {
      if (k === nq) score = Math.max(score, 3);
      else if (k.startsWith(nq)) score = Math.max(score, 2);
      else if (nq.length >= 3 && k.includes(nq)) score = Math.max(score, 1);
    }
    if (score) scored.push({ slug: c.slug, label: c.label, short, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((c) => {
    const inStudy = withStudyQuery(ctx.route, { pinnedRow: c.slug });
    return {
      id: `class:${game}:${c.slug}`, group: 'class', title: `${c.label} (${c.short})`,
      subtitle: inStudy ? `Pin the class · ${gameLabel(game)}` : `Class across spots · ${gameLabel(game)}`,
      to: inStudy ?? { area: 'reports', kind: 'classx', params: { g: game, c: c.slug } },
    };
  });
}
