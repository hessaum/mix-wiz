# Mix Wiz

Draw poker GTO solver and trainer (live at https://mixwiz.app).

## 2-7 Single Draw GTO Solver + Trainer

A Game-Theory-Optimal solver and web trainer for **2-7 Single Draw** (Deuce-to-Seven /
Kansas City Lowball), covering Cash and MTT play across many stack depths.

> **Scope honesty:** true multiway GTO for full-ring 2-7 is not computable to exact
> equilibrium on a workstation. This project runs the genuine CFR algorithm (CFR+ /
> external-sampling MCCFR) over a carefully abstracted game — the state of the art for
> multiway — and **reports convergence** so solution quality is transparent. See
> `docs/methodology.md`.

## Layout

| Crate / dir      | Purpose                                                              |
|------------------|---------------------------------------------------------------------|
| `crates/deuce-eval`     | Card model + exact 2-7 evaluator (exhaustively validated)     |
| `crates/deuce-abstract` | Optimal-discard / draw analysis + hand-class taxonomy        |
| `crates/deuce-game`     | Positional game tree (blinds, antes, stacks, bet sizing)     |
| `crates/deuce-solver`   | CFR+ / MCCFR solver + exploitability                         |
| `crates/deuce-cli`      | Batch solve harness + range export (JSON) + spot inspection  |
| `ranges/`               | Precomputed solved-range JSON the web app reads              |
| `web/`                  | Vite + React + TS trainer                                    |
| `docs/`                 | ADR design log + methodology                                |

## Ranges covered

- **Cash:** 200 / 150 / 100 / 50 / 25 bb
- **MTT (antes):** 100 / 75 / 50 / 40 / 30 / 20 / 10 bb
- **Spots:** opening (RFI), 3-bet (vs open), 3-bet-call (open then face 3-bet)

## Build & test

```sh
cargo test --workspace --release   # full Rust suite (evaluator validated over all 2.6M hands)
```

## Status

- [x] Exact 2-7 evaluator (exhaustively validated over all 2.6M hands)
- [x] Card abstraction (13 pre-draw / 10 post-draw buckets) + exact equity table
- [x] Draw model with a strategic `{pat, draw1, draw2, draw3}` decision + exact transition matrix
- [x] Deterministic vector CFR+ heads-up solver (validated on toy trees)
- [x] Batch solve + JSON export (all 12 cash/MTT depths, < 0.1 mbb exploitability)
- [x] Draw 1/2/3 solutions per depth (OOP + IP)
- [x] Equity research: hero class vs K=1..3 opponents on each draw count (heads-up → 4-handed)
- [x] 6-max preflop MCCFR engine (all preflop action permutations; strong approximation)
- [x] Web trainer (Strategy / Draw solution / Equity / Trainer tabs)

### Game variants (all solved across the full depth set)
Behind a single `Game` trait; pick from the web selector:
- **2-7 Single Draw** (original, exhaustively-validated evaluator)
- **A-5 Single Draw** (ace-low; no straight/flush penalty)
- **5-Card High Draw** (standard ranking; royal nuts)
- **Badeucy** (2-7 low / badugi split pot)
- **Badacey** (A-5 low / badugi split pot)
- **Archie 66** (six-or-better low / pair-of-66+ high split pot, with qualifier roll-over)

Every exported heads-up spot carries its own ε certificate in the JSON (`exploitability_mbb`,
abstract-game NashConv/2 of the raw average mix): across the shipped suite most spots are
≤0.02 mbb, worst case 0.07 mbb (deep-stack spots at the fixed iteration budget). Split-pot games
use a coarser joint abstraction (see `docs/ADR/0006-variant-suite.md`). Badeucy/Badacey factorize into two independent
half-tables; Archie's qualifier roll-over does **not** factorize, so its heads-up equity table is
built exactly over the ≤7462 `high_strength` outcome classes (`docs/ADR/0018-archie-66-split-variant.md`).

### Planned / not yet done
- Equity-vs-draws research + 6-max for the non-2-7 variants (currently 2-7 only)

See `docs/methodology.md` for exactness vs approximation, and `docs/ADR/` for the design log.

## CLI

```sh
cargo run -p deuce-cli --release -- build-model          # one-time card-model precompute (cached)
cargo run -p deuce-cli --release -- solve-all 60000      # solve all spots -> ranges/*.json + equity_research.json
cargo run -p deuce-cli --release -- inspect cash 100     # print a spot to the terminal
cargo run -p deuce-sixmax --release --example six        # 6-max preflop sanity solve
```
