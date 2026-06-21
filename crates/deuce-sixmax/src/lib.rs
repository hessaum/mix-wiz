//! Multiplayer (2..=6) preflop (pre-draw) GTO solver for 2-7 Single Draw via
//! external-sampling MCCFR.
//!
//! Models the full positional pre-draw betting tree: every seat acts in turn with
//! a capped raise ladder (fold / call / raise → 3-bet / 4-bet / 5-bet-jam), so all
//! permutations of preflop action are covered. When betting closes the pot is an
//! all-in equity showdown: each active player draws optimally and the lowest hand
//! wins (one Monte-Carlo completion per terminal visit, unbiased in expectation).
//!
//! **Honest scope:** CFR in >2 players approximates a strong equilibrium (it is not
//! a provable Nash for N>2), and the all-in-equity leaf omits post-draw betting
//! (high fidelity short, approximate deep). The card deal and draws are seeded, so
//! a given (config, iters, seed) is reproducible.

use deuce_abstract::SplitMix64;
use deuce_eval::{eval5, Card};
use deuce_game::analysis::quick_keep;
use deuce_game::{classify_refined, Format};
use rayon::prelude::*;
use std::collections::HashMap;

/// Precomputed hand -> (refined bucket, natural draw count) lookup, indexed by the
/// colexicographic rank of the 5-card combination. Built once and shared across
/// solves so MCCFR iterations avoid re-classifying hands (the dominant cost).
pub struct BucketTable {
    bucket: Vec<u8>,
    draw_n: Vec<u8>,
    binom: [[u32; 6]; 53],
    /// hands grouped by refined bucket index, for stratified sampling.
    pools: Vec<Vec<[Card; 5]>>,
}

impl BucketTable {
    pub fn build() -> BucketTable {
        let mut binom = [[0u32; 6]; 53];
        for n in 0..53usize {
            binom[n][0] = 1;
            for k in 1..6usize {
                let mut v = 0u64;
                if n > 0 {
                    v = binom[n - 1][k] as u64 + binom[n - 1][k - 1] as u64;
                }
                binom[n][k] = v as u32;
            }
        }
        let hands = deuce_game::all_hands(); // lexicographic order
        // classify in parallel, preserving order
        let pairs: Vec<(u8, u8)> = hands
            .par_iter()
            .map(|&h| {
                let pre = classify_refined(h);
                let n = deuce_game::analysis::natural_n(pre.display_class()) as u8;
                (pre.index() as u8, n)
            })
            .collect();
        // index by colex; all_hands is generated in ascending-combination order,
        // which equals colex order, so we can index directly.
        let bucket: Vec<u8> = pairs.iter().map(|p| p.0).collect();
        let draw_n = pairs.iter().map(|p| p.1).collect();
        let nbuckets = deuce_game::PreBucket::ALL.len();
        let mut pools: Vec<Vec<[Card; 5]>> = vec![Vec::new(); nbuckets];
        for (h, &b) in hands.iter().zip(bucket.iter()) {
            pools[b as usize].push(*h);
        }
        BucketTable {
            bucket,
            draw_n,
            binom,
            pools,
        }
    }

    pub fn num_buckets(&self) -> usize {
        self.pools.len()
    }

    #[inline]
    fn colex(&self, hand: &[Card; 5]) -> usize {
        let mut idx = [
            hand[0].index() as usize,
            hand[1].index() as usize,
            hand[2].index() as usize,
            hand[3].index() as usize,
            hand[4].index() as usize,
        ];
        idx.sort_unstable();
        let mut r = 0u32;
        for k in 0..5 {
            r += self.binom[idx[k]][k + 1];
        }
        r as usize
    }

    #[inline]
    pub fn bucket_of(&self, hand: &[Card; 5]) -> u8 {
        self.bucket[self.colex(hand)]
    }
    #[inline]
    pub fn draw_n_of(&self, hand: &[Card; 5]) -> usize {
        self.draw_n[self.colex(hand)] as usize
    }
}

pub const MAX_SEATS: usize = 6;

