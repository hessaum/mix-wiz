# Mix Wiz UI: design and contracts (summary)

> **Superseded.** The earlier "workbench restyle" spec that lived here (one `App.tsx` shell, `index.css` tokens,
> `src/components/*` surfaces, data-level action colours in `src/lib/ranges.ts`, `#/hu/<tab>` deep links) is obsolete.
> That UI was deleted in the Mix Wiz 2 rebuild. The app is now a set of lazy routes (Study, Reports, Practice, Review,
> Lab, Hand, Library, Settings) on a typed data layer and a design system. This page summarizes the rules that still
> bind anyone changing `web/`.

---

## 1. Layout and ownership rules

### 1.1 Directory layout (`web/src`)

| path | contents |
|---|---|
| `main.tsx` | entry: global CSS, base URL, freeze clock, root classes before first paint, `AppShell`, `/sw.js` registration |
| `contracts/` | frozen types (`ids route node cert data practice lab ui prefs app`). Change them deliberately; every package compiles against them |
| `app/` | shell: router (`router/{parse,serialize,legacy,history}.ts`), stores (`store/{prefs,memory}.ts`), hotkeys, `AppShell`, `TopNav` (GameChip), `BottomNav`, `Toasts`, `ErrorBoundary`, `Omnibox`, `ShortcutOverlay`, lazy route registry `routes.tsx`, `gallery.tsx`. **Only `app/api/` may be imported from outside `app/`** (alias `@app`) |
| `ds/` | design system: `tokens.css`, `reset.css`, `actionColors.ts`, `icons/`, components, `contrast.ts`, `__gallery/` |
| `domain/` | pure logic (games, units, cards, classes, layouts, lookup, grading, equity, eval, hand-history parsing, …) |
| `data/` | loaders, purification, cache, catalog, certificates, `.bin` lookups, adapters, derive, search, workers, history and drill stores |
| `kit/` | composite widgets exported only through sub-barrels: `@kit/honest`, `@kit/nav` (`kit/index-nav.ts`), `@kit/read` (`kit/index-read.ts`), `@kit/draw`, `@kit/family`, `@kit/practice`, `@kit/review`, `@kit/reports`, `@kit/lab` |
| `routes/{home,study,reports,practice,review,lab,hand,library,settings}/` | one lazy chunk per area |
| `web/scripts/verify-*.ts` | verification scripts (`npm run verify`) |
| `web/scripts/e2e/shot.mjs` | screenshot / e2e harness |
| `web/public/sw.js` | service worker |

### 1.2 Import direction (enforced by the `mixwiz/import-direction` ESLint rule)

- `routes → @app | @kit/* | @ds | @data | @domain | @contracts`. No route imports another route.
- `kit → @app | @ds | @data | @domain | @contracts`, plus other kit sub-barrels along this acyclic graph only:
  `honest → none`, `draw → honest`, `family → honest, draw`, `read → honest, draw`,
  `reports → honest, draw, family`, `nav → honest, read, draw, family, reports`, `practice → honest, read, draw`,
  `review → honest, practice, nav`, `lab → honest, draw, reports`. There is no root `@kit` barrel, and code inside a
  kit folder uses relative paths, never its own sub-barrel.
- `ds → domain | contracts`; `data → domain | contracts`; `domain → contracts` (`import type` only).
- `app → ds | data | domain | contracts`, plus `routes.tsx` dynamic `import()` of `routes/*` and `gallery.tsx`
  dynamic `import()` of `ds/__gallery` and `kit/*/__fixtures__`. The shell imports ds components by module path
  (`../ds/Modal/index.tsx`), not through the `@ds` barrel, so the whole design system does not enter the entry chunk.
- **Pure modules** (`domain/**`, `data/{derive,adapters,search}/**`, `data/{purify,certificates,catalog}.ts`) use
  relative `.ts` imports and `import type` for aliases, so `node --test` and `node scripts/*.ts` run them without a
  bundler. JSON imports there use `with { type: 'json' }` (the dev server strips the attribute).

### 1.3 Working rules

