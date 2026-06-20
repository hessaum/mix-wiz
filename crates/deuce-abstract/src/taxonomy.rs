//! The 2-7 hand-class taxonomy.
//!
//! Draw poker has no 13x13 starting-hand grid, so we classify each five-card
//! holding into a *strategically meaningful* class describing what the hand is
//! and what it can become. This taxonomy is the shared contract between the CFR
//! solver (card abstraction / info-set bucketing) and the web trainer (range
//! display).
//!
//! Classification is by the hand's dominant identity:
//! - genuine made lows of 10-high or better are pat classes (`Pat7..PatTen`);
//! - everything else is classified by its best one- then two-card draw.

use crate::draw::{for_each_combo, live_deck};
use deuce_eval::{eval5, Card, Category};
use serde::{Deserialize, Serialize};

/// A strategic hand class, ordered best to worst.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
pub enum HandClass {
    /// Made 7-low (e.g. 7-5-4-3-2). Always stands pat.
    Pat7,
    /// Made 8-low. Stands pat.
    Pat8,
    /// Made 9-low. Marginal pat; often stands heads-up.
    Pat9,
    /// Made 10-low. Marginal; usually breaks to a draw vs strength.
    PatTen,
    /// One-card draw whose best completion is a 7-low (premium draw).
    Draw1To7,
    /// One-card draw whose best completion is an 8-low.
    Draw1To8,
    /// One-card draw whose best completion is a 9-low.
    Draw1To9,
    /// One-card draw whose best completion is only a 10-low.
    Draw1Rough,
    /// Two-card draw to a 7- or 8-low.
    Draw2Strong,
    /// Two-card draw to a 9- or 10-low.
    Draw2Weak,
    /// Needs three or more cards, or makes only a jack-high-or-worse "low". Junk.
    Draw3Plus,
}

impl HandClass {
    /// All classes in display order (best first).
    pub const ALL: [HandClass; 11] = [
        HandClass::Pat7,
        HandClass::Pat8,
        HandClass::Pat9,
        HandClass::PatTen,
        HandClass::Draw1To7,
        HandClass::Draw1To8,
        HandClass::Draw1To9,
        HandClass::Draw1Rough,
        HandClass::Draw2Strong,
        HandClass::Draw2Weak,
        HandClass::Draw3Plus,
    ];

    /// Position in best-to-worst order (`0` = best).
    pub fn index(self) -> usize {
        Self::ALL.iter().position(|&c| c == self).unwrap()
    }

    /// Human-readable label for the UI.
    pub fn label(self) -> &'static str {
        match self {
            HandClass::Pat7 => "Pat 7",
            HandClass::Pat8 => "Pat 8",
            HandClass::Pat9 => "Pat 9",
            HandClass::PatTen => "Pat 10",
            HandClass::Draw1To7 => "1-card draw to 7",
            HandClass::Draw1To8 => "1-card draw to 8",
            HandClass::Draw1To9 => "1-card draw to 9",
            HandClass::Draw1Rough => "1-card draw to 10",
            HandClass::Draw2Strong => "2-card draw (7/8)",
            HandClass::Draw2Weak => "2-card draw (9/10)",
            HandClass::Draw3Plus => "trash / 3+ draw",
        }
    }

    /// Short slug for JSON keys / programmatic use.
    pub fn slug(self) -> &'static str {
        match self {
            HandClass::Pat7 => "pat7",
            HandClass::Pat8 => "pat8",
            HandClass::Pat9 => "pat9",
            HandClass::PatTen => "pat10",
            HandClass::Draw1To7 => "draw1_7",
            HandClass::Draw1To8 => "draw1_8",
            HandClass::Draw1To9 => "draw1_9",
            HandClass::Draw1Rough => "draw1_10",
            HandClass::Draw2Strong => "draw2_strong",
            HandClass::Draw2Weak => "draw2_weak",
            HandClass::Draw3Plus => "draw3_plus",
        }
    }
}

/// Smallest achievable no-pair-low high card when discarding exactly `num_draw`
/// cards from `holding` and drawing replacements. `None` if no no-pair low is
/// reachable. `dead` must include `holding`.
pub fn best_low_high(holding: [Card; 5], num_draw: usize, dead: &[Card]) -> Option<u8> {
    let live = live_deck(dead);
    let mut best: Option<u8> = None;
    let mut final5 = [Card::from_index(0); 5];

    for_each_combo(&holding, num_draw, |discard| {
        if best == Some(7) {
            return; // cannot beat a 7-high low
        }
        let kept: Vec<Card> = holding
            .iter()
            .copied()
            .filter(|c| !discard.contains(c))
            .collect();
        for (i, &c) in kept.iter().enumerate() {
            final5[i] = c;
        }
        for_each_combo(&live, num_draw, |draw| {
            for (j, &c) in draw.iter().enumerate() {
                final5[kept.len() + j] = c;
            }
            let r = eval5(final5);
            if r.category() == Category::HighCard {
                let hi = r.tiebreaks()[0];
                best = Some(match best {
                    Some(b) => b.min(hi),
                    None => hi,
                });
            }
        });
    });
    best
}

