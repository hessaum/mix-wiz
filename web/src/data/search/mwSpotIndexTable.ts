// Leaf module around mwSpotIndex.json, imported only dynamically by spot.ts (a JSON module needs the import attribute in
// Node, which the dev server cannot serve for a dynamic import; a static import inside a .ts module works in both). Owner: WP0b.
import index from './mwSpotIndex.json' with { type: 'json' };

export const MW_DEAD_SPOTS: Record<string, string> = (index as { dead: Record<string, string> }).dead;
