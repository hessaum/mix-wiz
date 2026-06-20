# ADR-0001: Overall architecture

**Status:** accepted · **Date:** 2026-06-21

## Context

We are building a Game-Theory-Optimal solver and trainer for **2-7 Single Draw**
(Deuce-to-Seven, Kansas City Lowball), covering Cash (200/150/100/50/25 bb) and MTT
(100/75/50/40/30/20/10 bb) for opening, 3-bet, and 3-bet-call ranges. Decisions fixed
with the user: real CFR solver, full-ring positional structure, Rust core, web-app trainer.

## Decision

A Cargo workspace of focused crates plus a separate web app:

- `deuce-eval` — card model + exact 2-7 evaluator (the correctness bedrock).
- `deuce-abstract` — optimal-discard / draw analysis + the hand-class taxonomy shared by
  solver and UI (there is no 13x13 grid in draw poker).
- `deuce-game` — configurable positional game tree (blinds, antes, stacks, bet sizing;
  pre-draw bet -> draw -> post-draw bet -> showdown).
- `deuce-solver` — CFR+ / external-sampling MCCFR over the abstracted tree.
- `deuce-cli` — batch solve harness + range export to JSON + spot inspection.
- `web/` — Vite + React + TS trainer that reads precomputed range JSON.

The web app consumes **precomputed** CFR output so it is instant; solving is an offline
batch job.

## Honest scope

True multiway GTO for full-ring 2-7 is not computable to real equilibrium on a
workstation. We implement the genuine CFR algorithm over a **carefully abstracted** game,
which is the state of the art (matching how commercial multiway solvers operate). We will
**report convergence / exploitability** so solution quality is transparent rather than
overstated.

## Consequences

- Crates are independently testable; the evaluator is validated before anything depends on it.
- The hand-class taxonomy is a shared contract between solver and UI; it lives in one place.
- Abstraction quality, not algorithm correctness, is the main lever on fidelity.
