//! Validates the full (expensive) card-model precompute: priors, transition
//! matrix, and that the build is deterministic. Run in release for speed.

use deuce_game::precompute::{DrawAction, NUM_DRAW_ACTIONS, NUM_PRE};
use deuce_game::{CardModel, PreBucket, NUM_POST};

// Heavy: builds the full model twice (~7min). Run explicitly with
// `cargo test -p deuce-game --release -- --ignored`.
#[test]
#[ignore = "heavy 2.6M-hand precompute; run explicitly"]
fn card_model_invariants_and_determinism() {
    let m1 = CardModel::build();

    // priors sum to 1 and are all non-negative
    let psum: f64 = m1.pre_prior.iter().sum();
    assert!((psum - 1.0).abs() < 1e-9, "priors sum = {psum}");
    assert!(m1.pre_prior.iter().all(|&p| p >= 0.0));
    assert_eq!(m1.pre_prior.len(), NUM_PRE);

    // every transition row sums to 1
    for p in 0..NUM_PRE {
        for a in 0..NUM_DRAW_ACTIONS {
            let s: f64 = m1.transition.t[p][a].iter().sum();
            assert!((s - 1.0).abs() < 1e-9, "transition[{p}][{a}] sum = {s}");
            assert_eq!(m1.transition.t[p][a].len(), NUM_POST);
        }
    }

    // Pat on a Pat7 hand stays a strong made hand (wheel or 7-low), never busts.
    let pat7 = PreBucket::Pat7.index();
    let pat_row = &m1.transition.t[pat7][DrawAction::Pat.index()];
    let strong = pat_row[deuce_game::PostBucket::Wheel.index()]
        + pat_row[deuce_game::PostBucket::Seven.index()];
    assert!(strong > 0.999, "pat 7 standing pat should remain a 7-low");

    // A one-card draw to a 7, drawing one, makes a low (not busted) the majority.
    let d7 = PreBucket::Draw1To7.index();
    let draw_row = &m1.transition.t[d7][DrawAction::Draw1.index()];
    let busted = draw_row[deuce_game::PostBucket::WorseOrBusted.index()]
        + draw_row[deuce_game::PostBucket::Paired.index()];
    assert!(busted < 0.45, "draw1-to-7 drawing one busted too often: {busted}");

    // Determinism: a second build must be byte-identical via JSON.
    let m2 = CardModel::build();
    let j1 = serde_json::to_string(&m1).unwrap();
    let j2 = serde_json::to_string(&m2).unwrap();
    assert_eq!(j1, j2, "CardModel build is not deterministic");
}
