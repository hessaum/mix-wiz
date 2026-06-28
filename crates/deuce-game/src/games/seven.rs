//! 2-7 Single Draw as a [`Game`] impl, so the multiplayer (6/7/8-max) solver can
//! run it through the same generic path as the other variants. (The heads-up 2-7
//! solver keeps its dedicated, byte-stable vector-CFR path — this is only for the
//! multiplayer engine.)

use crate::abstraction::{classify_refined, post_bucket, PostBucket, PreBucket};
use crate::game::{lowest_distinct_base_ace_high, Game};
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
    /// 2-7 is ACE-HIGH: the ace is the worst card, so the draw base must pitch it
    /// first. The default `keep_given_draw` uses an ace-LOW base (correct for A-5 /
    /// badugi / Archie-low) which here would keep the ace and discard a good low
    /// card — biasing every drawing hand that holds an ace. Override with the
    /// ace-high base so the multiplayer all-in equity leaf draws correctly.
    fn keep_given_draw(&self, hand: [Card; 5], num_draw: usize) -> Vec<Card> {
        lowest_distinct_base_ace_high(hand, 5 - num_draw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::Card;

    fn card(rank: u8, suit: u8) -> Card {
        Card::new(rank, suit)
    }

    #[test]
    fn keep_drops_the_ace_not_the_seven() {
        // A-7-5-4-2 drawing 1: correct 2-7 play pitches the ACE and keeps 7-5-4-2.
        // The buggy ace-low default kept {A,2,4,5} and discarded the 7.
        let hand = [card(14, 0), card(7, 1), card(5, 2), card(4, 3), card(2, 0)];
        let kept = SevenLow.keep_given_draw(hand, 1);
        assert_eq!(kept.len(), 4);
        assert!(!kept.iter().any(|c| c.rank() == 14), "must discard the ace");
        assert!(kept.iter().any(|c| c.rank() == 7), "must keep the 7");
        let mut ranks: Vec<u8> = kept.iter().map(|c| c.rank()).collect();
        ranks.sort();
        assert_eq!(ranks, vec![2, 4, 5, 7]);
    }

    #[test]
    fn keep_no_ace_unaffected() {
        // K-7-5-4-2 drawing 1: pitch the king, keep 7-5-4-2 (same as before).
        let hand = [card(13, 0), card(7, 1), card(5, 2), card(4, 3), card(2, 0)];
        let kept = SevenLow.keep_given_draw(hand, 1);
        let mut ranks: Vec<u8> = kept.iter().map(|c| c.rank()).collect();
        ranks.sort();
        assert_eq!(ranks, vec![2, 4, 5, 7]);
    }
}
