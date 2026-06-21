//! 2-7 Single Draw as a [`Game`] impl, so the multiplayer (6/7/8-max) solver can
//! run it through the same generic path as the other variants. (The heads-up 2-7
//! solver keeps its dedicated, byte-stable vector-CFR path — this is only for the
//! multiplayer engine.)

use crate::abstraction::{classify_refined, post_bucket, PostBucket, PreBucket};
use crate::game::Game;
use deuce_abstract::HandClass;
use deuce_eval::{deuce_low_strength, eval5, Card};

pub struct SevenLow;

impl Game for SevenLow {
    fn name(&self) -> &str {
        "2-7 Single Draw"
    }
    fn slug(&self) -> &str {
        "deuce"
    }
    fn strength(&self, hand: [Card; 5]) -> u32 {
        deuce_low_strength(hand)
    }
    fn num_pre(&self) -> usize {
        PreBucket::ALL.len()
    }
    fn num_post(&self) -> usize {
        PostBucket::ALL.len()
    }
    fn pre_bucket(&self, hand: [Card; 5]) -> usize {
        classify_refined(hand).index()
    }
    fn post_bucket(&self, hand: [Card; 5]) -> usize {
        post_bucket(eval5(hand)).index()
    }
    fn display_classes(&self) -> Vec<(String, String)> {
        HandClass::ALL
            .iter()
            .map(|hc| (hc.slug().to_string(), hc.label().to_string()))
            .collect()
    }
    fn pre_to_display(&self, pre: usize) -> usize {
        PreBucket::from_index(pre).display_class().index()
    }
    fn pre_label(&self, pre: usize) -> String {
        PreBucket::from_index(pre).label().to_string()
    }
    fn natural_draw(&self, pre: usize) -> usize {
        use PreBucket::*;
        match PreBucket::from_index(pre) {
            Pat7 | Pat8Smooth | Pat8Rough | Pat9Smooth | Pat9Rough | PatTen => 0,
            Draw1To7 | Draw1To8 | Draw1To9 | Draw1Rough => 1,
            Draw2Strong | Draw2Weak => 2,
            Draw3Plus => 3,
        }
    }
    fn post_score(&self, post: usize) -> u32 {
        // reward making an 8-or-better (wheel/7/8 buckets are 0..=3)
        if post <= 3 {
            1
        } else {
            0
        }
    }
}
