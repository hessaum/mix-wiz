//! Theoretical equity research: how a hand class fares against K opponents who
//! are each on a given number of draws. Covers heads-up (K=1) through 4-handed
//! (K=3). Uses deterministic Monte Carlo over real five-card hands (seeded
//! SplitMix64), so results are reproducible.
//!
//! Hero "draws optimally" = the natural draw count of its class; each opponent is
//! "on a draw N" = a random hand of a class whose natural draw is N, drawing N.
//! Discards keep the best low base; all players draw from one shared deck and the
//! best (lowest) hand wins, ties split.

use crate::game::Game;
use deuce_abstract::{classify, HandClass, SplitMix64};
use deuce_eval::{eval5, Card};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::BTreeMap;

/// Natural number of cards a class draws (pat=0).
pub fn natural_n(c: HandClass) -> usize {
    match c {
        HandClass::Pat7 | HandClass::Pat8 | HandClass::Pat9 | HandClass::PatTen => 0,
        HandClass::Draw1To7 | HandClass::Draw1To8 | HandClass::Draw1To9 | HandClass::Draw1Rough => 1,
        HandClass::Draw2Strong | HandClass::Draw2Weak => 2,
        HandClass::Draw3Plus => 3,
    }
}

/// Partition all 2,598,960 hands by display class (for sampling). Parallelized
/// over fixed-order chunks so the pool ordering is deterministic.
pub fn build_pools() -> Vec<Vec<[Card; 5]>> {
    let nclass = HandClass::ALL.len();
    let hands = crate::precompute::all_hands();
    let partials: Vec<Vec<Vec<[Card; 5]>>> = hands
        .par_chunks(20_000)
        .map(|chunk| {
            let mut p: Vec<Vec<[Card; 5]>> = vec![Vec::new(); nclass];
            for &h in chunk {
                p[classify(h).index()].push(h);
            }
            p
        })
        .collect();
    let mut pools: Vec<Vec<[Card; 5]>> = vec![Vec::new(); nclass];
    for part in partials {
        for (i, v) in part.into_iter().enumerate() {
            pools[i].extend(v);
        }
    }
    pools
}

/// Keep the best `num_keep` low base from a hand: lowest distinct ranks first,
/// then fill with remaining lowest. Returns the kept cards.
pub fn quick_keep(hand: [Card; 5], num_keep: usize) -> Vec<Card> {
    let mut sorted = hand;
    sorted.sort_by_key(|c| c.rank());
    let mut kept: Vec<Card> = Vec::with_capacity(num_keep);
    let mut seen = [false; 15];
    for &c in &sorted {
        if kept.len() == num_keep {
            break;
        }
        let r = c.rank() as usize;
        if !seen[r] {
            seen[r] = true;
            kept.push(c);
        }
    }
    if kept.len() < num_keep {
        for &c in &sorted {
            if kept.len() == num_keep {
                break;
            }
            if !kept.contains(&c) {
                kept.push(c);
            }
        }
    }
    kept
}

fn opp_classes_for(n: usize) -> Vec<HandClass> {
    HandClass::ALL.iter().copied().filter(|&c| natural_n(c) == n).collect()
}

