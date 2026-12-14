// Leaf module around generated/caps.json (data-driven limp / post-draw / open-jam flags per solution file, written by
// verify-catalog from the files themselves; see data/fileCaps.ts), imported only dynamically by `catalog.ensureCapsIndex`
// so the table stays out of the shell entry chunk (same pattern as byteSizes.ts / certIndex.ts).
import caps from '../generated/caps.json' with { type: 'json' };

export const CAPS_INDEX: Record<string, string> = caps as Record<string, string>;