1. **CSS**: `*.module.css` only. Global CSS exists only in `ds/tokens.css` and `ds/reset.css`. No hex literals
   outside `tokens.css` and `actionColors.ts`.
2. **Services** (router, prefs, memory, toasts, hotkeys, catalog, omnibox providers) are reached only through the
   `@app` hooks (`useRouter`, `usePrefs`, `useMemory`, `useToast`, `useHotkeys`, `useCatalog`,
   `useOmniboxProvider`). No window globals, duplicate contexts, or prop-drilling of services.
3. **No new runtime dependencies** (runtime deps are `react` and `react-dom` only: no router, UI kit, chart or state
   library).
4. **Node only via nvm**: `source ~/.nvm/nvm.sh >/dev/null && nvm use default >/dev/null && cd web && <cmd>`.
   Node ≥ 22.18 strips types natively, so the code is `erasableSyntaxOnly` (no `enum` / `namespace`).
5. **TypeScript projects**: `tsconfig.app.json` (app, tests excluded) and `tsconfig.test.json` (tests and scripts,
   `nodenext`) are both built by `tsc -b` inside `npm run build`. Keep the path aliases in `tsconfig*.json` and
   `vite.config.ts` in sync.
6. **Dev servers** run on their own port with their own optimizer cache:
   `VITE_CACHE_DIR=node_modules/.vite-<name> npx vite --port <port> --strictPort`.
