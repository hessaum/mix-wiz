//! Exact 2-7 (Deuce-to-Seven) lowball hand evaluation.
//!
//! In Deuce-to-Seven lowball the **lowest** poker hand wins:
//! - the ace is always **high** (worst card), so there is no `A-2-3-4-5` straight;
//! - straights and flushes **count against** you;
//! - the best possible hand is `7-5-4-3-2` (not all one suit), called "the wheel"
//!   or "number one".
//!
//! Hand strength is therefore the *inverse* of standard high poker. We compute a
//! [`LowballRank`] where **smaller is better** (a lower hand). The winner of a
//! showdown is the minimum rank; [`LowballRank::beats`] makes the direction
//! explicit.

use crate::card::Card;

/// Coarse hand category, ordered best (lowest) to worst (highest) for lowball.
///
/// The numeric value doubles as the high-order field of the packed rank, so the
/// discriminants are deliberately ordered and contiguous.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
#[repr(u8)]
pub enum Category {
    /// No pair, no straight, no flush. Best category.
    HighCard = 0,
    OnePair = 1,
    TwoPair = 2,
    ThreeOfAKind = 3,
    Straight = 4,
    Flush = 5,
    FullHouse = 6,
    FourOfAKind = 7,
    /// Highest straight flush is the worst possible hand.
    StraightFlush = 8,
}

impl Category {
    pub fn name(self) -> &'static str {
        match self {
            Category::HighCard => "high card",
            Category::OnePair => "one pair",
            Category::TwoPair => "two pair",
            Category::ThreeOfAKind => "three of a kind",
            Category::Straight => "straight",
            Category::Flush => "flush",
            Category::FullHouse => "full house",
            Category::FourOfAKind => "four of a kind",
            Category::StraightFlush => "straight flush",
        }
    }

    fn from_code(code: u8) -> Category {
        match code {
            0 => Category::HighCard,
            1 => Category::OnePair,
            2 => Category::TwoPair,
            3 => Category::ThreeOfAKind,
            4 => Category::Straight,
            5 => Category::Flush,
            6 => Category::FullHouse,
            7 => Category::FourOfAKind,
            8 => Category::StraightFlush,
            _ => unreachable!("bad category code {code}"),
        }
    }
}

/// A packed, comparable 2-7 hand rank. **Smaller is a better (lower) hand.**
///
/// Layout (high to low): 4 bits category, then five 4-bit rank nibbles holding
/// the high-poker tiebreak ranks (priority order), padded with zero. Because the
/// ace value is `14 < 16`, each rank fits in a nibble, and ascending integer
/// comparison reproduces the lowball ordering exactly.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct LowballRank(u32);

impl LowballRank {
    /// Returns `true` if `self` is a strictly better (lower) hand than `other`.
    #[inline]
    pub fn beats(self, other: LowballRank) -> bool {
        self.0 < other.0
    }

    /// The raw packed code (only meaningful for comparison / hashing).
    #[inline]
    pub fn code(self) -> u32 {
        self.0
    }

    /// The hand category.
    #[inline]
    pub fn category(self) -> Category {
        Category::from_code((self.0 >> 20) as u8 & 0xF)
    }

    /// The five tiebreak rank nibbles, high priority first (zero padded).
    pub fn tiebreaks(self) -> [u8; 5] {
        [
            ((self.0 >> 16) & 0xF) as u8,
            ((self.0 >> 12) & 0xF) as u8,
            ((self.0 >> 8) & 0xF) as u8,
            ((self.0 >> 4) & 0xF) as u8,
            (self.0 & 0xF) as u8,
        ]
    }
}

impl std::fmt::Debug for LowballRank {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}({:?})", self.category().name(), self.tiebreaks())
    }
}

#[inline]
fn pack(cat: Category, tb: [u8; 5]) -> LowballRank {
    debug_assert!(tb.iter().all(|&r| r <= 0xF));
    let code = ((cat as u32) << 20)
        | ((tb[0] as u32) << 16)
        | ((tb[1] as u32) << 12)
        | ((tb[2] as u32) << 8)
        | ((tb[3] as u32) << 4)
        | (tb[4] as u32);
    LowballRank(code)
}

