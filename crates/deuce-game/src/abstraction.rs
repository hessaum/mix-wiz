//! Card abstraction for the solver.
//!
//! Two layered bucketings:
//! - [`PreBucket`] (13): the *solve* granularity before the draw. It refines the
//!   11 public [`HandClass`]es by splitting the smooth/rough axis on pat 8s and 9s,
//!   which is strategically decisive. Aggregated back to [`HandClass`] for display.
//! - [`PostBucket`] (10): made-strength bins after the draw, used to key the
//!   equity table and the post-draw info-sets.

use deuce_abstract::{classify, HandClass};
use deuce_eval::{eval5, Card, Category, LowballRank};
use serde::{Deserialize, Serialize};

/// Pre-draw solve bucket (13 classes). Ordered best to worst.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
pub enum PreBucket {
    Pat7,
    Pat8Smooth,
    Pat8Rough,
    Pat9Smooth,
    Pat9Rough,
    PatTen,
    Draw1To7,
    Draw1To8,
    Draw1To9,
    Draw1Rough,
    Draw2Strong,
    Draw2Weak,
    Draw3Plus,
}

impl PreBucket {
    pub const ALL: [PreBucket; 13] = [
        PreBucket::Pat7,
        PreBucket::Pat8Smooth,
        PreBucket::Pat8Rough,
        PreBucket::Pat9Smooth,
        PreBucket::Pat9Rough,
        PreBucket::PatTen,
        PreBucket::Draw1To7,
        PreBucket::Draw1To8,
        PreBucket::Draw1To9,
        PreBucket::Draw1Rough,
        PreBucket::Draw2Strong,
        PreBucket::Draw2Weak,
        PreBucket::Draw3Plus,
    ];

    pub fn index(self) -> usize {
        Self::ALL.iter().position(|&b| b == self).unwrap()
    }

    pub fn from_index(i: usize) -> PreBucket {
        Self::ALL[i]
    }

    /// Aggregate to the public display class.
    pub fn display_class(self) -> HandClass {
        match self {
            PreBucket::Pat7 => HandClass::Pat7,
            PreBucket::Pat8Smooth | PreBucket::Pat8Rough => HandClass::Pat8,
            PreBucket::Pat9Smooth | PreBucket::Pat9Rough => HandClass::Pat9,
            PreBucket::PatTen => HandClass::PatTen,
            PreBucket::Draw1To7 => HandClass::Draw1To7,
            PreBucket::Draw1To8 => HandClass::Draw1To8,
            PreBucket::Draw1To9 => HandClass::Draw1To9,
            PreBucket::Draw1Rough => HandClass::Draw1Rough,
            PreBucket::Draw2Strong => HandClass::Draw2Strong,
            PreBucket::Draw2Weak => HandClass::Draw2Weak,
            PreBucket::Draw3Plus => HandClass::Draw3Plus,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            PreBucket::Pat7 => "Pat 7",
            PreBucket::Pat8Smooth => "Pat 8 (smooth)",
            PreBucket::Pat8Rough => "Pat 8 (rough, 8-7)",
            PreBucket::Pat9Smooth => "Pat 9 (smooth)",
            PreBucket::Pat9Rough => "Pat 9 (rough, 9-8)",
            PreBucket::PatTen => "Pat 10",
            PreBucket::Draw1To7 => "1-card draw to 7",
            PreBucket::Draw1To8 => "1-card draw to 8",
            PreBucket::Draw1To9 => "1-card draw to 9",
            PreBucket::Draw1Rough => "1-card draw to 10",
            PreBucket::Draw2Strong => "2-card draw (7/8)",
            PreBucket::Draw2Weak => "2-card draw (9/10)",
            PreBucket::Draw3Plus => "trash / 3+ draw",
        }
    }
}

const NUM_RANKS_PER_HAND: usize = 5;

/// The number of distinct ranks among the holding's *second*-highest position.
/// For a made low, returns the tiebreak ranks (descending). Helper for smoothness.
fn made_low_tiebreaks(holding: [Card; 5]) -> [u8; NUM_RANKS_PER_HAND] {
    eval5(holding).tiebreaks()
}

/// Classify a holding into its pre-draw solve bucket.
pub fn classify_refined(holding: [Card; 5]) -> PreBucket {
    match classify(holding) {
        HandClass::Pat7 => PreBucket::Pat7,
        HandClass::Pat8 => {
            // rough iff it contains a 7 (second-highest card == 7).
            if made_low_tiebreaks(holding)[1] == 7 {
                PreBucket::Pat8Rough
            } else {
                PreBucket::Pat8Smooth
            }
        }
        HandClass::Pat9 => {
            // rough iff second-highest card == 8 (a 9-8 low).
            if made_low_tiebreaks(holding)[1] == 8 {
                PreBucket::Pat9Rough
            } else {
                PreBucket::Pat9Smooth
            }
        }
        HandClass::PatTen => PreBucket::PatTen,
        HandClass::Draw1To7 => PreBucket::Draw1To7,
        HandClass::Draw1To8 => PreBucket::Draw1To8,
        HandClass::Draw1To9 => PreBucket::Draw1To9,
        HandClass::Draw1Rough => PreBucket::Draw1Rough,
        HandClass::Draw2Strong => PreBucket::Draw2Strong,
        HandClass::Draw2Weak => PreBucket::Draw2Weak,
        HandClass::Draw3Plus => PreBucket::Draw3Plus,
    }
}

