//! `deuce-abstract` — draw analysis and the 2-7 hand-class taxonomy.
//!
//! Two responsibilities:
//! - [`draw`]: exact enumeration of draw outcomes and a deterministic
//!   recommended-draw policy that the solver uses to advance draw nodes.
//! - [`taxonomy`]: the strategic [`HandClass`] used for both card abstraction in
//!   the solver and range display in the trainer.

pub mod draw;
pub mod equity;
pub mod taxonomy;

pub use draw::{
    default_benchmark, draw_distribution, for_each_combo, is_x_low_or_better, live_deck,
    recommended_draw, DrawDecision, DrawStats,
};
pub use equity::{equity_after_draw, equity_multiway, Equity, SplitMix64};
pub use taxonomy::{best_low_high, classify, classify_with_dead, HandClass};
