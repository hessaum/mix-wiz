//! Concrete [`Game`](crate::game::Game) implementations for each variant.
//!
//! The 2-7 variant keeps its original dedicated path (`abstraction` +
//! `precompute`) so its cached model and committed range data stay byte-stable.
//! New variants implement the `Game` trait and use the generic
//! [`build_card_model`](crate::game::build_card_model) path.

pub mod a5;
pub mod high;
pub mod split;

pub use a5::FiveLow;
pub use high::FiveHigh;
pub use split::SplitDraw;