/// Hero equity (pot share) for a class vs `k` opponents each on draw `opp_n`,
/// over `samples` Monte Carlo trials with the given `seed`.
fn equity_cell(
    pools: &[Vec<[Card; 5]>],
    hero_class: HandClass,
    k: usize,
    opp_n: usize,
    samples: usize,
    seed: u64,
) -> f64 {
    let hero_pool = &pools[hero_class.index()];
    let opp_classes = opp_classes_for(opp_n);
    if hero_pool.is_empty() || opp_classes.is_empty() {
        return 0.0;
    }
    let hero_n = natural_n(hero_class);
    let mut rng = SplitMix64::new(seed);
    let mut share_sum = 0.0;
    let mut counted = 0u64;

    for _ in 0..samples {
        let mut used = [false; 52];
        let hero = hero_pool[rng.below(hero_pool.len())];
        for c in &hero {
            used[c.index() as usize] = true;
        }
        // sample k disjoint opponent hands of draw-class opp_n
        let mut opps: Vec<[Card; 5]> = Vec::with_capacity(k);
        let mut ok = true;
        for _ in 0..k {
            let mut tries = 0;
            loop {
                let cls = opp_classes[rng.below(opp_classes.len())];
                let pool = &pools[cls.index()];
                let v = pool[rng.below(pool.len())];
                if v.iter().all(|c| !used[c.index() as usize]) {
                    for c in &v {
                        used[c.index() as usize] = true;
                    }
                    opps.push(v);
                    break;
                }
                tries += 1;
                if tries > 60 {
                    ok = false;
                    break;
                }
            }
            if !ok {
                break;
            }
        }
        if !ok {
            continue;
        }

        // shared live deck after removing all dealt cards
        let live: Vec<Card> = (0..52u8)
            .filter(|&i| !used[i as usize])
            .map(Card::from_index)
            .collect();

        // build each player's kept cards + draw count
        let mut keeps: Vec<Vec<Card>> = Vec::with_capacity(k + 1);
        let mut draws: Vec<usize> = Vec::with_capacity(k + 1);
        keeps.push(quick_keep(hero, 5 - hero_n));
        draws.push(hero_n);
        for &v in &opps {
            keeps.push(quick_keep(v, 5 - opp_n));
            draws.push(opp_n);
        }

        // partial Fisher-Yates over a copy of live to deal all draws disjointly
        let mut deck = live.clone();
        let total: usize = draws.iter().sum();
        for i in 0..total {
            let j = i + rng.below(deck.len() - i);
            deck.swap(i, j);
        }
        let mut off = 0;
        let mut best = u32::MAX;
        let mut finals: Vec<u32> = Vec::with_capacity(k + 1);
        for p in 0..=k {
            let mut hand = keeps[p].clone();
            for _ in 0..draws[p] {
                hand.push(deck[off]);
                off += 1;
            }
            let code = eval5([hand[0], hand[1], hand[2], hand[3], hand[4]]).code();
            finals.push(code);
            if code < best {
                best = code;
            }
        }
        let winners = finals.iter().filter(|&&c| c == best).count();
        if finals[0] == best {
            share_sum += 1.0 / winners as f64;
        }
        counted += 1;
    }

    if counted == 0 {
        0.0
    } else {
        share_sum / counted as f64
    }
}