/// Position names for 6-max (action order UTG → BB).
pub const POSITIONS: [&str; MAX_SEATS] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

#[derive(Clone, Copy)]
pub struct SixMaxConfig {
    pub seats: usize,
    pub eff: f64,
    pub sb: f64,
    pub bb: f64,
    pub ante: f64, // BB ante (dead, posted by BB)
    pub raise_cap: u8,
    pub format: Format,
}

impl SixMaxConfig {
    pub fn new(format: Format, seats: usize, eff: u32) -> Self {
        SixMaxConfig {
            seats,
            eff: eff as f64,
            sb: 0.5,
            bb: 1.0,
            ante: match format {
                Format::Mtt => 1.0,
                Format::Cash => 0.0,
            },
            raise_cap: 4, // open, 3bet, 4bet, 5bet-jam
            format,
        }
    }

    fn sb_seat(&self) -> usize {
        self.seats - 2
    }
    fn bb_seat(&self) -> usize {
        self.seats - 1
    }
}

const FOLD: usize = 0;
const CALL: usize = 1;
const RAISE: usize = 2;

#[derive(Clone)]
struct State {
    invested: [f64; MAX_SEATS],
    folded: [bool; MAX_SEATS],
    allin: [bool; MAX_SEATS],
    to_act: usize,
    bet_to: f64,
    raises: u8,
    num_active: usize,
    num_to_act: i32,
    history: u128,
}

impl State {
    fn root(cfg: &SixMaxConfig) -> State {
        let mut invested = [0.0; MAX_SEATS];
        invested[cfg.sb_seat()] = cfg.sb;
        invested[cfg.bb_seat()] = cfg.bb + cfg.ante; // ante folded into BB's commit
        State {
            invested,
            folded: [false; MAX_SEATS],
            allin: [false; MAX_SEATS],
            to_act: 0, // UTG
            bet_to: cfg.bb,
            raises: 0,
            num_active: cfg.seats,
            num_to_act: cfg.seats as i32,
            history: 1,
        }
    }

    fn pot(&self, cfg: &SixMaxConfig) -> f64 {
        (0..cfg.seats).map(|i| self.invested[i]).sum()
    }
}

/// Next raise "to" amount for the given raise count (capped to all-in).
fn raise_to(cfg: &SixMaxConfig, raises: u8, bet_to: f64) -> f64 {
    let target = if raises == 0 {
        2.5 // open
    } else {
        bet_to * 2.5 // each subsequent raise ~2.5x the prior "to"
    };
    target.min(cfg.eff).max(bet_to)
}

/// Legal actions at the current state (indices into [fold, call, raise]).
///
/// Open-limping is disallowed (no GTO 2-7 open-limps): when no one has raised yet,
/// a non-big-blind player may only fold or raise. The big blind with its option
/// may check (call) or raise. Once there is a raise, calling is allowed normally.
fn legal_actions(cfg: &SixMaxConfig, s: &State) -> Vec<usize> {
    let p = s.to_act;
    let mut acts = Vec::with_capacity(3);
    let facing = s.bet_to - s.invested[p];
    let no_raise_yet = s.raises == 0;
    let is_bb = p == cfg.bb_seat();

    if facing > 1e-9 {
        acts.push(FOLD);
    }
    // CALL/check: not allowed as an open-limp (no raise yet and not the BB option).
    if !(no_raise_yet && !is_bb) {
        acts.push(CALL);
    }
    // Raise if under the cap and there is room above the current bet.
    if s.raises < cfg.raise_cap && cfg.eff > s.bet_to + 1e-9 {
        acts.push(RAISE);
    }
    acts
}

fn next_actor(cfg: &SixMaxConfig, s: &State, from: usize) -> Option<usize> {
    for step in 1..=cfg.seats {
        let q = (from + step) % cfg.seats;
        if !s.folded[q] && !s.allin[q] {
            return Some(q);
        }
    }
    None
}

