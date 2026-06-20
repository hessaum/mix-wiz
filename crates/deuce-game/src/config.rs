//! Game configuration: formats, stack depths, blinds/antes, and the bet-size
//! action abstraction. All amounts are in big blinds.

use serde::{Deserialize, Serialize};

/// Cash or tournament (the latter adds a big-blind ante as dead money).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
pub enum Format {
    Cash,
    Mtt,
}

impl Format {
    pub fn slug(self) -> &'static str {
        match self {
            Format::Cash => "cash",
            Format::Mtt => "mtt",
        }
    }
}

/// Cash effective stack depths (bb).
pub const CASH_DEPTHS: [u32; 5] = [200, 150, 100, 50, 25];
/// MTT effective stack depths (bb).
pub const MTT_DEPTHS: [u32; 7] = [100, 75, 50, 40, 30, 20, 10];

pub const SMALL_BLIND: f64 = 0.5;
pub const BIG_BLIND: f64 = 1.0;
/// Big-blind ante size used in MTT trees.
pub const BB_ANTE: f64 = 1.0;

/// A single solve configuration: a two-player Opener(LP)-vs-BB spot at one depth.
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
pub struct Spot {
    pub format: Format,
    pub depth_bb: f64,
}

impl Spot {
    pub fn new(format: Format, depth_bb: u32) -> Spot {
        Spot {
            format,
            depth_bb: depth_bb as f64,
        }
    }

    /// Dead money already in the pot from folded players / antes (bb).
    /// The folded small blind always contributes 0.5; MTT adds the BB ante.
    pub fn dead_money(self) -> f64 {
        match self.format {
            Format::Cash => SMALL_BLIND,
            Format::Mtt => SMALL_BLIND + BB_ANTE,
        }
    }

    /// The big blind's mandatory posted amount (the live blind only; the ante is
    /// counted in `dead_money`).
    pub fn bb_post(self) -> f64 {
        BIG_BLIND
    }

    /// Whether this depth uses a real post-draw betting round (>=50bb) or the
    /// degraded check-down equity leaf (<=40bb), per ADR-0004.
    pub fn has_post_draw_betting(self) -> bool {
        self.depth_bb >= 50.0
    }

    /// All spots for a format, deepest first.
    pub fn all_for(format: Format) -> Vec<Spot> {
        let depths: &[u32] = match format {
            Format::Cash => &CASH_DEPTHS,
            Format::Mtt => &MTT_DEPTHS,
        };
        depths.iter().map(|&d| Spot::new(format, d)).collect()
    }
}

/// Pre-draw bet-size lattice (raise "to" amounts in bb). Capped to all-in by the
/// tree builder when they exceed the effective stack.
#[derive(Clone, Copy, Debug)]
pub struct BetSizes {
    pub open_to: f64,
    pub three_bet_to: f64,
    pub four_bet_to: f64,
    // 5-bet is always all-in (jam).
    /// Post-draw bet as a fraction of the current pot.
    pub post_draw_bet_frac: f64,
}

impl BetSizes {
    /// The v1 action abstraction. Sizes are standard 2-7 single-draw openings;
    /// short stacks naturally collapse to jams via all-in capping.
    pub fn for_spot(_spot: Spot) -> BetSizes {
        BetSizes {
            open_to: 2.5,
            three_bet_to: 8.5,
            four_bet_to: 19.0,
            post_draw_bet_frac: 0.75,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dead_money_accounts_for_antes() {
        assert_eq!(Spot::new(Format::Cash, 100).dead_money(), 0.5);
        assert_eq!(Spot::new(Format::Mtt, 100).dead_money(), 1.5);
    }

    #[test]
    fn post_draw_betting_depth_gate() {
        assert!(Spot::new(Format::Cash, 100).has_post_draw_betting());
        assert!(Spot::new(Format::Cash, 50).has_post_draw_betting());
        assert!(!Spot::new(Format::Cash, 25).has_post_draw_betting());
        assert!(!Spot::new(Format::Mtt, 30).has_post_draw_betting());
    }

    #[test]
    fn spot_lists() {
        assert_eq!(Spot::all_for(Format::Cash).len(), 5);
        assert_eq!(Spot::all_for(Format::Mtt).len(), 7);
    }
}
