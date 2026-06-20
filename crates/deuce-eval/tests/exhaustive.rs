//! Exhaustive validation of the 2-7 evaluator over all C(52,5) = 2,598,960 hands.
//!
//! These tests are the strongest correctness guarantee in the crate. They rely on
//! the known combinatorics of 2-7 lowball, which differ from standard high poker
//! only because the ace is strictly high (no `A-2-3-4-5` wheel): the wheel rank
//! pattern moves from "straight" to "high card", and the suited wheel from
//! "straight flush" to "flush". The grand totals are unchanged (7462 classes /
//! 2,598,960 combos) but the per-category counts shift.
//!
//! Run with `cargo test -p deuce-eval --release` for speed.

use deuce_eval::eval::Category;
use deuce_eval::{eval5, Card, LowballRank};
use std::collections::HashSet;

/// Iterate over every distinct unordered 5-card hand exactly once.
fn for_each_hand(mut f: impl FnMut([Card; 5], LowballRank)) {
    for a in 0..52u8 {
        for b in (a + 1)..52 {
            for c in (b + 1)..52 {
                for d in (c + 1)..52 {
                    for e in (d + 1)..52 {
                        let hand = [
                            Card::from_index(a),
                            Card::from_index(b),
                            Card::from_index(c),
                            Card::from_index(d),
                            Card::from_index(e),
                        ];
                        let r = eval5(hand);
                        f(hand, r);
                    }
                }
            }
        }
    }
}

const NUM_CATS: usize = 9;

fn cat_index(c: Category) -> usize {
    c as usize
}

#[test]
fn exhaustive_combo_and_class_counts() {
    // Expected number of 5-card COMBINATIONS per category for 2-7.
    let expected_combos: [u64; NUM_CATS] = [
        1_303_560, // HighCard   (1278 patterns * 1020 non-flush suitings)
        1_098_240, // OnePair
        123_552,   // TwoPair
        54_912,    // ThreeOfAKind
        9_180,     // Straight   (9 highs * 1024 - 36 straight flushes)
        5_112,     // Flush      (1278 patterns * 4 suits)
        3_744,     // FullHouse
        624,       // FourOfAKind
        36,        // StraightFlush (9 highs * 4 suits)
    ];
    // Expected number of distinct hand-strength CLASSES per category for 2-7.
    let expected_classes: [usize; NUM_CATS] = [
        1278, // HighCard
        2860, // OnePair
        858,  // TwoPair
        858,  // ThreeOfAKind
        9,    // Straight
        1278, // Flush
        156,  // FullHouse
        156,  // FourOfAKind
        9,    // StraightFlush
    ];

    let mut combo_counts = [0u64; NUM_CATS];
    let mut classes: Vec<HashSet<u32>> = vec![HashSet::new(); NUM_CATS];
    let mut all_classes: HashSet<u32> = HashSet::new();
    let mut total: u64 = 0;

    for_each_hand(|_hand, r| {
        let ci = cat_index(r.category());
        combo_counts[ci] += 1;
        classes[ci].insert(r.code());
        all_classes.insert(r.code());
        total += 1;
    });

    assert_eq!(total, 2_598_960, "wrong total number of 5-card hands");

    for ci in 0..NUM_CATS {
        assert_eq!(
            combo_counts[ci], expected_combos[ci],
            "combo count mismatch for category index {ci}"
        );
        assert_eq!(
            classes[ci].len(),
            expected_classes[ci],
            "class count mismatch for category index {ci}"
        );
    }

    assert_eq!(
        all_classes.len(),
        7462,
        "2-7 must induce exactly 7462 distinct hand-strength classes"
    );
}

#[test]
fn rank_classes_match_exhaustive_enumeration() {
    let classes = deuce_eval::rank_classes();
    assert_eq!(classes.len(), 7462, "must enumerate exactly 7462 classes");
    // weights must sum to the total number of 5-card hands
    let total: u64 = classes.iter().map(|(_, w)| *w).sum();
    assert_eq!(total, 2_598_960);
    // sorted best-first: the first class is the wheel with 1020 combos
    assert_eq!(classes[0].1, 1020);
    assert_eq!(classes[0].0.tiebreaks(), [7, 5, 4, 3, 2]);
    // strictly increasing codes (distinct, sorted)
    for w in classes.windows(2) {
        assert!(w[0].0.code() < w[1].0.code());
    }
}

#[test]
fn the_wheel_is_the_unique_global_minimum() {
    // 7-5-4-3-2 offsuit must be the single best (lowest LowballRank) hand.
    let mut best: Option<LowballRank> = None;
    let mut best_count = 0u64;
    for_each_hand(|_hand, r| match best {
        None => {
            best = Some(r);
            best_count = 1;
        }
        Some(b) => {
            if r.beats(b) {
                best = Some(r);
                best_count = 1;
            } else if r == b {
                best_count += 1;
            }
        }
    });
    let best = best.unwrap();
    assert_eq!(best.category(), Category::HighCard);
    assert_eq!(best.tiebreaks(), [7, 5, 4, 3, 2]);
    // 7-5-4-3-2 in 1020 non-flush suit arrangements all share this best rank.
    assert_eq!(best_count, 1020);
}

#[test]
fn royal_flush_is_the_unique_global_maximum() {
    // The worst 2-7 hand is the highest straight flush (10-J-Q-K-A suited).
    let mut worst: Option<LowballRank> = None;
    let mut worst_count = 0u64;
    for_each_hand(|_hand, r| match worst {
        None => {
            worst = Some(r);
            worst_count = 1;
        }
        Some(w) => {
            if w.beats(r) {
                worst = Some(r);
                worst_count = 1;
            } else if r == w {
                worst_count += 1;
            }
        }
    });
    let worst = worst.unwrap();
    assert_eq!(worst.category(), Category::StraightFlush);
    assert_eq!(worst.tiebreaks()[0], 14);
    assert_eq!(worst_count, 4); // four suits
}