7. **Base path is `/`** (site root of https://mixwiz.app). `/sw.js`, `/favicon.svg`, `/manifest.webmanifest`,
   `/icons/*` and `/fonts/*` are absolute. Changing `base` means changing all of them together.
8. **Deploy** is unchanged: `deploy.sh` runs `npm run build` and then rsync. HTTP 401 at https://mixwiz.app is the
   healthy response.

---

## 2. Tokens (`web/src/ds/tokens.css`)

Fonts are self-hosted, OFL, latin subset, variable: `/fonts/inter-latin-var.woff2` (UI) and
`/fonts/jetbrains-mono-latin-var.woff2` (numbers, cards, line tokens). All numbers use `tabular-nums`.

```
surfaces   --surface-0 #0b0e15 (page)  --surface-1 #10141d (panels, topbar)  --surface-2 #151a26 (nested, input)
           --surface-3 #1c2331 (hover)  --surface-4 #232b3c (selected, pinned)  --scrim rgba(5,7,12,.72)
lines      --line #222939  --line-strong #2e3749  --focus #62e0b5 (2px ring, 2px offset)
text       --text #e9edf5  --text-dim #98a3b8  --text-faint #66718a (decorative / disabled only)  --text-inverse #0b0f16
brand      --brand #22c993  --brand-hi #62e0b5  --on-brand #062018
status     --info #5c9dff  --warn #e8b04a  --danger #ef6a6a  --ok #3fd29b
felt       --felt #17251f  --felt-line #2c4237  --felt-hi #1e3329
cells      --cell-off #05070b (not-in-range tile)  --hatch rgba(255,255,255,.06)  --card-face #f4f6fa
type       --fs-2xs 10/12 (caps)  --fs-xs 11/14  --fs-sm 12/16 (dense rows)  --fs-md 13/18 (body)  --fs-lg 15/20
           --fs-xl 18/24  --fs-2xl 24/30  --fs-card 22/22 mono
spacing    --sp-1 2  --sp-2 4  --sp-3 6  --sp-4 8  --sp-5 12  --sp-6 16  --sp-7 20  --sp-8 24  --sp-9 32  --sp-10 40 (px)
radii      --r-xs 3  --r-sm 6  --r-md 10  --r-lg 14  --r-full 999 (px)
elevation  --shadow-1 0 1px 2px rgba(0,0,0,.4)   --shadow-pop 0 12px 32px rgba(0,0,0,.5)
z          --z-sticky 10  --z-dropdown 30  --z-popover 40  --z-sheet 50  --z-modal 60  --z-toast 70  --z-tooltip 80
motion     --dur-1 90ms  --dur-2 160ms  --dur-3 240ms  --ease cubic-bezier(.2,.7,.2,1)   (all 0ms under reduced motion / freeze=1)
sizes      --row-h-compact 24  --row-h 30  --row-h-touch 44  --topbar-h 48  --bottombar-h 56  --statusbar-h 24 (px)
```

Root classes: `html.density-compact` (desktop default) / `html.density-comfortable`; `html.reduce-motion`;
`html.theme-cvd` (colour-vision-friendly preset); `html.deck-2color`. Breakpoints: xl 1440, lg 1180, md 900, sm 600
(below 600 is xs: bottom nav, Class Table instead of Class Matrix, sticky practice action bar). `pointer: coarse`
raises rows to 44 px and hides key hints.

Suits (card renderers read only these): `--suit-c #35c98f --suit-d #4f9df7 --suit-h #f0655f --suit-s #e9edf5`.
`html.deck-2color` sets c/s to `#e9edf5` and d/h to `#f0655f`. The localStorage key `deckColors` (`'4'` / `'2'`,
default 4) and the class name `deck-2color` are kept from v1.

---

## 3. Action colours, draw colours and the ink rule

`ds/actionColors.ts` is the only place action colours are chosen (`ACTION_HEX`, `actionFill`, `inkFor`, `evColor`,
`seqColor`, `GRADE_META`). `levelOf(action, node, family)` in `domain/units.ts` picks the level.

| role | token | dark | CVD preset |
|---|---|---|---|
| fold | `--act-fold` | `#5b8fd9` | `#7aa6e8` |
| check | `--act-check` | `#4fae68` | `#46c1d6` |
| call / complete | `--act-call` | `#5fc27a` | `#46c1d6` |
| limp | `--act-limp` | `#8fd49c` | `#46c1d6` |
| aggressive 1 | `--act-agg-1` | `#f6b2a6` | `#ffd1a1` |
| aggressive 2 | `--act-agg-2` | `#f2907f` | `#ffb26b` |
| aggressive 3 | `--act-agg-3` | `#ef6a5e` | `#ff9233` |
| aggressive 4 | `--act-agg-4` | `#d9503f` | `#e9741a` |
| aggressive 5 | `--act-agg-5` | `#b83c2f` | `#bd560b` |
| aggressive 6 | `--act-agg-6` | `#922c22` | `#93430a` |
| all-in / jam | `--act-allin` | `#6e1d18` | `#5e2a06` |
| Pat (draw 0) | `--draw-0` | `#e9b949` amber | `#f5e17a` |
| Draw 1 | `--draw-1` | `#c3a6f7` light violet | `#e3a5e0` |
| Draw 2 | `--draw-2` | `#9a74ea` violet | `#c06fc0` |
| Draw 3 | `--draw-3` | `#6a45c8` deep violet | `#8b3f8f` |

Aggressive levels (per raise size, so different sizes never share a shade):
- **HU / RC preflop**: open / iso → 3, 3-bet → 4, 4-bet → 5, jam → all-in.
- **Post-draw bets** by pot %: 25 → 1, 50 → 2, 75 → 3, 100 → 4, 150 → 5. A raise facing a bet → 5 (6 if a raise
  already happened on the street). Jam → all-in.
- **Multiway**: the node's aggressive sizes spread evenly over levels 2…5 (two sizes → 2 and 4); `allin` → all-in.
- **Triple Draw**: bet → 2, first raise → 3, second raise → 5, cap → 6 (counted per street).

Draw colours never reuse betting hues. Overlays: Snow = amber + 45° 2 px `rgba(11,15,22,.35)` hatch; Break = violet
+ 1 px dotted `#e9edf5` outline. Status fills: off-path tile `--cell-off` + "—"; fallback stripes
`#3a4152` / `#2b3140` + badge; pruned = action colour at 35% + dashed border + ⌀; class-B dim = content at 55% +
amber left rule.

**Ink rule**: text on any fill is `inkFor(hex)`: `#0b0f16` when the fill's relative luminance is above 0.2, otherwise
`#ffffff`. This replaces the old "always #0b0f16" rule. `verify-contrast` asserts ≥ 4.5:1 for every fill/ink pair in
both themes (dark and CVD), and `src/ds/contrast.test.ts` carries no exemptions.

Data scales: EV diverging `--ev-neg #e87660` → `--ev-zero #2a3142` → `--ev-pos #3fbf8a` (9 steps; near-equal band
`--surface-3`; CVD: orange `#ff9233` ↔ blue `#5c9dff`). Sequential: `#1b2238 #213a63 #245a86 #277b96 #2f9a95
#4db68a #86cd7a #c6dd6c #f0e56a`. Leaks: too high `#ef6a5e` ▲, too low `#5c9dff` ▼.

Grades (colour is never the only signal): Best ◆ `#3fd29b`, Good ✓ `#9ad9ae`, Slip ≈ `#e8c55a`, Miss ✕ `#f09a4a`,
Blunder ⊘ `#ef5a5a`, Off-strategy ✕ outlined `#d98a5a`. EV-graded spots use Best / Good / Slip / Miss / Blunder;
frequency-graded spots use Best / Good / Slip / Off-strategy.

---

## 4. Hash contract

### 4.1 Canonical grammar

```
url        = "#/" [ area [ "/" path ] ] [ "?" query ]
area       = study | reports | practice | review | lab | hand | library | settings

study path = family "/" game "/" fmt "-" depth [ "/" seats "max" ]        family hu | mw | rc | td; seats only for mw
study query: src=pre|full (hu; always written)  n=<line>  tab=strategy|ranges|breakdown|reports|snow|summary
             v=s|sev|seq|ev|loss|cmp|eq|eqr|imp|all|rng|diff  tgt=m<k>  w=m|t  sc=rh|fh|nm  c=<row key>
             h=<10-char hand>  a=<action keys>  cmp=<keyA>~<keyB>  base=<line>  g=all|grouped|simple|graph
             u=bb|pot|sb  r=<report kind>  f=<filter>  seat=<mw seat>  dt=hand|filters|blockers|node
reports path   = depth|game|oppdraw|pots|positions|streets|cardremoval|avr|classx|compare|quality
reports query  : a=<solutionKey> [b=<solutionKey>] [n=] [c=] [axis=depth|fmt|game|src] [fmtset=cash|mtt|both]
                 [metric=s|ev|eq] [players=hero|opp|both] [ag=all|grouped|simple] [by=] [hl=none|bg|text] [sort=] [w=c|t]
practice path  = "" | drills | drills/new | drills/<id> | drills/<id>/edit | play | sessions | stats
practice query : d=<drillId | preset:<id> | base64url(DrillJSON)>  seed=<uint32>
review path    = hands | hands/<handId> | leaks | new        query: f= sort= step= stat= tab=paste|wizard
lab path       = equity | classeq | outcomes | library      query: g= p1..p6= dr= dead= q= req= seed= m=auto|exact|mc ns=50k|200k|1m auto=0|1
hand path      = <game>/<10 cards>                          query: sol=<solutionKey>
library path   = "" | about | quality | grading
global query   : seed=<uint32>  freeze=1  gallery=1 [kit=<fixture set>]  fixture=history (only with freeze=1)
```

A query starts with `?` and continues with `&`. Line tokens (`n=`): `f` fold, `x` check, `c` call / complete,
`l` limp, `r` / `r<size bb>` raise, `b<pot %>` / `b` bet (Triple Draw always `b` and unsized `r`), `a` all-in,
`p` pat, `d1`–`d3` draw N, `@POS` (multiway: every seat before POS folds), `~<id>` raw node id (debug only). Lines
resolve per file; a partial resolve keeps the deepest node and explains the truncation in a toast. History: push on
area, solution, line or Practice / Review page changes; replace otherwise and always for legacy canonicalization,
snapping and seed write-back. Snapping to the nearest existing solution (depth by |ln d − ln wanted|, ties deeper)
shows "Snapped: …" with Undo to the last valid route.

### 4.2 Legacy hashes (parsed forever, canonicalized with `replaceState`)

The legacy matcher strips the `?…` query, then applies
`/^#\/(hu|multiway|sixmax|snow|triple)(?:\/([a-z]+))?(?:\/([a-z]+))?\/?$/` before the canonical parser. The global
params `seed`, `freeze`, `gallery`, `kit` and `fixture` are carried over; other legacy params are dropped.

| legacy | canonical |
|---|---|
| `` / `#` / `#/` | Home `#/` |
| `#/hu`, `#/hu/strategy` | `#/study/hu/deuce/cash-100?src=pre` |
| `#/hu/draws` | `#/study/hu/deuce/cash-100?src=pre&n=r-c` |
| `#/hu/equity` | `#/lab/classeq?g=deuce` |
| `#/hu/trainer` | `#/practice/play?d=preset:hu-preflop` (the play page then writes `&seed=`) |
| `#/hu/trainer/full` | `#/study/hu/deuce/cash-100?src=full` |
| `#/multiway`, `#/sixmax` | `#/study/mw/deuce/cash-100/6max` |
| `#/snow` | `#/study/rc/deuce/cash-100?tab=snow` |
| `#/triple`, `#/triple/summary` | `#/study/td/deuce/cash-100?tab=summary` |
| `#/triple/walk` | `#/study/td/deuce/cash-100?tab=strategy` |
| `#/triple/trainer` | `#/practice/play?d=preset:td-deuce` (touches no HU state) |
| `#/hu/<unknown>…`, `#/triple/<unknown>…`, `#/multiway/<x>`, `#/sixmax/<x>`, `#/snow/<x>` | as the bare segment |
| anything else | `#/study/hu/deuce/cash-100?src=full` + "unknown link" toast |

### 4.3 Screenshot deep links (S1–S36)

Run against `npm run build && npx vite preview` (default port 4173) at 1440 × 900 and 390 × 844. The harness appends
`freeze=1` (`?freeze=1` if the hash has no `?`, else `&freeze=1`) and fails on any console error.

| # | hash | flags | checks |
|---|---|---|---|
| S1 | `#/study/hu/deuce/cash-100?src=full` | 390: `--assert-no-hscroll` | root Open to 3 / Limp / Fold 49.7 / 0.0 / 50.3 (node 23333); certificate 0.14 mbb purified, 200k it; no picker modal |
| S2 | `#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=pat9` | 390: no-hscroll | node 1854; 22.6 / 31.0 / 46.4 / 0.0; Pat 9 pinned; BB draw D2 54.7 / D3 45.3 |
| S3 | `#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=cmp` | | node 1390; 10 tier rows; sizes 25–150% |
| S4 | `#/study/hu/deuce/cash-100?src=full&n=r-c-p-p` | | class A off-path empty state (node 154) |
| S5 | `#/study/hu/deuce/cash-100?src=full&n=r-c-p` | | class B banner (node 618), EVs dimmed |
| S6 | `#/study/hu/a5/mtt-30?src=pre&n=r` | | BB vs open; "Exploitability (displayed strategy)" |
| S7 | `#/study/mw/deuce/cash-100/6max?n=@CO-r2.3` | 390: no-hscroll | node 588 BTN (CO opens 2.0 / 2.3, ADR-0021), distinct raise shades, mc_br 6.32 bb max over seats (not a certificate in this V1f file) / regret gap 943 mbb, pot 3.8 |
| S8 | `#/study/mw/deuce/mtt-20/4max` | | MTT-only seats; first actor CO; pot 3.0 incl. 1.5 ante |
| S9 | `#/study/mw/archie/cash-100/6max` | `--click "[data-test=show-fallback]"` | fallback rows shown, "1 impossible class hidden" |
| S10 | `#/study/rc/deuce/cash-25?tab=snow` | | empty bluff-chart state; blocker-tier definition |
| S11 | `#/study/td/deuce/cash-100?tab=strategy&n=c-x-p` | 390: no-hscroll; `--eval "document.body.innerText.includes('% pot')"` → false | node 5465, 4 pruned actions, not terminal |
| S12 | `#/study/td/badugi/cash-100?tab=summary` | | pooled banner; 7 pre rows; omitted streets listed |
| S13 | `#/hand/deuce/8s7d4h3s2c` | 390: no-hscroll | 6 game rows + Badugi unavailable; 2-7 Pat 8 |
| S14 | `#/lab/equity?g=deuce&p1=h:7s5d4c3h9s~f1&p2=c:pat8,pat9~pat&dr=1&seed=1` | `--keys "Enter"` | header "P1 fixed D1 · P2 pat" |
| S15 | `#/practice/play?d=preset:hu-draw-srp&seed=42` | (a) none, 390: no-hscroll; (b) `--keys "1"` | (a) Pat / Draw 1 / Draw 2 / Draw 3; (b) "You: Draw 1" with grade glyph |
| S16 | `#/review/hands?fixture=history` | | sort EV loss desc; Result and Draws columns |
| S17 | `#/review/leaks?fixture=history` | `--click "[data-test=leak-row]:first-child"` | low-sample badges; drill-down panel |
| S18 | `#/study/hu/deuce/cash-100?src=full&tab=reports&r=pots` | | draw matchup grid inside the report frame |
| S19 | `#/settings` | `--ls deckColors=2 --click "[data-test=deck-4]" --eval "localStorage.deckColors"` | starts 2-colour; writes `'4'` |
| S20–S34 | `#/`, `#/hu`, `#/hu/strategy`, `#/hu/draws`, `#/hu/equity`, `#/hu/trainer`, `#/hu/trainer/full`, `#/multiway`, `#/sixmax`, `#/snow`, `#/triple`, `#/triple/summary`, `#/triple/walk`, `#/triple/trainer`, `#/nope` | `--expect-hash` | the canonical hash of §4.2 with `freeze=1` carried over |
| S35 | `#/` | `--log-requests` | only manifests under `/ranges/`, each ≤ 10 KB, ≤ 15 KB total |
| S36 | `#/study/hu/deuce/cash-100?src=full` | `--steps` ↑↑, edit to cash-125, expect "nearest is 150bb", click `[data-test=toast-undo]` | cash-125 snaps to cash-150 with Undo; Undo returns to cash-200 |

Harness: `NODE_PATH=<dir with playwright> node scripts/e2e/shot.mjs <url> <out.png> <w> <h> [flags]`. Its header
lists the flags: `--ls`, `--click`, `--keys`, `--log-requests`, `--assert-no-hscroll`, `--eval`, `--idb-fixture`,
`--expect-hash`, `--steps`, `--full`.

---

## 5. Honest scope and honest labels

The scope text is one constant (`HONEST_SCOPE` in `web/src/domain/games.ts`), rendered by Library › About and linked
from every Study footer (`ScopeNote`). Keep it in substance:

> **Honest scope.** Heads-up v1 RFI is a late-position vs the big blind opening range (heads-up subgame), not
> full-ring positional RFI. Solved with real CFR+ over an abstracted game; whether a heads-up file offers the
> open-limp, an open-jam and a post-draw betting round is read from the file (Library › About lists it per depth);
> files without post-draw betting check the hand down after the draw. Multiway (3/4/5-max 2-7 MTT and 6/7/8-max) is a
> full multi-size preflop MCCFR betting solve (every seat, capped raise ladder, ≤ 3 players to the draw) with an
> all-in draw-equity leaf. It is a strong approximation, not a certified equilibrium: its real-game best-response gap
> (`mc_br_bb`) is reported per spot and per seat, and the abstraction regret bound certifies only that the bucketed
> game converged. Files that offer the small-blind complete (cash only) continue every blind-vs-blind pot, limped or
> raised, into a draw and one heads-up post-draw betting round; every other multiway pot ends at the all-in
> draw-equity leaf. In those files `mc_br_bb` is not a valid certificate: through the post-draw betting round the
> sampled best response is clairvoyant (it fixes the opponents' cards per deal and effectively sees the opponent's
> made hand), so the gap it reports is biased high by several bb, does not shrink with iterations and is not an
> exploitability certificate; convergence there rests on the abstraction regret bound and agreement across seeds.
> Real-card snow solves use MCCFR over real cards (card removal) with a blocker-tier abstraction. Triple Draw is
> fixed-limit heads-up with one modeled draw (later draws pat-only); its street summaries are pooled across lines.
> Blinds 0.5/1 bb; MTT adds a 1.5bb big-blind ante (dead money).

Metric labels come only from `data/certificates.ts` → `CertificateBadge`. "Exploitability (displayed strategy)" is
used only for certified purified files. Otherwise the label is "Nash gap (exploitability)". Multiway shows
"Real-game exploitability (best-response)" (`mc_br_bb`, max over seats) separately from "Abstraction regret bound"
(`nash_gap_bb`, never presented as real-game ε). Files that carry `purified_exploitability_mbb` are never
re-purified. Estimated, sampled or borrowed numbers carry an `EstimateTag` (`model`, `est`, `mc`, `exact`, `approx`,
`pooled`, `examples`, `preview`, `borrowed`), and off-path nodes show the `OffPathBanner`.

---

## 6. Brand-string rule

The product is **Mix Wiz**. Do not use other products' names, logos, assets, copy or exact trade dress in the UI.
Do not use their grade glyph set (✓✓ / ?! / ??) or the grade names "Correct / Inaccuracy / Wrong". Coined labels of
reference products are banned from UI strings. Use the Mix Wiz names:

| banned | Mix Wiz |
|---|---|
| Flashback | **Rewind** (`Z`) |
| Learning mode | **Coach mode** |
| Range height / Full height / Normalized | **By reach / Uniform / Relative** (URL `sc=rh|fh|nm`) |
| Range length / Full length | **Share of range / Within class** |
| Range % / Performed % / Represented % | **Share of range / Takes action % / Share of action** |
| Breakdown (tab 3) | **Composition** (URL `tab=breakdown` unchanged) |
| Show results immediately | **Instant reveal** |
| Pause after | **Stop for feedback** |
| Summary (Detail tab with node EV and certificates) | **Node** |

`verify-routes` parses every non-test `src/**/*.ts(x)` file and fails on any banned string in a string literal,
template literal or JSX text (case-insensitive, whole phrase).

---

## 7. Verify commands

From `web/` (Node via nvm, see §1.3):

| command | what it runs |
|---|---|
| `npm run build` | `tsc -b` (app and test projects) then `vite build` into `web/dist` (serve with `npx vite preview`) |
| `npm run lint` | `eslint .` (incl. the import-direction rule) |
| `npm test` | `node --test "src/**/*.test.ts" "scripts/**/*.test.ts"` |
| `npm run verify` | `scripts/verify-all.ts`: `verify-routes` (legacy table, ≥ 50 canonical round trips, brand lint), `verify-catalog`, `verify-layouts`, `verify-reach`, `verify-preflop`, `verify-purify`, `verify-bin`, `verify-td`, `verify-eval`, `verify-grading`, `verify-mw`, `verify-contrast` |

Rust reference vectors for `verify-bin` / `verify-td` / `verify-eval`:
`cargo run --release -p deuce-cli --example export_vectors > web/scripts/fixtures/rust_vectors.json`.

Budgets (gzip, from `vite build` output): shell JS (entry plus its statically imported chunks) ≤ 110 KB; each route
chunk ≤ 70 KB (practice and lab ≤ 90 KB); startup data = manifests only (≤ 10 KB each, ≤ 15 KB total); ≤ 2 woff2
fonts, ≤ 120 KB each. At 390 px there is no horizontal page scroll on S1, S2, S7, S11, S13 and S15.

Service worker (`public/sw.js`): cache `mixwiz-v3`; SHELL lists `/`, `/index.html`, `/manifest.webmanifest`,
`/favicon.svg`, `/icons.svg`, every `public/icons/*` file by name and the two font files. Navigations and `/ranges/`
are network-first (`/ranges/` responses are cached only on status 200 and are tagged `x-mixwiz-source`; large files
are capped at 24 entries). Hashed assets are stale-while-revalidate. Bump the cache name on any caching or shell
change; never regress solution data to stale-while-revalidate.