/// Evaluate exactly five cards, returning their 2-7 lowball rank.
///
/// # Panics
/// Panics (in debug) if the five cards are not distinct.
pub fn eval5(cards: [Card; 5]) -> LowballRank {
    debug_assert!(distinct(&cards), "eval5 requires distinct cards: {cards:?}");

    // Ranks sorted descending; suits for the flush check.
    let mut ranks = [
        cards[0].rank(),
        cards[1].rank(),
        cards[2].rank(),
        cards[3].rank(),
        cards[4].rank(),
    ];
    ranks.sort_unstable_by(|a, b| b.cmp(a));

    let is_flush = cards.iter().all(|c| c.suit() == cards[0].suit());

    // Rank multiplicities (counts) keyed by rank value 2..=14.
    let mut counts = [0u8; 15];
    for &r in &ranks {
        counts[r as usize] += 1;
    }

    // Build (count, rank) groups sorted by count desc, then rank desc.
    // This yields the high-poker priority order used as tiebreaks.
    let mut groups: Vec<(u8, u8)> = Vec::with_capacity(5);
    for rank in (2u8..=14).rev() {
        let c = counts[rank as usize];
        if c > 0 {
            groups.push((c, rank));
        }
    }
    groups.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));

    let pattern: Vec<u8> = groups.iter().map(|g| g.0).collect();

    // Distinct-rank hands may be straights / flushes.
    let is_straight = groups.len() == 5 && (ranks[0] - ranks[4] == 4);

    let (cat, tb_ranks): (Category, Vec<u8>) = match pattern.as_slice() {
        [1, 1, 1, 1, 1] => match (is_straight, is_flush) {
            (true, true) => (Category::StraightFlush, vec![ranks[0]]),
            (false, true) => (Category::Flush, ranks.to_vec()),
            (true, false) => (Category::Straight, vec![ranks[0]]),
            (false, false) => (Category::HighCard, ranks.to_vec()),
        },
        [2, 1, 1, 1] => (Category::OnePair, groups.iter().map(|g| g.1).collect()),
        [2, 2, 1] => (Category::TwoPair, groups.iter().map(|g| g.1).collect()),
        [3, 1, 1] => (Category::ThreeOfAKind, groups.iter().map(|g| g.1).collect()),
        [3, 2] => (Category::FullHouse, groups.iter().map(|g| g.1).collect()),
        [4, 1] => (Category::FourOfAKind, groups.iter().map(|g| g.1).collect()),
        other => unreachable!("impossible 5-card pattern {other:?}"),
    };

    let mut tb = [0u8; 5];
    for (i, r) in tb_ranks.into_iter().enumerate() {
        tb[i] = r;
    }
    pack(cat, tb)
}

/// Convenience wrapper for a 5-card slice.
///
/// # Panics
/// Panics if the slice length is not 5.
pub fn eval_slice(cards: &[Card]) -> LowballRank {
    assert_eq!(cards.len(), 5, "2-7 hands are exactly five cards");
    eval5([cards[0], cards[1], cards[2], cards[3], cards[4]])
}