fn apply(cfg: &SixMaxConfig, s: &State, action: usize) -> State {
    let mut n = s.clone();
    let p = s.to_act;
    n.history = s.history * 4 + (action as u128 + 1);
    match action {
        FOLD => {
            n.folded[p] = true;
            n.num_active -= 1;
            n.num_to_act -= 1;
        }
        CALL => {
            let target = s.bet_to.min(cfg.eff);
            n.invested[p] = target;
            if n.invested[p] >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            n.num_to_act -= 1;
        }
        RAISE => {
            let to = raise_to(cfg, s.raises, s.bet_to);
            n.invested[p] = to;
            n.bet_to = to;
            n.raises += 1;
            if to >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            // everyone else still able to act must respond
            let mut cnt = 0i32;
            for q in 0..cfg.seats {
                if q != p && !n.folded[q] && !n.allin[q] {
                    cnt += 1;
                }
            }
            n.num_to_act = cnt;
        }
        _ => unreachable!(),
    }
    if let Some(next) = next_actor(cfg, &n, p) {
        n.to_act = next;
    }
    n
}

fn is_terminal(s: &State) -> bool {
    s.num_active <= 1 || s.num_to_act <= 0
}

/// Per-infoset MCCFR accumulators.
#[derive(Default, Clone)]
struct Node {
    regret: Vec<f64>,
    strat_sum: Vec<f64>,
}

fn regret_match(regret: &[f64]) -> Vec<f64> {
    let n = regret.len();
    let pos: Vec<f64> = regret.iter().map(|&r| r.max(0.0)).collect();
    let sum: f64 = pos.iter().sum();
    if sum > 0.0 {
        pos.iter().map(|&r| r / sum).collect()
    } else {
        vec![1.0 / n as f64; n]
    }
}

pub struct SixMaxSolver {
    cfg: SixMaxConfig,
    nodes: HashMap<(u128, u8), Node>,
}

impl SixMaxSolver {
    pub fn new(cfg: SixMaxConfig) -> Self {
        SixMaxSolver {
            cfg,
            nodes: HashMap::new(),
        }
    }

    /// Run `iters` external-sampling MCCFR iterations.
    ///
    /// Uses **stratified traverser-bucket sampling**: the traverser rotates over
    /// seats and its private hand is forced to cycle uniformly over all buckets, so
    /// rare-but-strong classes (e.g. pat 7s, 0.16% of hands) train as often as
    /// common ones. This only changes *how often* each regret is updated, not the
    /// update's expectation (opponents are still dealt by frequency), so it is
    /// unbiased while dramatically improving convergence on rare buckets.
    pub fn solve(&mut self, table: &BucketTable, iters: u64, seed: u64) {
        let mut rng = SplitMix64::new(seed);
        let nb = table.num_buckets();
        for t in 0..iters {
            let traverser = (t as usize) % self.cfg.seats;
            let target_bucket = ((t as usize) / self.cfg.seats) % nb;
            let hands = deal_stratified(&mut rng, self.cfg.seats, traverser, target_bucket, table);
            let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
            let root = State::root(&self.cfg);
            // Linear CFR+: weight iteration t's contribution by (t+1), which makes
            // later (better-trained) iterations dominate and accelerates
            // convergence on the rarely-reached late-position nodes.
            let weight = (t + 1) as f64;
            self.es(&root, traverser, &hands, &buckets, table, weight, &mut rng);
        }
    }

