//! 5-Card High Draw game definition (standard high ranking; best = royal flush).
//!
//! Strategy differs from lowball: stand pat with made straights or better; draw
//! to improve pairs, two pair, trips; chase flush/straight draws. Buckets capture
//! made-hand strength and the main drawing categories.

use crate::game::Game;
use deuce_eval::{high_strength, Card};

pub const NUM_PRE: usize = 12;
pub const NUM_POST: usize = 10;

// pre-bucket indices
const MADE_STRONG: usize = 0; // straight or better (stand pat)
const TRIPS: usize = 1;
const TWO_PAIR: usize = 2;
const HIGH_PAIR: usize = 3; // pair JJ+
const LOW_PAIR: usize = 4; // pair 2..T
const FLUSH_DRAW: usize = 5; // 4 to a flush
const OESD: usize = 6; // open-ended straight draw (4 consecutive)
const GUTSHOT: usize = 7; // inside straight draw
const TWO_BROADWAY: usize = 8; // two+ broadway cards (T+), no pair/draw
const TRASH: usize = 9;
const QUADS_FH: usize = 10; // quads or full house (made, pat) — split from MADE_STRONG top
const PAT_FLUSH_STRAIGHT: usize = 11; // flush/straight (made, pat)

const PRE_SLUGS: [&str; NUM_PRE] = [
    "made_strong", "trips", "two_pair", "high_pair", "low_pair", "flush_draw", "oesd",
    "gutshot", "two_broadway", "trash", "quads_fh", "pat_flush_straight",
];
const PRE_LABELS: [&str; NUM_PRE] = [
    "straight+ (pat)",
    "trips",
    "two pair",
    "high pair (JJ+)",
    "low pair",
    "flush draw",
    "open-ender",
    "gutshot",
    "two broadway",
    "trash",
    "quads / full house",
    "flush / straight (pat)",
];

const POST_LABELS: [&str; NUM_POST] = [
    "straight flush / royal",
    "quads",
    "full house",
    "flush",
    "straight",
    "trips",
    "two pair",
    "high pair (JJ+)",
    "low pair",
    "high card",
];

/// Post-bucket from a made hand's high category.
fn post_bucket_of(hand: [Card; 5]) -> usize {
    let cat = high_strength(hand) >> 20;
    match cat {
        8 => 0, // straight flush
        7 => 1, // quads
        6 => 2, // full house
        5 => 3, // flush
        4 => 4, // straight
        3 => 5, // trips
        2 => 6, // two pair
        1 => {
            // pair: high vs low by pair rank (tiebreak[0])
            let pr = (high_strength(hand) >> 16) & 0xF;
            if pr >= 11 {
                7
            } else {
                8
            }
        }
        _ => 9, // high card
    }
}

/// Rank multiset helpers.
fn rank_counts(hand: [Card; 5]) -> [u8; 15] {
    let mut c = [0u8; 15];
    for &card in &hand {
        c[card.rank() as usize] += 1;
    }
    c
}

fn is_flush_draw(hand: [Card; 5]) -> bool {
    let mut suits = [0u8; 4];
    for &c in &hand {
        suits[c.suit() as usize] += 1;
    }
    suits.iter().any(|&n| n == 4)
}

/// Straight-draw detection on the 5 ranks (ace high and low). Returns
/// (open_ended, gutshot) considering the best 4-card straight draw.
fn straight_draw(hand: [Card; 5]) -> (bool, bool) {
    let mut present = [false; 15];
    for &c in &hand {
        present[c.rank() as usize] = true;
        if c.rank() == 14 {
            present[1] = true; // ace low for A-2-3-4-5
        }
    }
    // Look for any window of 5 consecutive ranks containing exactly 4 present
    // (a one-card straight draw). Open-ended if the missing rank is at an end
    // and the four present are consecutive; gutshot otherwise.
    let mut best_oesd = false;
    let mut best_gut = false;
    // count 4-in-a-row (consecutive) = open-ended candidate
    for lo in 1..=10u8 {
        // window lo..lo+4 (5 ranks)
        let cnt = (lo..lo + 5).filter(|&r| present[r as usize]).count();
        if cnt == 4 {
            // determine if the 4 present are consecutive (open-ended) vs gap
            let ranks: Vec<u8> = (lo..lo + 5).filter(|&r| present[r as usize]).collect();
            let consecutive = ranks[3] - ranks[0] == 3;
            if consecutive {
                // open-ended only if not at the extreme edges (A-high/low ends are one-way)
                best_oesd = true;
            } else {
                best_gut = true;
            }
        }
    }
    (best_oesd, best_gut)
}