/// Classify a holding into its strategic [`HandClass`], using `holding` as the
/// only dead cards (isolated analysis suitable for the range UI).
pub fn classify(holding: [Card; 5]) -> HandClass {
    classify_with_dead(holding, &holding)
}

/// Classify a holding given an explicit set of `dead` cards (must include
/// `holding`). The solver passes additional dead cards here.
pub fn classify_with_dead(holding: [Card; 5], dead: &[Card]) -> HandClass {
    let r = eval5(holding);
    if r.category() == Category::HighCard {
        match r.tiebreaks()[0] {
            7 => return HandClass::Pat7,
            8 => return HandClass::Pat8,
            9 => return HandClass::Pat9,
            10 => return HandClass::PatTen,
            _ => {} // J-high+ made low: really a draw, fall through
        }
    }

    match best_low_high(holding, 1, dead) {
        Some(7) => HandClass::Draw1To7,
        Some(8) => HandClass::Draw1To8,
        Some(9) => HandClass::Draw1To9,
        Some(10) => HandClass::Draw1Rough,
        _ => match best_low_high(holding, 2, dead) {
            Some(x) if x <= 8 => HandClass::Draw2Strong,
            Some(9) | Some(10) => HandClass::Draw2Weak,
            _ => HandClass::Draw3Plus,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn hand(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    fn cls(s: &str) -> HandClass {
        classify(hand(s))
    }

    #[test]
    fn pat_made_lows() {
        assert_eq!(cls("7s 5d 4c 3h 2s"), HandClass::Pat7);
        assert_eq!(cls("8s 6d 4c 3h 2s"), HandClass::Pat8);
        assert_eq!(cls("9s 6d 4c 3h 2s"), HandClass::Pat9);
        assert_eq!(cls("Ts 6d 4c 3h 2s"), HandClass::PatTen);
    }

    #[test]
    fn jack_high_made_low_is_really_a_draw() {
        // J-7-5-3-2 is a one-card draw to a 7 (pitch the jack), not a "pat jack".
        assert_eq!(cls("Js 7d 5c 3h 2s"), HandClass::Draw1To7);
    }

    #[test]
    fn one_card_draws_by_best_completion() {
        // 2-3-4-5 + odd card => draw to a 7.
        assert_eq!(cls("As 5d 4c 3h 2s"), HandClass::Draw1To7);
        // base 2-3-4-8 draws to an 8 (the 8 stays).
        assert_eq!(cls("8s 4d 3c 2h Ks"), HandClass::Draw1To8);
        // base 2-3-4-9 draws to a 9.
        assert_eq!(cls("9s 4d 3c 2h Ks"), HandClass::Draw1To9);
    }

    #[test]
    fn made_straight_is_a_one_card_draw_to_seven() {
        assert_eq!(cls("2s 3d 4c 5h 6s"), HandClass::Draw1To7);
    }

    #[test]
    fn flush_breaks_to_a_strong_draw() {
        // 7-5-4-3-2 all spades is a flush; pitch one for a one-card draw to a 7.
        assert_eq!(cls("7s 5s 4s 3s 2s"), HandClass::Draw1To7);
    }

    #[test]
    fn two_card_draws() {
        // 2-3-7 with two bricks: two-card draw to a 7 (strong).
        assert_eq!(cls("7s 3d 2c Kh Qs"), HandClass::Draw2Strong);
    }

    #[test]
    fn trash_is_draw3plus() {
        // Three high cards and a pair: nothing close to a low without drawing 3+.
        assert_eq!(cls("Ks Kd Qc Jh Ts"), HandClass::Draw3Plus);
    }

    #[test]
    fn all_classes_have_unique_indices() {
        let mut seen = std::collections::HashSet::new();
        for c in HandClass::ALL {
            assert!(seen.insert(c.index()));
            assert!(!c.label().is_empty());
            assert!(!c.slug().is_empty());
        }
        assert_eq!(seen.len(), 11);
    }
}
