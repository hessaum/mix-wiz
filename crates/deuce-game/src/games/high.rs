//! 5-Card High Draw game definition (standard high ranking; best = royal flush).
//!
//! Strategy differs from lowball: stand pat with made straights or better; draw
//! to improve pairs, two pair, trips; chase flush/straight draws. Buckets capture
//! made-hand strength and the main drawing categories.

use crate::game::Game;
use deuce_eval::{high_strength, Card};

pub const NUM_PRE: usize = 11;
pub const NUM_POST: usize = 10;

// pre-bucket indices (best-first)
const QUADS_FH: usize = 0; // quads or full house (pat)
const PAT_FLUSH_STRAIGHT: usize = 1; // flush / straight / straight flush (pat)
const TRIPS: usize = 2;
const TWO_PAIR: usize = 3;
const HIGH_PAIR: usize = 4; // pair JJ+
const LOW_PAIR: usize = 5; // pair 2..T
const FLUSH_DRAW: usize = 6; // 4 to a flush
const OESD: usize = 7; // open-ended straight draw (4 consecutive)
const GUTSHOT: usize = 8; // inside straight draw
const TWO_BROADWAY: usize = 9; // two+ broadway cards (T+), no pair/draw
const TRASH: usize = 10;

const PRE_SLUGS: [&str; NUM_PRE] = [
    "quads_fh", "pat_flush_straight", "trips", "two_pair", "high_pair", "low_pair", "flush_draw",
    "oesd", "gutshot", "two_broadway", "trash",
];
const PRE_LABELS: [&str; NUM_PRE] = [
    "quads / full house",
    "flush / straight (pat)",
    "trips",
    "two pair",
    "high pair (JJ+)",
    "low pair",
    "flush draw",
    "open-ender",
    "gutshot",
    "two broadway",
    "trash",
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
            // A 4-run is only truly open-ended if both ends can extend inside the
            // straight space (ace-low index 1 .. ace-high index 14). The edge runs
            // A-2-3-4 (ranks 1..4) and J-Q-K-A (ranks 11..14) are one-way -> gutshot.
            let open_ended = consecutive && ranks[0] > 1 && ranks[3] < 14;
            if open_ended {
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
            // A LOW pair that also holds a strong draw is a draw, not a pair: you
            // break the pair to draw to the flush / open-ended straight (e.g.
            // 8c7c6c5c-5d is a straight-flush draw, not a "fold to an open" pair).
            // High pairs (JJ+) keep standalone value, so leave them as a pair.
            if pr < 11 {
                if is_flush_draw(hand) {
                    return FLUSH_DRAW;
                }
                let (oesd, _gut) = straight_draw(hand);
                if oesd {
                    return OESD;
                }
            }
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

    /// High-draw keep: hold the cards forming the made hand / draw and draw the rest.
    /// When drawing exactly one to a no-pair hand, preserve the 4-card flush or
    /// straight draw it was classified by (the rank-multiplicity sort alone would
    /// discard a suited/connected base for unrelated high cards); otherwise keep by
    /// rank multiplicity (pairs/trips) then high rank.
    fn keep_given_draw(&self, hand: [Card; 5], num_draw: usize) -> Vec<Card> {
        let keep = 5 - num_draw;
        let counts = rank_counts(hand);
        // One-card draws: keep the 4-card flush/straight base when present (flush
        // first). This also covers a LOW pair reclassified as a draw (e.g.
        // 8c7c6c5c-5d): break the pair and keep the four clubs, don't keep the pair.
        // A genuine made hand drawing one (two pair) has no 4-flush/4-straight, so
        // it falls through to the multiplicity sort and keeps its made cards.
        if keep == 4 {
            if let Some(four) = flush_draw_keep(hand) {
                return four;
            }
            if let Some(four) = straight_draw_keep(hand) {
                return four;
            }
        }
        let mut order = hand;
        order.sort_by(|a, b| {
            let ka = counts[a.rank() as usize];
            let kb = counts[b.rank() as usize];
            kb.cmp(&ka).then(b.rank().cmp(&a.rank()))
        });
        order[..keep].to_vec()
    }
}

/// If the hand holds four cards of one suit, return those four (the flush base).
fn flush_draw_keep(hand: [Card; 5]) -> Option<Vec<Card>> {
    for suit in 0..4u8 {
        let four: Vec<Card> = hand.iter().copied().filter(|c| c.suit() == suit).collect();
        if four.len() == 4 {
            return Some(four);
        }
    }
    None
}

/// If the hand holds a four-card straight draw, return those four cards (preferring
/// an open-ended run over a gutshot). Uses ace-low and ace-high windows.
fn straight_draw_keep(hand: [Card; 5]) -> Option<Vec<Card>> {
    // rank -> a card of that rank (with ace duplicated at index 1 for the wheel).
    let mut card_of: [Option<Card>; 15] = [None; 15];
    for &c in &hand {
        card_of[c.rank() as usize] = Some(c);
        if c.rank() == 14 {
            card_of[1] = Some(c);
        }
    }
    let mut best: Option<(bool, Vec<Card>)> = None; // (open_ended, cards)
    for lo in 1..=10u8 {
        let ranks: Vec<u8> = (lo..lo + 5).filter(|&r| card_of[r as usize].is_some()).collect();
        if ranks.len() != 4 {
            continue;
        }
        let consecutive = ranks[3] - ranks[0] == 3;
        let open_ended = consecutive && ranks[0] > 1 && ranks[3] < 14;
        let cards: Vec<Card> = ranks.iter().map(|&r| card_of[r as usize].unwrap()).collect();
        // distinct cards only (the wheel duplicates the ace at index 1/14)
        let mut uniq = cards.clone();
        uniq.dedup();
        if uniq.len() != 4 {
            continue;
        }
        let better = match &best {
            None => true,
            Some((oe, _)) => open_ended && !oe,
        };
        if better {
            best = Some((open_ended, uniq));
        }
    }
    best.map(|(_, c)| c)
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
    fn keep_preserves_flush_and_straight_draws() {
        let g = FiveHigh;
        // flush draw 2s 5s 9s Ks + 7d, drawing 1 -> keep the four spades, drop 7d.
        let kept = g.keep_given_draw(h("2s 5s 9s Ks 7d"), 1);
        assert_eq!(kept.len(), 4);
        let s0 = kept[0].suit();
        assert!(kept.iter().all(|c| c.suit() == s0), "all one suit kept: {kept:?}");
        assert!(!kept.iter().any(|c| c.rank() == 7), "7d discarded");
        // open-ender 6-7-8-9 + Ad, drawing 1 -> keep the connected four, drop the ace.
        let kept = g.keep_given_draw(h("6s 7d 8c 9h Ad"), 1);
        assert_eq!(kept.len(), 4);
        let mut rs: Vec<u8> = kept.iter().map(|c| c.rank()).collect();
        rs.sort();
        assert_eq!(rs, vec![6, 7, 8, 9], "kept the straight base, dropped the ace: {kept:?}");
        // a pair still keeps by multiplicity (drawing 3 keeps the pair).
        let kept = g.keep_given_draw(h("Js Jd 5c 7h 9s"), 3);
        assert_eq!(kept.len(), 2);
        assert!(kept.iter().all(|c| c.rank() == 11), "kept the pair of jacks: {kept:?}");
    }

    #[test]
    fn low_pair_with_strong_draw_is_a_draw_not_a_pair() {
        // 8c7c6c5c-5d: pair of 5s but an open-ended STRAIGHT-FLUSH draw -> flush draw,
        // not "low pair" (must not fold to a single open).
        assert_eq!(pre_bucket_of(h("8c 7c 6c 5c 5d")), FLUSH_DRAW);
        // low pair + open-ended straight (no flush) -> OESD.
        assert_eq!(pre_bucket_of(h("8c 7d 6s 5h 5c")), OESD);
        // plain low pair (no strong draw) stays a low pair.
        assert_eq!(pre_bucket_of(h("3s 3d 5c 7h 9s")), LOW_PAIR);
        // high pair (JJ+) keeps standalone value even with a flush draw.
        assert_eq!(pre_bucket_of(h("Jc 9c 6c 5c Jd")), HIGH_PAIR);
        // keep: the reclassified SF-draw draws 1 and KEEPS the four clubs (breaks pair).
        let g = FiveHigh;
        let kept = g.keep_given_draw(h("8c 7c 6c 5c 5d"), 1);
        assert!(kept.iter().all(|c| c.suit() == kept[0].suit()) && kept.len() == 4);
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
    fn edge_runs_are_gutshots_not_open_enders() {
        // A-2-3-4 (only a 5 completes) and J-Q-K-A (only a T completes) are one-way.
        assert_eq!(pre_bucket_of(h("As 2d 3c 4h 9s")), GUTSHOT);
        assert_eq!(pre_bucket_of(h("Js Qd Kc Ah 3s")), GUTSHOT);
        // genuine two-way edge runs stay OESD
        assert_eq!(pre_bucket_of(h("2s 3d 4c 5h 9s")), OESD); // A or 6 completes
        assert_eq!(pre_bucket_of(h("Ts Jd Qc Kh 3s")), OESD); // 9 or A completes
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
