# 2-7 Single Draw GTO Solver + Trainer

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

- [x] Phase 0 — workspace scaffold + toolchain
- [x] Phase 1 — exact 2-7 evaluator (16 tests, exhaustive validation)
- [ ] Phase 2 — abstraction + hand taxonomy
- [ ] Phase 3 — game tree
- [ ] Phase 4 — CFR solver
- [ ] Phase 5 — batch solve + range export
- [ ] Phase 6 — web trainer
- [ ] Phase 7 — tests, docs, polish