    fn es(
        &mut self,
        s: &State,
        traverser: usize,
        hands: &[[Card; 5]],
        buckets: &[u8],
        table: &BucketTable,
        weight: f64,
        rng: &mut SplitMix64,
    ) -> f64 {
        if is_terminal(s) {
            return terminal_util(&self.cfg, s, traverser, hands, table, rng);
        }
        let p = s.to_act;
        let actions = legal_actions(&self.cfg, s);
        let na = actions.len();
        let key = (s.history, buckets[p]);

        let strat = {
            let node = self
                .nodes
                .entry(key)
                .or_insert_with(|| Node {
                    regret: vec![0.0; na],
                    strat_sum: vec![0.0; na],
                });
            if node.regret.len() != na {
                node.regret = vec![0.0; na];
                node.strat_sum = vec![0.0; na];
            }
            regret_match(&node.regret)
        };

        if p == traverser {
            let mut util = vec![0.0; na];
            let mut node_util = 0.0;
            for (i, &a) in actions.iter().enumerate() {
                let child = apply(&self.cfg, s, a);
                util[i] = self.es(&child, traverser, hands, buckets, table, weight, rng);
                node_util += strat[i] * util[i];
            }
            let node = self.nodes.get_mut(&key).unwrap();
            for i in 0..na {
                // Linear CFR+: weight the regret increment by the iteration weight.
                node.regret[i] = (node.regret[i] + weight * (util[i] - node_util)).max(0.0);
            }
            node_util
        } else {
            // accumulate average strategy (linear-weighted), sample one action
            {
                let node = self.nodes.get_mut(&key).unwrap();
                for i in 0..na {
                    node.strat_sum[i] += weight * strat[i];
                }
            }
            let r = (rng.next_u64() as f64) / (u64::MAX as f64);
            let mut acc = 0.0;
            let mut chosen = na - 1;
            for i in 0..na {
                acc += strat[i];
                if r <= acc {
                    chosen = i;
                    break;
                }
            }
            let child = apply(&self.cfg, s, actions[chosen]);
            self.es(&child, traverser, hands, buckets, table, weight, rng)
        }
    }

    /// Average strategy for an infoset, or `None` if unseen.
    pub fn avg_strategy(&self, history: u128, bucket: u8) -> Option<Vec<f64>> {
        self.nodes.get(&(history, bucket)).map(|n| {
            let sum: f64 = n.strat_sum.iter().sum();
            if sum > 0.0 {
                n.strat_sum.iter().map(|&x| x / sum).collect()
            } else {
                vec![1.0 / n.strat_sum.len() as f64; n.strat_sum.len()]
            }
        })
    }

    pub fn config(&self) -> &SixMaxConfig {
        &self.cfg
    }

    pub fn num_infosets(&self) -> usize {
        self.nodes.len()
    }

    /// Average strategy at an infoset for a given number of legal actions; falls
    /// back to uniform if the node was never visited (deep/rare nodes).
    fn sigma(&self, history: u128, bucket: u8, na: usize) -> Vec<f64> {
        match self.avg_strategy(history, bucket) {
            Some(s) if s.len() == na => s,
            _ => vec![1.0 / na as f64; na],
        }
    }
}

/// Expected payoff (bb) to `seat` at a terminal state for a fixed deal, averaging
/// the all-in draw showdown over `r` completions (fold-outs are exact).
fn expected_terminal(
    cfg: &SixMaxConfig,
    s: &State,
    seat: usize,
    hands: &[[Card; 5]],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if s.num_active == 1 {
        let winner = (0..cfg.seats).find(|&i| !s.folded[i]).unwrap();
        let pot = s.pot(cfg);
        return if seat == winner {
            pot - s.invested[seat]
        } else {
            -s.invested[seat]
        };
    }
    if s.folded[seat] {
        return -s.invested[seat];
    }
    let mut acc = 0.0;
    for _ in 0..r {
        acc += terminal_util(cfg, s, seat, hands, table, rng);
    }
    acc / r as f64
}

/// Value to `br_seat` under (best-response for br_seat, average strategy for
/// others) for a fixed deal. Exact expectation over opponents' action mixes; the
/// all-in leaf is averaged over `r` draw completions.
fn br_value(
    cfg: &SixMaxConfig,
    solver: &SixMaxSolver,
    s: &State,
    br_seat: usize,
    buckets: &[u8],
    hands: &[[Card; 5]],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if is_terminal(s) {
        return expected_terminal(cfg, s, br_seat, hands, table, rng, r);
    }
    let p = s.to_act;
    let actions = legal_actions(cfg, s);
    let na = actions.len();
    if p == br_seat {
        // best response: pick the maximizing action
        let mut best = f64::NEG_INFINITY;
        for &a in &actions {
            let child = apply(cfg, s, a);
            let v = br_value(cfg, solver, &child, br_seat, buckets, hands, table, rng, r);
            if v > best {
                best = v;
            }
        }
        best
    } else {
        // opponent plays average strategy: exact expectation over its mix
        let sig = solver.sigma(s.history, buckets[p], na);
        let mut v = 0.0;
        for (i, &a) in actions.iter().enumerate() {
            if sig[i] <= 0.0 {
                continue;
            }
            let child = apply(cfg, s, a);
            v += sig[i] * br_value(cfg, solver, &child, br_seat, buckets, hands, table, rng, r);
        }
        v
    }
}

