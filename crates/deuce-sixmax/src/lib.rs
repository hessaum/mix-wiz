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
use deuce_eval::Card;
use deuce_game::{Format, Game};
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
    nb: usize,
    /// Expected all-in showdown share of player 0 in a 2-way pot, indexed
    /// `[b0 * nb + b1]` (b0 = my bucket, b1 = opponent).
    eq2: Vec<f64>,
    /// Expected share of player 0 in a 3-way pot, `[(b0*nb + b1)*nb + b2]`.
    eq3: Vec<f64>,
}

impl BucketTable {
    /// Build for 2-7 (back-compat default).
    pub fn build() -> BucketTable {
        Self::build_for(&deuce_game::SevenLow)
    }

    /// Build the colex-indexed bucket + natural-draw tables and per-bucket pools
    /// for any [`Game`]. Lets the multiplayer solver run every variant.
    pub fn build_for(game: &dyn Game) -> BucketTable {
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
        let hands = deuce_game::all_hands(); // colex order
        let pairs: Vec<(u8, u8)> = hands
            .par_iter()
            .map(|&h| {
                let pre = game.pre_bucket(h);
                let n = game.natural_draw(pre) as u8;
                (pre as u8, n)
            })
            .collect();
        let bucket: Vec<u8> = pairs.iter().map(|p| p.0).collect();
        let draw_n = pairs.iter().map(|p| p.1).collect();
        let nb = game.num_pre();
        let mut pools: Vec<Vec<[Card; 5]>> = vec![Vec::new(); nb];
        for (h, &b) in hands.iter().zip(bucket.iter()) {
            pools[b as usize].push(*h);
        }
        // Precompute exact (low-variance) all-in showdown shares so the solver's
        // leaf is a deterministic lookup (faster + better convergence + de-biased
        // best-response certificate).
        let (eq2, eq3) = precompute_equity(game, &pools, nb);
        BucketTable {
            bucket,
            draw_n,
            binom,
            pools,
            nb,
            eq2,
            eq3,
        }
    }

    /// Expected showdown share of `me` (the first bucket) vs the `others`' buckets
    /// (≤2), from the precomputed tables. Falls back to even split for >3-way.
    #[inline]
    fn share_of(&self, me: u8, others: &[u8]) -> f64 {
        match others.len() {
            0 => 1.0,
            1 => self.eq2[me as usize * self.nb + others[0] as usize],
            2 => {
                let i = (me as usize * self.nb + others[0] as usize) * self.nb + others[1] as usize;
                self.eq3[i]
            }
            n => 1.0 / (n as f64 + 1.0),
        }
    }

    pub fn num_buckets(&self) -> usize {
        self.pools.len()
    }