/// Post-draw made-strength bucket (10 bins). Ordered best to worst.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
pub enum PostBucket {
    /// The nut hand 7-5-4-3-2.
    Wheel,
    /// Any other 7-low.
    Seven,
    /// Smooth 8-low (no 7).
    EightSmooth,
    /// Rough 8-low (8-7).
    EightRough,
    /// Any 9-low.
    Nine,
    /// Any 10-low.
    Ten,
    /// Jack-high no-pair "low".
    JackHigh,
    /// Queen/King/Ace-high no-pair "low".
    QueenPlusHigh,
    /// Exactly one pair.
    Paired,
    /// Two pair or worse (trips, straight, flush, full house, quads, straight flush).
    WorseOrBusted,
}

impl PostBucket {
    pub const ALL: [PostBucket; 10] = [
        PostBucket::Wheel,
        PostBucket::Seven,
        PostBucket::EightSmooth,
        PostBucket::EightRough,
        PostBucket::Nine,
        PostBucket::Ten,
        PostBucket::JackHigh,
        PostBucket::QueenPlusHigh,
        PostBucket::Paired,
        PostBucket::WorseOrBusted,
    ];

    pub fn index(self) -> usize {
        Self::ALL.iter().position(|&b| b == self).unwrap()
    }

    pub fn from_index(i: usize) -> PostBucket {
        Self::ALL[i]
    }

    pub fn label(self) -> &'static str {
        match self {
            PostBucket::Wheel => "wheel (7-5-4-3-2)",
            PostBucket::Seven => "7-low",
            PostBucket::EightSmooth => "smooth 8",
            PostBucket::EightRough => "rough 8 (8-7)",
            PostBucket::Nine => "9-low",
            PostBucket::Ten => "10-low",
            PostBucket::JackHigh => "jack-high",
            PostBucket::QueenPlusHigh => "queen+ high",
            PostBucket::Paired => "one pair",
            PostBucket::WorseOrBusted => "two pair or worse",
        }
    }
}

/// Map a made (final) hand's rank to its post-draw bucket.
pub fn post_bucket(rank: LowballRank) -> PostBucket {
    match rank.category() {
        Category::HighCard => {
            let tb = rank.tiebreaks();
            match tb[0] {
                7 => {
                    if tb == [7, 5, 4, 3, 2] {
                        PostBucket::Wheel
                    } else {
                        PostBucket::Seven
                    }
                }
                8 => {
                    if tb[1] == 7 {
                        PostBucket::EightRough
                    } else {
                        PostBucket::EightSmooth
                    }
                }
                9 => PostBucket::Nine,
                10 => PostBucket::Ten,
                11 => PostBucket::JackHigh,
                _ => PostBucket::QueenPlusHigh, // 12,13,14
            }
        }
        Category::OnePair => PostBucket::Paired,
        _ => PostBucket::WorseOrBusted,
    }
}

/// Convenience: post-bucket directly from five cards.
pub fn post_bucket_of(hand: [Card; 5]) -> PostBucket {
    post_bucket(eval5(hand))
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn hand(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    #[test]
    fn refined_pat_smoothness() {
        assert_eq!(classify_refined(hand("7s 5d 4c 3h 2s")), PreBucket::Pat7);
        assert_eq!(classify_refined(hand("8s 5d 4c 3h 2s")), PreBucket::Pat8Smooth);
        assert_eq!(classify_refined(hand("8s 7d 4c 3h 2s")), PreBucket::Pat8Rough);
        assert_eq!(classify_refined(hand("9s 6d 4c 3h 2s")), PreBucket::Pat9Smooth);
        assert_eq!(classify_refined(hand("9s 8d 4c 3h 2s")), PreBucket::Pat9Rough);
        assert_eq!(classify_refined(hand("Ts 6d 4c 3h 2s")), PreBucket::PatTen);
    }

    #[test]
    fn refined_aggregates_to_display() {
        assert_eq!(PreBucket::Pat8Smooth.display_class(), HandClass::Pat8);
        assert_eq!(PreBucket::Pat8Rough.display_class(), HandClass::Pat8);
        assert_eq!(PreBucket::Pat9Rough.display_class(), HandClass::Pat9);
        assert_eq!(PreBucket::Draw1To7.display_class(), HandClass::Draw1To7);
    }

    #[test]
    fn post_buckets_classify_known_hands() {
        assert_eq!(post_bucket_of(hand("7s 5d 4c 3h 2s")), PostBucket::Wheel);
        assert_eq!(post_bucket_of(hand("7s 6d 4c 3h 2s")), PostBucket::Seven);
        assert_eq!(post_bucket_of(hand("8s 5d 4c 3h 2s")), PostBucket::EightSmooth);
        assert_eq!(post_bucket_of(hand("8s 7d 4c 3h 2s")), PostBucket::EightRough);
        assert_eq!(post_bucket_of(hand("9s 7d 5c 4h 2s")), PostBucket::Nine);
        assert_eq!(post_bucket_of(hand("Ts 7d 5c 4h 2s")), PostBucket::Ten);
        assert_eq!(post_bucket_of(hand("Js 7d 5c 4h 2s")), PostBucket::JackHigh);
        assert_eq!(post_bucket_of(hand("Ks 7d 5c 4h 2s")), PostBucket::QueenPlusHigh);
        assert_eq!(post_bucket_of(hand("2s 2d 5c 4h 7s")), PostBucket::Paired);
        assert_eq!(post_bucket_of(hand("2s 2d 5c 5h 7s")), PostBucket::WorseOrBusted);
        assert_eq!(post_bucket_of(hand("3s 4d 5c 6h 7s")), PostBucket::WorseOrBusted); // straight
    }

    #[test]
    fn all_buckets_unique_indices() {
        for (i, b) in PreBucket::ALL.iter().enumerate() {
            assert_eq!(b.index(), i);
        }
        for (i, b) in PostBucket::ALL.iter().enumerate() {
            assert_eq!(b.index(), i);
        }
    }
}