/// Value to `seat` under the all-average profile for a fixed deal.
fn avg_value(
    cfg: &SixMaxConfig,
    solver: &SixMaxSolver,
    s: &State,
    seat: usize,
    buckets: &[u8],
    hands: &[[Card; 5]],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if is_terminal(s) {
        return expected_terminal(cfg, s, seat, hands, table, rng, r);
    }
    let p = s.to_act;
    let actions = legal_actions(cfg, s);
    let na = actions.len();
    let sig = solver.sigma(s.history, buckets[p], na);
    let mut v = 0.0;
    for (i, &a) in actions.iter().enumerate() {
        if sig[i] <= 0.0 {
            continue;
        }
        let child = apply(cfg, s, a);
        v += sig[i] * avg_value(cfg, solver, &child, seat, buckets, hands, table, rng, r);
    }
    v
}

/// Per-seat ε-Nash certificate: the best-response gain (bb) of each seat against
/// the others' average strategies, estimated by Monte-Carlo over `deals` random
/// deals (the all-in leaf averaged over `r` draw completions per terminal).
///
/// Returns `(max_eps, per_seat_eps)` in big blinds. A small max ε certifies the
/// profile is an approximate Nash equilibrium: no seat can unilaterally gain more
/// than ~ε bb by deviating. (This is an exact-tree best response with a sampled
/// chance/showdown leaf, so ε is an MC estimate, not an a-priori bound.)
pub fn exploitability(
    solver: &SixMaxSolver,
    table: &BucketTable,
    deals: usize,
    r: usize,
    seed: u64,
) -> (f64, Vec<f64>) {
    let cfg = *solver.config();
    let mut rng = SplitMix64::new(seed);
    let mut br_sum = vec![0.0f64; cfg.seats];
    let mut av_sum = vec![0.0f64; cfg.seats];
    for _ in 0..deals {
        let hands = deal_stratified_any(&mut rng, cfg.seats, table);
        let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
        for seat in 0..cfg.seats {
            let root = State::root(&cfg);
            br_sum[seat] += br_value(&cfg, solver, &root, seat, &buckets, &hands, table, &mut rng, r);
            let root2 = State::root(&cfg);
            av_sum[seat] += avg_value(&cfg, solver, &root2, seat, &buckets, &hands, table, &mut rng, r);
        }
    }
    let per: Vec<f64> = (0..cfg.seats)
        .map(|i| (br_sum[i] - av_sum[i]) / deals as f64)
        .collect();
    let max = per.iter().cloned().fold(0.0f64, f64::max);
    (max, per)
}