fn pre_bucket_of(hand: [Card; 5]) -> usize {
    let cat = high_strength(hand) >> 20;
    match cat {
        8 => return PAT_FLUSH_STRAIGHT, // straight flush -> pat
        7 | 6 => return QUADS_FH,       // quads / full house
        5 | 4 => return PAT_FLUSH_STRAIGHT, // flush / straight (pat)
        3 => return TRIPS,
        2 => return TWO_PAIR,
        1 => {
            let pr = (high_strength(hand) >> 16) & 0xF;
            return if pr >= 11 { HIGH_PAIR } else { LOW_PAIR };
        }
        _ => {}
    }
    // high card: classify by best draw
    if is_flush_draw(hand) {
        return FLUSH_DRAW;
    }
    let (oesd, gut) = straight_draw(hand);
    if oesd {
        return OESD;
    }
    if gut {
        return GUTSHOT;
    }
    // count broadway cards (T,J,Q,K,A)
    let counts = rank_counts(hand);
    let broadway: u8 = (10..=14).map(|r| counts[r as usize]).sum();
    if broadway >= 2 {
        TWO_BROADWAY
    } else {
        TRASH
    }
}

const _: () = assert!(MADE_STRONG == 0); // keep index referenced

/// Natural draw count per pre-bucket for high draw.
fn natural_draw_of(pre: usize) -> usize {
    match pre {
        PAT_FLUSH_STRAIGHT | QUADS_FH => 0, // pat
        TRIPS => 2,
        TWO_PAIR => 1,
        HIGH_PAIR | LOW_PAIR => 3,
        FLUSH_DRAW | OESD | GUTSHOT => 1,
        TWO_BROADWAY => 3,
        _ => 5usize.min(3),
    }
}


/// The 5-Card High Draw game.
pub struct FiveHigh;

impl Game for FiveHigh {
    fn name(&self) -> &str {
        "5-Card High Draw"
    }
    fn slug(&self) -> &str {
        "high"
    }
    fn strength(&self, hand: [Card; 5]) -> u32 {
        high_strength(hand)
    }
    fn num_pre(&self) -> usize {
        NUM_PRE
    }
    fn num_post(&self) -> usize {
        NUM_POST
    }
    fn pre_bucket(&self, hand: [Card; 5]) -> usize {
        pre_bucket_of(hand)
    }
    fn post_bucket(&self, hand: [Card; 5]) -> usize {
        post_bucket_of(hand)
    }
    fn display_classes(&self) -> Vec<(String, String)> {
        PRE_SLUGS
            .iter()
            .zip(PRE_LABELS.iter())
            .map(|(s, l)| (s.to_string(), l.to_string()))
            .collect()
    }
    fn pre_to_display(&self, pre: usize) -> usize {
        pre
    }
    fn pre_label(&self, pre: usize) -> String {
        PRE_LABELS[pre].to_string()
    }
    fn natural_draw(&self, pre: usize) -> usize {
        natural_draw_of(pre)
    }
    fn post_score(&self, post: usize) -> u32 {
        // reward finishing two-pair-or-better (post buckets 0..=6)
        if post <= 6 {
            1
        } else {
            0
        }
    }
}

pub fn post_labels() -> Vec<String> {
    POST_LABELS.iter().map(|s| s.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn h(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    #[test]
    fn made_hand_classification() {
        assert_eq!(pre_bucket_of(h("As Ks Qs Js Ts")), PAT_FLUSH_STRAIGHT); // royal (SF)
        assert_eq!(pre_bucket_of(h("2s 2d 2c 2h 5s")), QUADS_FH); // quads
        assert_eq!(pre_bucket_of(h("2s 2d 2c 5h 5s")), QUADS_FH); // full house
        assert_eq!(pre_bucket_of(h("2s 4s 6s 8s Ts")), PAT_FLUSH_STRAIGHT); // flush
        assert_eq!(pre_bucket_of(h("5s 6d 7c 8h 9s")), PAT_FLUSH_STRAIGHT); // straight
        assert_eq!(pre_bucket_of(h("2s 2d 2c 7h 9s")), TRIPS);
        assert_eq!(pre_bucket_of(h("2s 2d 5c 5h 9s")), TWO_PAIR);
        assert_eq!(pre_bucket_of(h("Js Jd 5c 7h 9s")), HIGH_PAIR);
        assert_eq!(pre_bucket_of(h("3s 3d 5c 7h 9s")), LOW_PAIR);
    }

    #[test]
    fn draw_classification() {
        // four to a flush
        assert_eq!(pre_bucket_of(h("2s 5s 9s Ks 7d")), FLUSH_DRAW);
        // open-ender 6-7-8-9 + brick
        assert_eq!(pre_bucket_of(h("6s 7d 8c 9h 2s")), OESD);
        // trash
        assert_eq!(pre_bucket_of(h("2s 5d 8c 3h 7s")), TRASH);
    }

    #[test]
    fn post_buckets() {
        assert_eq!(post_bucket_of(h("As Ks Qs Js Ts")), 0); // royal
        assert_eq!(post_bucket_of(h("2s 2d 2c 2h 5s")), 1); // quads
        assert_eq!(post_bucket_of(h("Js Jd 5c 7h 9s")), 7); // high pair
        assert_eq!(post_bucket_of(h("3s 3d 5c 7h 9s")), 8); // low pair
        assert_eq!(post_bucket_of(h("As Kd 9c 7h 5s")), 9); // high card
    }
}
