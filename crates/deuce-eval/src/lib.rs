//! `deuce-eval` — card model and exact 2-7 (Deuce-to-Seven) lowball evaluation.
//!
//! This crate is the correctness bedrock for the solver. Its evaluator is
//! validated exhaustively over all 2,598,960 distinct five-card hands (see
//! `tests/exhaustive.rs`): both the number of distinct hand-strength classes
//! and the combination counts in every category are asserted against the known
//! combinatorics of 2-7 lowball.

pub mod card;
pub mod eval;
pub mod variants;

pub use card::{parse_cards, rank_char, suit_char, Card, DECK_SIZE, NUM_RANKS, NUM_SUITS};
pub use eval::{eval5, eval_slice, rank_classes, Category, LowballRank};
pub use variants::{
    a5_low_strength, archie_award, archie_high_qualifies, archie_low_qualifies, badugi_size,
    badugi_strength, deuce_low_strength, high_strength,
};