/// Deal 6 random hands (no stratification), for unbiased exploitability sampling.
fn deal_stratified_any(rng: &mut SplitMix64, seats: usize, _table: &BucketTable) -> Vec<[Card; 5]> {
    let mut deck: Vec<Card> = (0..52u8).map(Card::from_index).collect();
    let need = seats * 5;
    for i in 0..need {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    (0..seats)
        .map(|s| {
            let o = s * 5;
            [deck[o], deck[o + 1], deck[o + 2], deck[o + 3], deck[o + 4]]
        })
        .collect()
}

/// Deal `seats` hands: the traverser's hand is forced to be a random member of
/// `target_bucket`'s pool; the other seats are dealt randomly from the remainder.
fn deal_stratified(
    rng: &mut SplitMix64,
    seats: usize,
    traverser: usize,
    target_bucket: usize,
    table: &BucketTable,
) -> Vec<[Card; 5]> {
    let mut used = [false; 52];
    let mut hands = vec![[Card::from_index(0); 5]; seats];

    let pool = &table.pools[target_bucket];
    let th = pool[rng.below(pool.len())];
    for c in &th {
        used[c.index() as usize] = true;
    }
    hands[traverser] = th;

    let mut deck: Vec<Card> = (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect();
    let need = (seats - 1) * 5;
    for i in 0..need {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    let mut off = 0;
    for s in 0..seats {
        if s == traverser {
            continue;
        }
        hands[s] = [deck[off], deck[off + 1], deck[off + 2], deck[off + 3], deck[off + 4]];
        off += 5;
    }
    hands
}

/// Utility (bb) to `traverser` at a terminal state: a fold-out award or an
/// all-in draw showdown (one Monte-Carlo completion).
fn terminal_util(
    cfg: &SixMaxConfig,
    s: &State,
    traverser: usize,
    hands: &[[Card; 5]],
    table: &BucketTable,
    rng: &mut SplitMix64,
) -> f64 {
    let pot = s.pot(cfg);
    if s.num_active == 1 {
        let winner = (0..cfg.seats).find(|&i| !s.folded[i]).unwrap();
        return if traverser == winner {
            pot - s.invested[traverser]
        } else {
            -s.invested[traverser]
        };
    }
    // showdown among active players: draw optimally, lowest 2-7 hand wins.
    let active: Vec<usize> = (0..cfg.seats).filter(|&i| !s.folded[i]).collect();
    // dead = all dealt cards
    let mut used = [false; 52];
    for &h in hands.iter() {
        for c in &h {
            used[c.index() as usize] = true;
        }
    }
    let mut deck: Vec<Card> = (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect();
    // build keeps + counts
    let mut keeps: Vec<Vec<Card>> = Vec::new();
    let mut counts: Vec<usize> = Vec::new();
    for &i in &active {
        let n = table.draw_n_of(&hands[i]);
        keeps.push(quick_keep(hands[i], 5 - n));
        counts.push(n);
    }
    let total: usize = counts.iter().sum();
    for i in 0..total {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    let mut off = 0;
    let mut best = u32::MAX;
    let mut codes = Vec::with_capacity(active.len());
    for k in 0..active.len() {
        let mut hand = keeps[k].clone();
        for _ in 0..counts[k] {
            hand.push(deck[off]);
            off += 1;
        }
        let code = eval5([hand[0], hand[1], hand[2], hand[3], hand[4]]).code();
        codes.push(code);
        if code < best {
            best = code;
        }
    }
    if s.folded[traverser] {
        return -s.invested[traverser];
    }
    let my_idx = active.iter().position(|&i| i == traverser).unwrap();
    let winners = codes.iter().filter(|&&c| c == best).count();
    if codes[my_idx] == best {
        pot / winners as f64 - s.invested[traverser]
    } else {
        -s.invested[traverser]
    }
}

/// The history code for the opening (RFI) decision of `seat`: all earlier seats
/// fold, then `seat` is to act. Used to read out each position's opening range.
pub fn rfi_history(seat: usize) -> u128 {
    let mut h: u128 = 1;
    for _ in 0..seat {
        h = h * 4 + (FOLD as u128 + 1);
    }
    h
}

/// Build a history code from an in-order sequence of action constants.
pub fn node_history(actions: &[usize]) -> u128 {
    let mut h: u128 = 1;
    for &a in actions {
        h = h * 4 + (a as u128 + 1);
    }
    h
}

/// History for the node where `responder` faces a single open from `opener`
/// (everyone between folds). `responder` must act after `opener`.
pub fn vs_open_history(opener: usize, responder: usize) -> u128 {
    let mut acts = Vec::new();
    for _ in 0..opener {
        acts.push(FOLD);
    }
    acts.push(RAISE); // opener opens
    for _ in (opener + 1)..responder {
        acts.push(FOLD);
    }
    node_history(&acts)
}

/// Action constants (exposed for read-out / labeling).
pub const A_FOLD: usize = FOLD;
pub const A_CALL: usize = CALL;
pub const A_RAISE: usize = RAISE;
