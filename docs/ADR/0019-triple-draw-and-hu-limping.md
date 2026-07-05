# ADR-0019: HU open-limping + Triple Draw (2-7 / A-5 / Badugi)

**Status:** limping shipped (HU) · triple-draw in progress · **Date:** 2026-06-29

## Part A — HU open-limping (shipped)

ADR-0016 deferred limping because, without a post-draw street, the GTO of the
abstraction is degenerate (the nuts trap-limp everything to keep the field in).
The HU engine already has a post-draw betting round at ≥50bb, so limped pots there
**do** have a street to play.

**Implementation.** `tree_build` gains a Limp action at the opener root, gated to
`eff >= 50` (where a post-draw street exists). The limper completes to the big
blind; the BB then **checks** (→ limped pot → draw → post-draw betting) or
**iso-raises** (`iso_to`), after which the limper faces fold/call/3-bet
(`iso_3bet_to`) → jam. Sizes added to `BetSizes` (`iso_to=4.5`, `iso_3bet_to=13`).

**Validated non-degenerate** (cash 100bb, 0.013 mbb exploitability): the nuts
**open 100% / limp 0%** (no trap-limp), while marginal/speculative hands mix a
small limp (draw2_strong ~20%). 25bb offers no limp. This is the realistic
behavior ADR-0016 said required a post-draw engine.

**Export / web.** RFI carries the `limp` action; two "react to a limp" spots are
exported — `bb_vs_limp` (check / iso-raise) and `opener_vs_iso` (fold/call/3bet) —
present only at ≥50bb. The trainer/strategy UI surfaces them so users learn the
**best response to a limp** (the headline use-case: exploiting players who limp).

## Part B — Triple Draw (design)

Triple Draw (2-7 TD, A-5 TD, Badugi) is a new **multi-round** game: deal → bet →
draw1 → bet → draw2 → bet → draw3 → bet → showdown (4 betting rounds, 3 draws).
The current engine hardwires a single draw round (`NUM_DRAW_ACTIONS`, one
transition matrix `T[pre][action][post]`, two draw nodes), so this is an engine
change, not a toggle.

**Scope decision (per user):** HU only, full cash+MTT depth matrix, trainer-grade
only (skip/flag anything that doesn't converge). A multi-street post-draw trainer
walks all three draw rounds.

**Card model (multi-round).** Generalize the precompute to a per-round bucketing +
transition tensor:
- Round-1 buckets = the existing pre-buckets; transition `T1[pre][k] -> mid`.
- Rounds 2/3 redraw from a *mid* state: `T2[mid][k] -> mid`, `T3[mid][k] -> final`.
- Final equity = the existing showdown equity table over final buckets.
Using a single shared post-bucket taxonomy for `mid`/`final` keeps the tensors
square and lets rounds 2/3 reuse one transition matrix (`mid->mid`). One-time
precompute, cached per game like the single-draw model.

**Tree.** Repeat (betting-round, draw-round) three times before showdown. HU keeps
the capped raise ladder per betting round. Bucket dimensions switch pre→mid→final
as draws resolve (public draw counts, as today).

**Badugi caveat.** Badugi is a **4-card** game; the engine is 5-card. Options:
(1) a 4-card pipeline (deal 4, draw ≤4, `badugi_strength` already evaluates the
best ≤4-card badugi) — the faithful route; (2) approximate as 5-card "best-4
badugi" — non-standard, labeled. Decision pending feasibility of (1).

**Convergence gate (measured).** The full no-limit 3-draw tree (4 draw actions ×
both players × 3 rounds) is **~1.64M infosets** — at the documented wall
(ADR-0012) and not convergeable at feasible compute. Capping **later-street draws
to ≤2** (round 1 keeps all four) collapses the public-draw explosion ~16× to
**~122k infosets**, which **converges to 0.004 mbb at 80k iters** (0.020 mbb at
30k, ~93s). This `(r1=4, late=3)` abstraction is the production default
(`build_triple_draw_tree`); it is faithful (drawing 3 after the first draw is rare
and dominated) and trainer-grade. Reduced betting lattice (check/bet 0.75-pot,
fold/call; preflop open + 3-bet-jam) keeps the 4 betting rounds bounded.

**Status:** multi-round card model (`transition_post`) + HU triple-draw tree built
and convergence-validated for 2-7. Remaining: TD game registrations (2-7, A-5; and
Badugi — 4-card, needs handling), `solve-td` CLI + JSON export, the multi-street
trainer UI, and the full cash+MTT solve matrix. Solves run ~1.5–4 min/spot, so the
36-spot matrix is ~1–2 h of compute (must stay awake — laptop clamshell sleep
kills background solves).
