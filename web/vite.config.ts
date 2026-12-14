import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url))

/** ` with { type: 'json' }` on a static import / re-export declaration (single or double quotes). */
const JSON_IMPORT_ATTR = /(\b(?:import|export)\b[^;'"]*?\bfrom\s*(['"])[^'"]+\.json\2)\s+with\s*\{\s*type\s*:\s*(['"])json\3\s*\}/g

/**
 * Dev server only: strips the JSON import attribute. Pure modules keep `with { type: 'json' }` for `node --test` and
 * the verify scripts, but under `vite` dev the browser then demands a real JSON module and rejects Vite's JS-served
 * JSON ("Expected a JSON module script"), which logs a console error on every page. `vite build` bundles the JSON and
 * needs no help.
 */
function stripJsonImportAttributes(): Plugin {
  return {
    name: 'mixwiz:strip-json-import-attributes',
    apply: 'serve',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0]
      if (!/\/src\/.*\.tsx?$/.test(file) || !code.includes('json')) return null
      const out = code.replace(JSON_IMPORT_ATTR, '$1')
      return out === code ? null : { code: out, map: null }
    },
  }
}

// Path aliases (SPEC §4.1). Keep in sync with tsconfig.app.json `paths`.
// Order matters: the more specific `@kit/*` and `@app` entries come first.
export default defineConfig({
  plugins: [stripJsonImportAttributes(), react()],
  // Each package runs its own dev server with its own optimizer cache (SPEC §8.1).
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  resolve: {
    alias: [
      { find: /^@app$/, replacement: src('app/api/index.ts') },
      { find: /^@contracts$/, replacement: src('contracts/index.ts') },
      { find: /^@ds$/, replacement: src('ds/index.ts') },
      { find: /^@domain$/, replacement: src('domain/index.ts') },
      { find: /^@data$/, replacement: src('data/index.ts') },
      { find: /^@kit\/honest$/, replacement: src('kit/honest/index.ts') },
      { find: /^@kit\/nav$/, replacement: src('kit/index-nav.ts') },
      { find: /^@kit\/read$/, replacement: src('kit/index-read.ts') },
      { find: /^@kit\/draw$/, replacement: src('kit/draw/index.ts') },
      { find: /^@kit\/family$/, replacement: src('kit/family/index.ts') },
      { find: /^@kit\/practice$/, replacement: src('kit/practice/index.ts') },
      { find: /^@kit\/review$/, replacement: src('kit/review/index.ts') },
      { find: /^@kit\/reports$/, replacement: src('kit/reports/index.ts') },
      { find: /^@kit\/lab$/, replacement: src('kit/lab/index.ts') },
    ],
  },
})
