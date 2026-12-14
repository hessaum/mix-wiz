import path from 'node:path'
import { fileURLToPath } from 'node:url'
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// ─── Import direction (SPEC §4.1) ───────────────────────────────────────────────────────────────────────────
// Every import (alias or relative) is resolved to a zone under src/ and checked against the allowed edges:
//   routes → @app | @kit/* | @ds | @data | @domain | @contracts   (no route imports another route)
//   kit    → @app | other @kit/* sub-barrels along KIT_EDGES (never its own sub-barrel; relative inside) | @ds | @data | @domain | @contracts
//   ds → @domain | @contracts;  data → @domain | @contracts;  domain → @contracts (import type only);  contracts → nothing
//   app → @ds | @data | @domain | @contracts (+ routes.tsx dynamic import() of routes/*, gallery.tsx of ds/__gallery and kit/*/__fixtures__)
//   src/app/** other than api/ is unreachable from outside app/.
// Rule 2 (pure modules run under `node --test` / `node scripts/*.ts`, where the `@…` aliases do not resolve): files in
// PURE_ZONES may use an alias only for type-only imports; value imports must be relative `.ts` paths.
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'src')
// read → lab: Study › Ranges › "Save to Lab library" writes the Lab's saved-range store (lazy import on click).
const KIT_EDGES = {
  honest: [], draw: ['honest'], family: ['honest', 'draw'], read: ['honest', 'draw', 'lab'], reports: ['honest', 'draw', 'family'],
  nav: ['honest', 'read', 'draw', 'family', 'reports'], practice: ['honest', 'read', 'draw'], review: ['honest', 'practice', 'nav'],
  lab: ['honest', 'draw', 'reports'],
}
// nav and read keep their component folders directly under kit/ (SPEC §4.1 layout)
const KIT_DIR_PKG = {
  ...Object.fromEntries(['StudyWorkspace', 'SolutionPicker', 'HopBar', 'SpotFinder', 'LineStrip', 'SeatStrip', 'Infobox', 'StatusBar'].map((d) => [d, 'nav'])),
  ...Object.fromEntries(['ClassMatrix', 'ClassTable', 'ActionsTable', 'DetailPanel', 'FilterPanel', 'BlockersTab', 'ViewMenu', 'RangesTab',
    'StrengthProfile', 'BreakdownTab', 'CardMatrix', 'ExampleHands', 'CompositionDrawer'].map((d) => [d, 'read'])),
}
const PURE_ZONES = [/^domain\//, /^data\/(derive|adapters|search)\//, /^data\/(purify|certificates|catalog)\.ts$/]
const isPure = (abs) => PURE_ZONES.some((re) => re.test(path.relative(SRC, abs).split(path.sep).join('/')))

const ALIAS = {
  '@app': 'app/api', '@contracts': 'contracts', '@ds': 'ds', '@domain': 'domain', '@data': 'data',
  ...Object.fromEntries(Object.keys(KIT_EDGES).map((k) => [`@kit/${k}`, `kit/${k}`])),
}

/** Zone of an absolute path under src/ ('' = src root, null = outside src). */
function zoneOf(abs) {
  const rel = path.relative(SRC, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  const parts = rel.split(path.sep)
  if (parts.length === 1) {
    const m = /^index-(nav|read)\.ts$/.exec(parts[0])
    return m ? `kit/${m[1]}` : ''
  }
  const [top, sub] = parts
  if (top === 'app') return sub === 'api' ? 'app/api' : 'app'
  if (top === 'kit' || top === 'routes') {
    const m = /^index-(nav|read)\.ts$/.exec(sub)
    if (top === 'kit' && m) return `kit/${m[1]}`
    if (top === 'kit' && KIT_DIR_PKG[sub]) return `kit/${KIT_DIR_PKG[sub]}`
    return parts.length > 2 ? `${top}/${sub}` : top
  }
  return top
}

function allowed(from, to, ctx) {
  if (from === to) return true
  const [fTop, fSub] = from.split('/')
  const [tTop, tSub] = to.split('/')
  switch (fTop) {
    case 'contracts': return tTop === 'contracts'
    case 'domain': return tTop === 'contracts' ? ctx.typeOnly : false
    case 'data': return tTop === 'domain' || tTop === 'contracts'
    case 'ds': return tTop === 'domain' || tTop === 'contracts'
    case 'kit':
      if (tTop === 'kit') return ctx.alias && (KIT_EDGES[fSub] ?? []).includes(tSub)
      return (to === 'app/api' && ctx.alias) || ['ds', 'data', 'domain', 'contracts'].includes(tTop)
    case 'routes':
      if (tTop === 'routes') return false
      if (tTop === 'kit') return ctx.alias
      return (to === 'app/api' && ctx.alias) || ['ds', 'data', 'domain', 'contracts'].includes(tTop)
    case 'app':
      if (tTop === 'app' || ['ds', 'data', 'domain', 'contracts'].includes(tTop)) return true
      if (ctx.dynamic && ctx.file === path.join(SRC, 'app', 'routes.tsx')) return tTop === 'routes'
      if (ctx.dynamic && ctx.file === path.join(SRC, 'app', 'gallery.tsx')) {
        return /\/ds\/__gallery\//.test(ctx.target) || /\/kit\/[a-z]+\/__fixtures__\//.test(ctx.target)
      }
      return false
    default: return true // src root (main.tsx) and anything else
  }
}

const importDirection = {
  meta: {
    type: 'problem', schema: [],
    messages: {
      bad: '{{from}} may not import {{to}} ({{spec}}); see SPEC §4.1 import rules.',
      pureAlias: 'pure module may not value-import the alias {{spec}} (Node cannot resolve it); use a relative `.ts` path or `import type` (SPEC §4.1 rule 2).',
    },
  },
  create(context) {
    const file = context.filename
    const from = zoneOf(file)
    if (from === null || from === '') return {}
    const pure = isPure(file)
    const check = (node, spec, typeOnly, dynamic) => {
      if (typeof spec !== 'string') return
      if (pure && !typeOnly && (Object.hasOwn(ALIAS, spec) || /^@(kit|app)(\/|$)/.test(spec))) { context.report({ node, messageId: 'pureAlias', data: { spec } }); return }
      let target = null
      let alias = false
      if (spec.startsWith('.')) target = path.resolve(path.dirname(file), spec)
      else if (Object.hasOwn(ALIAS, spec)) { target = path.join(SRC, ALIAS[spec], '__barrel__'); alias = true }
      else if (spec === '@kit' || spec.startsWith('@kit/') || spec.startsWith('@app/')) {
        context.report({ node, messageId: 'bad', data: { from, to: spec, spec } }); return
      } else return
      const to = zoneOf(target)
      if (to === null) return
      if (alias && from === to && from.startsWith('kit/')) { // own sub-barrel from inside the folder
        context.report({ node, messageId: 'bad', data: { from, to: `${to} (own sub-barrel; use a relative path)`, spec } }); return
      }
      if (!allowed(from, to, { typeOnly, dynamic, alias, file, target })) context.report({ node, messageId: 'bad', data: { from, to: to || 'src', spec } })
    }
    const typeOnlyDecl = (n) => n.importKind === 'type' || n.exportKind === 'type' ||
      (n.specifiers?.length > 0 && n.specifiers.every((s) => s.importKind === 'type' || s.exportKind === 'type'))
    return {
      ImportDeclaration: (n) => check(n, n.source.value, typeOnlyDecl(n), false),
      ExportNamedDeclaration: (n) => n.source && check(n, n.source.value, typeOnlyDecl(n), false),
      ExportAllDeclaration: (n) => check(n, n.source.value, n.exportKind === 'type', false),
      ImportExpression: (n) => n.source.type === 'Literal' && check(n, n.source.value, false, true),
    }
  },
}

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { mixwiz: { rules: { 'import-direction': importDirection } } },
    rules: { 'mixwiz/import-direction': 'error' },
  },
  {
    // Context modules, providers and barrels export hooks and helpers next to components by design.
    files: ['src/app/**/*.{ts,tsx}', 'src/ds/**/*.{ts,tsx}', 'src/kit/**/*.{ts,tsx}'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    files: ['scripts/**/*.{js,mjs,ts}'],
    languageOptions: { globals: globals.node },
  },
])