/// Full equity research table, serializable to JSON.
#[derive(Serialize)]
pub struct EquityResearch {
    pub samples: u64,
    /// `table[class_slug][num_opponents][opp_draw_slug] = hero equity share`.
    pub table: BTreeMap<String, BTreeMap<String, BTreeMap<String, f64>>>,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Generic equity-research over any [`Game`]: hero (drawing its class's natural
/// count) vs `k`=1..3 opponents each on draw 0..3, scored by `Game::award` (so it
/// is correct for lowball, high, and split-pot games). Hero/opponent classes are
/// the game's display classes / natural-draw groups; discards use the game's keep
/// policy; the showdown is real-card.
pub fn equity_research_for(game: &dyn Game, samples: usize, base_seed: u64) -> EquityResearch {
    let hands = crate::all_hands();
    let disp = game.display_classes();
    let ndisp = disp.len();
    // Hero pools by display class; opponent pools by natural-draw count (0..3).
    // Build in parallel over fixed-order chunks (split-game `pre_bucket` is heavy),
    // then concat in chunk order so pool element ordering stays deterministic —
    // identical to a sequential partition, so sampling results are unchanged.
    let partials: Vec<(Vec<Vec<[Card; 5]>>, Vec<Vec<[Card; 5]>>)> = hands
        .par_chunks(20_000)
        .map(|chunk| {
            let mut cp: Vec<Vec<[Card; 5]>> = vec![Vec::new(); ndisp];
            let mut dp: Vec<Vec<[Card; 5]>> = vec![Vec::new(); 4];
            for &h in chunk {
                let pre = game.pre_bucket(h);
                cp[game.pre_to_display(pre)].push(h);
                dp[game.natural_draw(pre).min(3)].push(h);
            }
            (cp, dp)
        })
        .collect();
    let mut class_pools: Vec<Vec<[Card; 5]>> = vec![Vec::new(); ndisp];
    let mut draw_pools: Vec<Vec<[Card; 5]>> = vec![Vec::new(); 4];
    for (cp, dp) in partials {
        for (i, v) in cp.into_iter().enumerate() {
            class_pools[i].extend(v);
        }
        for (i, v) in dp.into_iter().enumerate() {
            draw_pools[i].extend(v);
        }
    }
    let opp_draw_slugs = ["pat", "draw1", "draw2", "draw3"];

    let mut cells = Vec::new();
    for d in 0..ndisp {
        for k in 1..=3usize {
            for n in 0..4usize {
                cells.push((d, k, n));
            }
        }
    }
    let results: Vec<(usize, usize, usize, f64)> = cells
        .par_iter()
        .map(|&(d, k, n)| {
            let seed = base_seed
                ^ ((d as u64) << 32)
                ^ ((k as u64) << 16)
                ^ (n as u64).wrapping_mul(0x9E37_79B9);
            let eq = equity_cell_generic(game, &class_pools[d], &draw_pools[n], n, k, samples, seed);
            (d, k, n, round4(eq))
        })
        .collect();

    let mut table: BTreeMap<String, BTreeMap<String, BTreeMap<String, f64>>> = BTreeMap::new();
    for (d, k, n, eq) in results {
        table
            .entry(disp[d].0.clone())
            .or_default()
            .entry(k.to_string())
            .or_default()
            .insert(opp_draw_slugs[n].to_string(), eq);
    }
    EquityResearch { samples: samples as u64, table }
}

/// One equity cell for a generic game: hero from `hero_pool` (draws its natural
/// count) vs `k` opponents from `opp_pool` (each drawing `opp_n`), `Game::award`.
fn equity_cell_generic(
    game: &dyn Game,
    hero_pool: &[[Card; 5]],
    opp_pool: &[[Card; 5]],
    opp_n: usize,
    k: usize,
    samples: usize,
    seed: u64,
) -> f64 {
    if hero_pool.is_empty() || opp_pool.is_empty() {
        return 0.0;
    }
    let mut rng = SplitMix64::new(seed);
    let mut share_sum = 0.0;
    let mut counted = 0u64;
    let draw_final = |hand: [Card; 5], n: usize, deck: &[Card], off: &mut usize| -> [Card; 5] {
        let mut kept = game.keep_given_draw(hand, n);
        for _ in 0..n {
            kept.push(deck[*off]);
            *off += 1;
        }
        [kept[0], kept[1], kept[2], kept[3], kept[4]]
    };
    for _ in 0..samples {
        let mut used = [false; 52];
        let hero = hero_pool[rng.below(hero_pool.len())];
        for c in &hero {
            used[c.index() as usize] = true;
        }
        let hero_n = game.natural_draw(game.pre_bucket(hero)).min(3);
        let mut opps: Vec<[Card; 5]> = Vec::with_capacity(k);
        let mut ok = true;
        for _ in 0..k {
            let mut tries = 0;
            loop {
                let v = opp_pool[rng.below(opp_pool.len())];
                if v.iter().all(|c| !used[c.index() as usize]) {
                    for c in &v {
                        used[c.index() as usize] = true;
                    }
                    opps.push(v);
                    break;
                }
                tries += 1;
                if tries > 60 {
                    ok = false;
                    break;
                }
            }
            if !ok {
                break;
            }
        }
        if !ok {
            continue;
        }
        let live: Vec<Card> = (0..52u8).filter(|&i| !used[i as usize]).map(Card::from_index).collect();
        let mut deck = live;
        let total = hero_n + k * opp_n;
        for i in 0..total {
            let j = i + rng.below(deck.len() - i);
            deck.swap(i, j);
        }
        let mut off = 0;
        let mut finals: Vec<[Card; 5]> = Vec::with_capacity(k + 1);
        finals.push(draw_final(hero, hero_n, &deck, &mut off));
        for &v in &opps {
            finals.push(draw_final(v, opp_n, &deck, &mut off));
        }
        let shares = game.award(&finals);
        share_sum += shares[0];
        counted += 1;
    }
    if counted == 0 {
        0.0
    } else {
        share_sum / counted as f64
    }
}

/// Build the equity research table for K=1..3 opponents and opponent draws 0..3.
pub fn equity_research(samples: usize, base_seed: u64) -> EquityResearch {
    let pools = build_pools();
    let opp_draw_slugs = ["pat", "draw1", "draw2", "draw3"];

    // Flatten all (class, k, n) cells and compute them in parallel (each cell is
    // independent and uses a deterministic per-cell seed).
    struct Cell {
        hc: HandClass,
        k: usize,
        n: usize,
    }
    let mut cells = Vec::new();
    for hc in HandClass::ALL {
        for k in 1..=3usize {
            for n in 0..opp_draw_slugs.len() {
                cells.push(Cell { hc, k, n });
            }
        }
    }
    let results: Vec<(HandClass, usize, usize, f64)> = cells
        .par_iter()
        .map(|c| {
            let seed = base_seed
                ^ ((c.hc.index() as u64) << 32)
                ^ ((c.k as u64) << 16)
                ^ (c.n as u64).wrapping_mul(0x9E37_79B9);
            let eq = equity_cell(&pools, c.hc, c.k, c.n, samples, seed);
            (c.hc, c.k, c.n, round4(eq))
        })
        .collect();

    let mut table: BTreeMap<String, BTreeMap<String, BTreeMap<String, f64>>> = BTreeMap::new();
    for (hc, k, n, eq) in results {
        table
            .entry(hc.slug().to_string())
            .or_default()
            .entry(k.to_string())
            .or_default()
            .insert(opp_draw_slugs[n].to_string(), eq);
    }

    EquityResearch {
        samples: samples as u64,
        table,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_draw_counts() {
        assert_eq!(natural_n(HandClass::Pat7), 0);
        assert_eq!(natural_n(HandClass::Draw1To7), 1);
        assert_eq!(natural_n(HandClass::Draw2Strong), 2);
        assert_eq!(natural_n(HandClass::Draw3Plus), 3);
    }

    #[test]
    fn quick_keep_picks_low_base() {
        // K-7-5-4-2 keeping 4 should drop the king.
        let hand = [
            Card::new(13, 0), // K
            Card::new(7, 1),
            Card::new(5, 2),
            Card::new(4, 3),
            Card::new(2, 0),
        ];
        let kept = quick_keep(hand, 4);
        assert_eq!(kept.len(), 4);
        assert!(!kept.iter().any(|c| c.rank() == 13), "should drop the king");
    }

    #[test]
    fn equity_degrades_with_more_opponents_and_weaker_villains() {
        // small-sample smoke test (kept cheap)
        let pools = build_pools();
        // pat 7 vs one pat opponent vs vs three drawing opponents
        let strong_vs_1pat = equity_cell(&pools, HandClass::Pat7, 1, 0, 3000, 1);
        let strong_vs_3pat = equity_cell(&pools, HandClass::Pat7, 3, 0, 3000, 2);
        let strong_vs_1draw3 = equity_cell(&pools, HandClass::Pat7, 1, 3, 3000, 3);
        // more opponents -> less equity
        assert!(strong_vs_3pat < strong_vs_1pat);
        // vs a weak (3-card) drawer, a pat 7 should dominate heads-up
        assert!(strong_vs_1draw3 > 0.8);
        assert!(strong_vs_1pat > 0.5);
    }
}