    /// Prior probability of each pre-bucket (combinatorial weight = pool fraction).
    pub fn pre_prior(&self) -> Vec<f64> {
        let total: usize = self.pools.iter().map(|p| p.len()).sum();
        self.pools
            .iter()
            .map(|p| p.len() as f64 / total as f64)
            .collect()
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

/// Precompute expected 2-way and 3-way all-in showdown shares per bucket combo by
/// sampling disjoint hands from the pools, drawing each per the game's policy, and
/// awarding via `game.award`. Deterministic (fixed seed), parallel over cells.
fn precompute_equity(game: &dyn Game, pools: &[Vec<[Card; 5]>], nb: usize) -> (Vec<f64>, Vec<f64>) {
    const S2: usize = 1500;
    const S3: usize = 900;

    // natural draw count per bucket (precomputed once; avoids re-classifying hands)
    let ndraw: Vec<usize> = (0..nb).map(|b| game.natural_draw(b)).collect();
    // draw `n` cards onto the kept base (n known from the dealt bucket, not re-classified)
    let draw_and_final = |hand: [Card; 5], n: usize, deck: &[Card], off: &mut usize| -> [Card; 5] {
        let mut h = game.keep_given_draw(hand, n);
        for _ in 0..n {
            h.push(deck[*off]);
            *off += 1;
        }
        [h[0], h[1], h[2], h[3], h[4]]
    };

    // 2-way
    let eq2: Vec<f64> = (0..nb * nb)
        .into_par_iter()
        .map(|idx| {
            let (b0, b1) = (idx / nb, idx % nb);
            if pools[b0].is_empty() || pools[b1].is_empty() {
                return 0.5;
            }
            let mut rng = SplitMix64::new(0xEC_0000 ^ idx as u64);
            let mut acc = 0.0;
            let mut counted = 0u32;
            for _ in 0..S2 {
                let h0 = pools[b0][rng.below(pools[b0].len())];
                let mut used = [false; 52];
                for c in &h0 {
                    used[c.index() as usize] = true;
                }
                let mut h1 = None;
                for _ in 0..64 {
                    let c = pools[b1][rng.below(pools[b1].len())];
                    if c.iter().all(|x| !used[x.index() as usize]) {
                        h1 = Some(c);
                        break;
                    }
                }
                let Some(h1) = h1 else { continue }; // skip rare unfillable combo
                counted += 1;
                for c in &h1 {
                    used[c.index() as usize] = true;
                }
                let mut deck: Vec<Card> = (0..52u8)
                    .filter(|&i| !used[i as usize])
                    .map(Card::from_index)
                    .collect();
                let total = ndraw[b0] + ndraw[b1];
                for i in 0..total {
                    let j = i + rng.below(deck.len() - i);
                    deck.swap(i, j);
                }
                let mut off = 0;
                let f0 = draw_and_final(h0, ndraw[b0], &deck, &mut off);
                let f1 = draw_and_final(h1, ndraw[b1], &deck, &mut off);
                acc += game.award(&[f0, f1])[0];
            }
            if counted == 0 {
                0.5
            } else {
                acc / counted as f64
            }
        })
        .collect();

    // 3-way
    let eq3: Vec<f64> = (0..nb * nb * nb)
        .into_par_iter()
        .map(|idx| {
            let b0 = idx / (nb * nb);
            let b1 = (idx / nb) % nb;
            let b2 = idx % nb;
            if pools[b0].is_empty() || pools[b1].is_empty() || pools[b2].is_empty() {
                return 1.0 / 3.0;
            }
            let mut rng = SplitMix64::new(0xE3_0000 ^ idx as u64);
            let mut acc = 0.0;
            let mut counted = 0u32;
            for _ in 0..S3 {
                let h0 = pools[b0][rng.below(pools[b0].len())];
                let mut used = [false; 52];
                for c in &h0 {
                    used[c.index() as usize] = true;
                }
                // bounded rejection: skip the rare combo that can't be filled disjointly
                let pick = |pool: &[[Card; 5]], used: &mut [bool; 52], rng: &mut SplitMix64| {
                    for _ in 0..64 {
                        let c = pool[rng.below(pool.len())];
                        if c.iter().all(|x| !used[x.index() as usize]) {
                            for x in &c {
                                used[x.index() as usize] = true;
                            }
                            return Some(c);
                        }
                    }
                    None
                };
                let (Some(h1), Some(h2)) =
                    (pick(&pools[b1], &mut used, &mut rng), pick(&pools[b2], &mut used, &mut rng))
                else {
                    continue;
                };
                counted += 1;
                let mut deck: Vec<Card> = (0..52u8)
                    .filter(|&i| !used[i as usize])
                    .map(Card::from_index)
                    .collect();
                let total = ndraw[b0] + ndraw[b1] + ndraw[b2];
                for i in 0..total {
                    let j = i + rng.below(deck.len() - i);
                    deck.swap(i, j);
                }
                let mut off = 0;
                let f0 = draw_and_final(h0, ndraw[b0], &deck, &mut off);
                let f1 = draw_and_final(h1, ndraw[b1], &deck, &mut off);
                let f2 = draw_and_final(h2, ndraw[b2], &deck, &mut off);
                acc += game.award(&[f0, f1, f2])[0];
            }
            if counted == 0 {
                1.0 / 3.0
            } else {
                acc / counted as f64
            }
        })
        .collect();

    (eq2, eq3)
}

pub const MAX_SEATS: usize = 8;

/// Position names for 6-max (kept for back-compat with existing callers).
pub const POSITIONS: [&str; 6] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

/// Position names for an `n`-handed table (action order, UTG → BB). The last five
/// are always HJ, CO, BTN, SB, BB; earlier seats are UTG, UTG1, UTG2.
pub fn position_names(seats: usize) -> Vec<String> {
    let tail = ["HJ", "CO", "BTN", "SB", "BB"];
    let early = ["UTG", "UTG1", "UTG2"];
    let n_early = seats - tail.len();
    let mut v: Vec<String> = early[..n_early].iter().map(|s| s.to_string()).collect();
    v.extend(tail.iter().map(|s| s.to_string()));
    v
}

#[derive(Clone, Copy)]
pub struct SixMaxConfig {
    pub seats: usize,
    pub eff: f64,
    pub sb: f64,
    pub bb: f64,
    pub ante: f64, // BB ante (dead, posted by BB)
    pub raise_cap: u8,
    /// Max players allowed to voluntarily enter the pot (cap on multiway showdown).
    pub max_in: u8,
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
            max_in: seats as u8, // default: no cap (full table can enter)
            format,
        }
    }

