// Leaf module around generated/sizes.json (uncompressed bytes per file under public/ranges), imported only dynamically by
// `loaders.ensureSizes` so the table stays out of the shell entry chunk. A static JSON import inside a .ts module works in
// Vite dev, the build and Node alike (a dynamic import of the JSON itself does not). Owner: WP0b.
import sizes from '../generated/sizes.json' with { type: 'json' };

export const BYTE_SIZES: Record<string, number> = sizes as Record<string, number>;
