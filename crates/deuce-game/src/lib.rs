//! `deuce-game` — card abstraction, equity table, transition matrix, and the
//! betting-tree definitions consumed by the CFR solver.
//!
//! All heavy card math (equity table, transition matrix) is a one-time precompute
//! that happens *outside* the solver hot loop; the solver only does array lookups.

pub mod abstraction;
pub mod analysis;
pub mod config;
pub mod equity_table;
pub mod game;
pub mod games;
pub mod precompute;
pub mod tree;
pub mod tree_build;
pub mod triple_draw;
pub mod triple_draw_limit;

pub use abstraction::{
    classify_refined, post_bucket, post_bucket_of, PostBucket, PreBucket,
};
pub use config::{
    recommended_big_iso_for, recommended_limp_for, recommended_open_to, recommended_open_to_for, recommended_sizes_for, recommended_sizes_with_open, BetSizes, Format, Spot, TreeConfig, TreeProfile,
    CASH_DEPTHS, MTT_DEPTHS,
};
pub use equity_table::{EquityTable, NUM_POST};
pub use precompute::{
    all_hands, CardModel, DrawAction, TransitionMatrix, ABSTRACTION_VERSION, NUM_DRAW_ACTIONS,
    NUM_PRE,
};
pub use analysis::{equity_research, equity_research_for, EquityResearch};
pub use game::{
    build_card_model, favored_draw, lowest_distinct_base, single_winner_equity, Game,
};
pub use games::{Archie, Badugi, FiveHigh, FiveLow, SevenLow, SplitDraw};
pub use games::badugi::build_badugi_model;
pub use tree::{Matrix, Node, NodeBody, NodeId, Tree, TreeArena};
pub use tree_build::{build_tree, build_tree_with, opener_vs_3bet_label, opener_vs_iso_label};
pub use triple_draw_limit::build_triple_draw_limit;
pub use triple_draw::build_triple_draw_tree;