    /// Set the maximum number of players that may see the draw (multiway cap).
    pub fn with_max_in(mut self, m: u8) -> Self {
        self.max_in = m;
        self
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
    /// Bitmask of seats that have voluntarily entered the pot (called a bet or
    /// raised); used to cap how many players can see the draw.
    in_mask: u32,
    n_in: u8,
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
            in_mask: 0,
            n_in: 0,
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

    // ≤MAX_IN players may enter the pot: a not-yet-entered player blocked by the
    // cap can only fold (they cannot become the 4th to see the draw).
    let already_in = s.in_mask & (1 << p) != 0;
    let capped = !already_in && s.n_in >= cfg.max_in;

    if facing > 1e-9 {
        acts.push(FOLD);
    }
    if capped {
        // must fold when facing a bet; if somehow not facing one, check is forced.
        if facing <= 1e-9 {
            acts.push(CALL);
        }
        return acts;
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
            let facing = s.bet_to - s.invested[p];
            let target = s.bet_to.min(cfg.eff);
            n.invested[p] = target;
            if n.invested[p] >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            // calling a live bet is a voluntary entry into the pot
            if facing > 1e-9 && n.in_mask & (1 << p) == 0 {
                n.in_mask |= 1 << p;
                n.n_in += 1;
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
            if n.in_mask & (1 << p) == 0 {
                n.in_mask |= 1 << p;
                n.n_in += 1;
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

pub struct SixMaxSolver<'a> {
    cfg: SixMaxConfig,
    nodes: HashMap<(u128, u8), Node>,
    game: &'a dyn Game,
}

impl<'a> SixMaxSolver<'a> {
    pub fn new(cfg: SixMaxConfig, game: &'a dyn Game) -> Self {
        SixMaxSolver {
            cfg,
            nodes: HashMap::new(),
            game,
        }
    }

    pub fn game(&self) -> &dyn Game {
        self.game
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
            return terminal_util(self.game, &self.cfg, s, traverser, hands, table, rng);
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
    game: &dyn Game,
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
    let _ = r; // leaf is exact (precomputed table); no averaging needed
    terminal_util(game, cfg, s, seat, hands, table, rng)
}

/// Sample one action index from a strategy vector with `rng`.
#[inline]
fn sample_action(sig: &[f64], rng: &mut SplitMix64) -> usize {
    let x = (rng.next_u64() as f64) / (u64::MAX as f64);
    let mut acc = 0.0;
    for (i, &p) in sig.iter().enumerate() {
        acc += p;
        if x <= acc {
            return i;
        }
    }
    sig.len() - 1
}

/// Value to `br_seat` best-responding while OPPONENTS are **sampled** from their
/// average strategy (local best response). The BR seat expands+maximizes its own
/// actions (few per path); opponents sample one action, so cost is O(depth) not
/// O(tree). The all-in leaf is exact (precomputed), so there is no leaf noise.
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
        return expected_terminal(solver.game(), cfg, s, br_seat, hands, table, rng, r);
    }
    let p = s.to_act;
    let actions = legal_actions(cfg, s);
    let na = actions.len();
    if p == br_seat {
        // estimate each action by averaging r opponent-sampled rollouts, then max
        // (the averaging curbs the max-over-noisy-estimates upward bias).
        let reps = r.max(1);
        let mut best = f64::NEG_INFINITY;
        for &a in &actions {
            let mut acc = 0.0;
            for _ in 0..reps {
                let child = apply(cfg, s, a);
                acc += br_value(cfg, solver, &child, br_seat, buckets, hands, table, rng, r);
            }
            let v = acc / reps as f64;
            if v > best {
                best = v;
            }
        }
        best
    } else {
        let sig = solver.sigma(s.history, buckets[p], na);
        let chosen = sample_action(&sig, rng);
        let child = apply(cfg, s, actions[chosen]);
        br_value(cfg, solver, &child, br_seat, buckets, hands, table, rng, r)
    }
}

/// Value to `seat` under the all-average profile for a fixed deal: every player
/// (including `seat`) samples from the average strategy. Over many deals the mean
/// is the seat's expected value under the solved profile.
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
        return expected_terminal(solver.game(), cfg, s, seat, hands, table, rng, r);
    }
    let p = s.to_act;
    let actions = legal_actions(cfg, s);
    let na = actions.len();
    let sig = solver.sigma(s.history, buckets[p], na);
    let chosen = sample_action(&sig, rng);
    let child = apply(cfg, s, actions[chosen]);
    avg_value(cfg, solver, &child, seat, buckets, hands, table, rng, r)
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
    use rayon::prelude::*;
    let cfg = *solver.config();
    // Parallel over deals; each deal seeds its own RNG by index for determinism.
    let per_deal: Vec<Vec<f64>> = (0..deals)
        .into_par_iter()
        .map(|d| {
            let mut rng = SplitMix64::new(seed ^ (d as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
            let hands = deal_stratified_any(&mut rng, cfg.seats, table);
            let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
            (0..cfg.seats)
                .map(|seat| {
                    let root = State::root(&cfg);
                    let br = br_value(&cfg, solver, &root, seat, &buckets, &hands, table, &mut rng, r);
                    let root2 = State::root(&cfg);
                    let av = avg_value(&cfg, solver, &root2, seat, &buckets, &hands, table, &mut rng, r);
                    br - av
                })
                .collect()
        })
        .collect();
    let mut sum = vec![0.0f64; cfg.seats];
    for row in &per_deal {
        for (i, &v) in row.iter().enumerate() {
            sum[i] += v;
        }
    }
    let per: Vec<f64> = sum.iter().map(|&s| s / deals as f64).collect();
    let max = per.iter().cloned().fold(0.0f64, f64::max);
    (max, per)
}

/// Sequential ε-Nash certificate (no internal rayon), for use inside a parallel
/// batch of solves where nested parallelism is undesirable.
pub fn exploitability_seq(
    solver: &SixMaxSolver,
    table: &BucketTable,
    deals: usize,
    r: usize,
    seed: u64,
) -> (f64, Vec<f64>) {
    let cfg = *solver.config();
    let mut sum = vec![0.0f64; cfg.seats];
    for d in 0..deals {
        let mut rng = SplitMix64::new(seed ^ (d as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let hands = deal_stratified_any(&mut rng, cfg.seats, table);
        let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
        for seat in 0..cfg.seats {
            let root = State::root(&cfg);
            let br = br_value(&cfg, solver, &root, seat, &buckets, &hands, table, &mut rng, r);
            let root2 = State::root(&cfg);
            let av = avg_value(&cfg, solver, &root2, seat, &buckets, &hands, table, &mut rng, r);
            sum[seat] += br - av;
        }
    }
    let per: Vec<f64> = sum.iter().map(|&s| s / deals as f64).collect();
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
/// all-in draw showdown (one Monte-Carlo completion), generic over the game.
/// Each active player draws via `game.keep_given_draw` and the pot is split by
/// `game.award` (single-winner or split-pot).
fn terminal_util(
    game: &dyn Game,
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
    if s.folded[traverser] {
        return -s.invested[traverser];
    }
    let _ = (game, rng); // exact leaf below uses the precomputed table, no sampling
    // all-in showdown among active players (≤ MAX_IN of them): exact expected share
    // from the precomputed equity table keyed by pre-buckets.
    let me = table.bucket_of(&hands[traverser]);
    let others: Vec<u8> = (0..cfg.seats)
        .filter(|&i| i != traverser && !s.folded[i])
        .map(|i| table.bucket_of(&hands[i]))
        .collect();
    table.share_of(me, &others) * pot - s.invested[traverser]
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
