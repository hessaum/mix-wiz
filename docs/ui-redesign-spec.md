# MixWiz UI Redesign Spec — "GTO Wizard-competitive"

Standing goal: MixWiz navigation + feel should match leading solvers (GTO Wizard, Octopi).
This spec is the single source of truth for the redesign. Every surface agent consumes it.

## Direction

A professional solver **workbench**, not a document page:

- Full-width app shell; sticky top navbar; dense-but-calm data UI.
- Near-black **blue-gray** surfaces with hairline borders (no heavy shadows, no MD3 look).
- One brand accent (emerald) + a vivid **action color system** (raise=red, call/check=green,
  fold=blue) used consistently in every bar, strip, button, and matrix.
- Tabular numerals everywhere numbers appear. Hover states + tooltips on all data rows.
- Typeface: **Inter** for UI, **JetBrains Mono** for numbers/cards/hands.

## Tokens (defined ONLY in `web/src/index.css` — consume, never redefine)

```
--surface-0 #0b0e15   page background
--surface-1 #10141d   panels / topbar
--surface-2 #151a26   nested blocks, inputs
--surface-3 #1c2331   hover / highest
--line      #222939   hairline border      --line-strong #2e3749
--text      #e9edf5   --text-dim #98a3b8   --text-faint #66718a
--brand     #22c993   --brand-hi #62e0b5   --on-brand #062018
--info      #5c9dff   --gold #f2c14b       --danger #ef6a6a
--r-sm 6px  --r-md 10px  --r-lg 14px  --r-full 999px
--sans Inter…   --mono "JetBrains Mono"…
--shadow-1  0 1px 2px rgba(0,0,0,.4)
--shadow-pop 0 12px 32px rgba(0,0,0,.5)
--felt      #17251f   (trainer table felt)  --felt-line #2c4237
```

Legacy aliases (`--bg --panel --panel-2 --border --muted --accent --accent-2 --danger`) are
mapped onto the tokens above, plus `--md-*` compatibility aliases so unmigrated rules stay
coherent — but new/edited CSS must use the new token names.

Suit colors (4-color deck): `--suit-c #35c98f  --suit-d #4f9df7  --suit-h #f0655f
--suit-s #e9edf5`; `.deck-2color` overrides to red/white.

## Action colors (data-level, in `web/src/lib/ranges.ts` — already updated by foundation)

```
raise  #ef6a5e   fourbet #de5245   allin #c03a2f
call   #53b56f   check   #53b56f   fold  #5b8fd9
pat    #22c993   draw1   #4f8ff7   draw2 #f0b13f   draw3 #c95f80
```

Text ON these fills: `#0b0f16` at weight 700 (never white).

## Shell (owned by foundation — surface agents MUST NOT edit these files)

- `App.tsx`, `App.css`, `index.css`, `index.html`, `lib/ranges.ts`, `lib/cards.ts`.
- Sticky 56px topbar: brand • primary nav (Heads-Up / Multiway / Snow / Triple Draw as
  underline tabs with 10px sublabels) • deck toggle right.
- Content in `.page` wrapper: `max-width: 1720px`, 24px gutters.
- Hash deep-links: `#/hu/<tab>`, `#/multiway`, `#/snow`, `#/triple` (used by screenshot verify).

## Shared primitives (in `App.css`, already restyled — reuse, don't fork)

`.panel` `.panel h2` `.seg-toggle(.small)` `.chip(.on/.ghost)` `.controls/.control`
`.tabs/.tab` `.badges/.badge` (stat tiles) `.bar/.seg` (26px freq bar) `.rows/.range-row`
`.row-label` `.legend/.legend-item/.swatch` `.hand-input` `.select` `.breadcrumb/.bc-*`
`.bet-sizing/.bs-*` `kbd` `.muted/.small/.center/.warn/.loading/.error/.empty-note`
`.divider` `.quiz-panel` `.td-head` `.good/.meh`.

## Surface files & ownership (each agent owns exactly one line)

| Surface CSS (seeded w/ legacy rules → rewrite) | Components owned |
|---|---|
| `src/components/solutions.css` | RangeChart, RangeStrip, HandLookup, DrawStrategy, EquityPanel |
| `src/components/multiway.css`  | SixMaxView, HumcView |
| `src/components/walker.css`    | FullHandWalker, TripleDrawView |
| `src/components/trainer.css`   | Quiz, TableTrainer, TripleDrawTrainer |

## Quality bar per surface

**Solutions (HU browsing)** — GTO Wizard "Ranges" feel: population strip reads as one
figure with crisp 1px `--surface-0` gaps between segments; class rows hover to `--surface-2`
with visible caret affordance; expanded example hands as mono card chips with suit colors;
legend chips inline with % share; HandLookup as a clean right rail: input → verdict bar →
recommended draw; EquityPanel table as a heatmap (existing cell colors OK, restyle chrome).

**Multiway/Snow** — GTO Wizard "spot view": seat cards row with position, stack, action
mix; selected seat = brand inset ring; action rail boxes colored by action with big tabular
%; walk-mode action rows highlight chosen; snow grid = two panels + certification footnote.

**Walker/TD views** — street timeline as connected step chips (done=filled, live=brand ring);
strategy matrix rows hoverable; freq cells colored by action at 12% alpha fill + solid text;
terminal state as a centered card. TD street summaries = per-street panels with title rail.

**Trainers** — GTO Wizard "Practice" feel: oval table on `--felt` with `--felt-line` rail;
hero seat brand ring; card faces white-on-dark mono with suit colors, 2.5:3.5 ratio, slight
corner radius; action buttons = large pills filled with their action color (dark text),
hotkey `kbd` baked in; feedback strip: correct=brand, off=gold, wrong=danger; score HUD
top-right in mono. Frequencies hidden until answered (existing behavior — keep).

## Hard rules for surface agents

1. Touch ONLY your owned components + your one CSS file. Never `App.tsx`, `App.css`,
   `index.css`, `lib/*`, another surface's files.
2. Keep ALL logic, props, data flow, and behavior identical. Markup may gain wrappers /
   class renames / aria labels; no functional changes, no new deps.
3. Consume tokens; no new hex values except `color-mix(...)` derivations of tokens.
   (Exception: action colors arrive via props/constants from `ranges.ts` — use as given,
   e.g. `color-mix(in srgb, <actionColor> 14%, transparent)` for tinted fills.)
4. Numbers: `font-family: var(--mono); font-variant-numeric: tabular-nums;`.
5. Every interactive element: hover + focus-visible states; `title` tooltips where truncated.
6. Density: 12–13px data text, 8px spacing grid, panels 16–20px padding.
7. Responsive: keep existing breakpoints working (600px, 880–900px collapses).
8. When done: `cd web && npm run build` must pass with zero errors; fix anything you broke.