fn distinct(cards: &[Card; 5]) -> bool {
    for i in 0..5 {
        for j in (i + 1)..5 {
            if cards[i] == cards[j] {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::card::parse_cards;

    fn rank(s: &str) -> LowballRank {
        eval_slice(&parse_cards(s).unwrap())
    }

    fn cat(s: &str) -> Category {
        rank(s).category()
    }

    #[test]
    fn categories_detected() {
        assert_eq!(cat("7s 5d 4c 3h 2s"), Category::HighCard); // the wheel
        assert_eq!(cat("As 5d 4c 3h 2s"), Category::HighCard); // A-2-3-4-5 is NOT a straight
        assert_eq!(cat("2s 2d 4c 3h 7s"), Category::OnePair);
        assert_eq!(cat("2s 2d 4c 4h 7s"), Category::TwoPair);
        assert_eq!(cat("2s 2d 2c 4h 7s"), Category::ThreeOfAKind);
        assert_eq!(cat("3s 4d 5c 6h 7s"), Category::Straight);
        assert_eq!(cat("2s 3s 4s 5s 7s"), Category::Flush);
        assert_eq!(cat("2s 2d 2c 4h 4s"), Category::FullHouse);
        assert_eq!(cat("2s 2d 2c 2h 7s"), Category::FourOfAKind);
        assert_eq!(cat("3s 4s 5s 6s 7s"), Category::StraightFlush);
        assert_eq!(cat("Ts Js Qs Ks As"), Category::StraightFlush); // royal = worst
    }

    #[test]
    fn ace_is_high_no_low_straight() {
        // A-2-3-4-5 is a high-card hand whose top card is the ace.
        let wheel_ace = rank("As 5d 4c 3h 2s");
        assert_eq!(wheel_ace.category(), Category::HighCard);
        assert_eq!(wheel_ace.tiebreaks(), [14, 5, 4, 3, 2]);
        // 10-J-Q-K-A IS a straight (ace high).
        assert_eq!(cat("Ts Jd Qc Kh As"), Category::Straight);
    }

    #[test]
    fn the_nuts_is_seven_five_four_three_deuce() {
        let nuts = rank("7s 5d 4c 3h 2s");
        // Beats the "number two" hand 7-6-4-3-2.
        assert!(nuts.beats(rank("7s 6d 4c 3h 2s")));
        // Beats an 8-low.
        assert!(nuts.beats(rank("8s 5d 4c 3h 2s")));
    }

    #[test]
    fn lowball_category_direction() {
        // high card < pair < two pair < trips < straight < flush < full house
        //   < quads < straight flush  (smaller = better)
        let high = rank("7s 5d 4c 3h 2s");
        let pair = rank("2s 2d 4c 3h 7s");
        let two_pair = rank("2s 2d 4c 4h 7s");
        let trips = rank("2s 2d 2c 4h 7s");
        let straight = rank("3s 4d 5c 6h 7s");
        let flush = rank("2s 3s 4s 5s 7s");
        let boat = rank("2s 2d 2c 4h 4s");
        let quads = rank("2s 2d 2c 2h 7s");
        let sf = rank("3s 4s 5s 6s 7s");

        assert!(high.beats(pair));
        assert!(pair.beats(two_pair));
        assert!(two_pair.beats(trips));
        assert!(trips.beats(straight));
        assert!(straight.beats(flush));
        assert!(flush.beats(boat));
        assert!(boat.beats(quads));
        assert!(quads.beats(sf));
    }

    #[test]
    fn lower_cards_win_within_category() {
        // Lower pair is better.
        assert!(rank("2s 2d 9c 8h 7s").beats(rank("3s 3d 9c 8h 7s")));
        // Same pair, lower kicker is better.
        assert!(rank("2s 2d 8c 5h 4s").beats(rank("2s 2d 9c 5h 4s")));
        // 8-low beats 9-low.
        assert!(rank("8s 6d 4c 3h 2s").beats(rank("9s 6d 4c 3h 2s")));
        // Smooth 8 (8-5) beats rough 8 (8-7).
        assert!(rank("8s 5d 4c 3h 2s").beats(rank("8s 7d 4c 3h 2s")));
    }

    #[test]
    fn flush_is_worse_than_its_offsuit_twin() {
        let offsuit = rank("2c 3d 4h 5s 7c");
        let flush = rank("2s 3s 4s 5s 7s");
        assert!(offsuit.beats(flush));
        // identical rank multiset, only the flush differs
        assert_eq!(offsuit.tiebreaks(), [7, 5, 4, 3, 2]);
    }

    #[test]
    fn lowest_straight_is_six_high() {
        assert_eq!(cat("2s 3d 4c 5h 6s"), Category::Straight);
        // a 6-high straight beats a 7-high straight (lower is better)
        assert!(rank("2s 3d 4c 5h 6s").beats(rank("3s 4d 5c 6h 7s")));
    }
}
