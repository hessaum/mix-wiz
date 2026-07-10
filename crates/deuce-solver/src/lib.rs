//! `deuce-solver` — deterministic vector CFR+ engine over a `deuce-game` tree.
//!
//! The engine is poker-agnostic: it solves any [`deuce_game::tree::Tree`]. It is
//! validated on toy trees with hand-computed equilibria (see `tests/toy.rs`)
//! before being trusted on the real 2-7 game.

pub mod cfr;

pub use cfr::{action_values, exploitability_of, solve, Cfr, NodeActionEv, NodeReach, Solution};
