//! Deterministic vector CFR+ over a [`Tree`].
//!
//! Reach-probability vectors over each player's private buckets are carried down
//! the tree; values come back up the same way. Terminal payoffs are evaluated as
//! the reach-weighted expectation over the opponent's posterior (a matrix-vector
//! product), never bucket priors. A [`NodeBody::Transition`] remaps the acting
//! player's bucket space by a matrix on the way down and by its transpose on the
//! way up (the draw: pre-bucket -> post-bucket).
//!
//! No RNG, full chance enumeration, fixed iteration count, fixed traversal order
//! => bit-for-bit reproducible.

use deuce_game::tree::{NodeBody, NodeId, Tree};

/// Per-decision-node table layout (flat storage of regret / strategy sums).
struct Layout {
    /// Flat offset of each node's table (`usize::MAX` for non-decision nodes).
    offset: Vec<usize>,
    /// Number of actions at each decision node.
    nactions: Vec<usize>,
    /// Acting player's bucket dimension at each decision node.
    space: Vec<usize>,
    total: usize,
}

impl Layout {
    fn build(tree: &Tree) -> Layout {
        let n = tree.nodes.len();
        let mut offset = vec![usize::MAX; n];
        let mut nactions = vec![0usize; n];
        let mut space = vec![0usize; n];
        let mut total = 0usize;
        for (id, node) in tree.nodes.iter().enumerate() {
            if let NodeBody::Decision { player, children } = &node.body {
                let sp = node.space[*player];
                offset[id] = total;
                nactions[id] = children.len();
                space[id] = sp;
                total += sp * children.len();
            }
        }
        Layout {
            offset,
            nactions,
            space,
            total,
        }
    }
}

/// A solved strategy plus quality metrics.
#[derive(Clone, Debug)]
pub struct Solution {
    /// Average strategy, flat, same layout as regrets: `avg[offset[node] + b*na + a]`.
    pub avg: Vec<f64>,
    offset: Vec<usize>,
    nactions: Vec<usize>,
    space: Vec<usize>,
    /// Opener (player 0) EV at the root under the average strategy, in bb.
    pub opener_ev_bb: f64,
    /// Abstract-game exploitability (NashConv/2) in milli-big-blinds.
    pub exploitability_mbb: f64,
    pub iterations: u64,
}

impl Solution {
    /// Average strategy distribution over actions for `(node, bucket)`.
    pub fn strategy(&self, node: NodeId, bucket: usize) -> &[f64] {
        let off = self.offset[node] + bucket * self.nactions[node];
        &self.avg[off..off + self.nactions[node]]
    }

    pub fn nactions(&self, node: NodeId) -> usize {
        self.nactions[node]
    }

    pub fn acting_space(&self, node: NodeId) -> usize {
        self.space[node]
    }

    /// Display-purified copy: per (node, bucket) row, snap actions with
    /// probability < `thresh` to 0 and renormalize the survivors. This is the
    /// exact transform the web UI applies before display, so evaluating this
    /// profile with [`exploitability_of`] certifies the strategy users actually
    /// see (the raw `exploitability_mbb` only covers the un-purified mix).
    /// Degenerate rows (nothing survives the threshold) are left unchanged.
    pub fn purified(&self, thresh: f64) -> Solution {
        let mut out = self.clone();
        for node in 0..self.nactions.len() {
            let na = self.nactions[node];
            if na == 0 {
                continue;
            }
            for b in 0..self.space[node] {
                let off = self.offset[node] + b * na;
                let row = &mut out.avg[off..off + na];
                let kept: f64 = row.iter().copied().filter(|&v| v >= thresh).sum();
                if kept <= 0.0 {
                    continue;
                }
                for v in row.iter_mut() {
                    *v = if *v >= thresh { *v / kept } else { 0.0 };
                }
            }
        }
        out
    }
}

/// Abstract-game exploitability (NashConv/2, in mbb) of an arbitrary profile
/// `sol` on `tree` — used to re-certify a transformed (e.g. display-purified)
/// strategy. Exact tree walk, no sampling.
pub fn exploitability_of(tree: &Tree, sol: &Solution) -> f64 {
    let (v0, v1) = avg_values(tree, sol);
    let avg0 = dot(&tree.priors[0], &v0);
    let avg1 = dot(&tree.priors[1], &v1);
    let br0 = best_response(tree, sol, 0);
    let br1 = best_response(tree, sol, 1);
    (((br0 - avg0) + (br1 - avg1)) / 2.0) * 1000.0
}

/// The CFR+ solver state.
pub struct Cfr<'a> {
    tree: &'a Tree,
    layout: Layout,
    regret: Vec<f64>,
    strat_sum: Vec<f64>,
}

impl<'a> Cfr<'a> {
    pub fn new(tree: &'a Tree) -> Cfr<'a> {
        let layout = Layout::build(tree);
        let regret = vec![0.0; layout.total];
        let strat_sum = vec![0.0; layout.total];
        Cfr {
            tree,
            layout,
            regret,
            strat_sum,
        }
    }

    /// Current regret-matching strategy for a decision node, written into `out`
    /// (length `space * nactions`, row-major by bucket).
    fn current_strategy(&self, node: NodeId, out: &mut [f64]) {
        let na = self.layout.nactions[node];
        let sp = self.layout.space[node];
        let off = self.layout.offset[node];
        for b in 0..sp {
            let base = b * na;
            let mut sum = 0.0;
            for a in 0..na {
                let r = self.regret[off + base + a].max(0.0);
                out[base + a] = r;
                sum += r;
            }
            if sum > 0.0 {
                for a in 0..na {
                    out[base + a] /= sum;
                }
            } else {
                let u = 1.0 / na as f64;
                for a in 0..na {
                    out[base + a] = u;
                }
            }
        }
    }

    /// One CFR+ iteration. Uses *alternating* updates (the hallmark of CFR+):
    /// only `update`'s regrets/strategy-sums are written this pass, which gives
    /// the ~1/T convergence rate. `update` alternates each iteration.
    pub fn iterate(&mut self, t: u64) {
        let r0 = self.tree.priors[0].clone();
        let r1 = self.tree.priors[1].clone();
        let update = (t % 2) as usize;
        self.cfr(self.tree.root, &r0, &r1, t, update);
    }

    /// Returns `(v0, v1)`: counterfactual value vectors per player at `node`.
    /// Only player `update`'s tables are mutated.
    fn cfr(
        &mut self,
        id: NodeId,
        r0: &[f64],
        r1: &[f64],
        t: u64,
        update: usize,
    ) -> (Vec<f64>, Vec<f64>) {
        let node = &self.tree.nodes[id];
        match &node.body {
            NodeBody::Terminal { p0, p1 } => terminal_values(p0, p1, r0, r1),

            NodeBody::Transition {
                player,
                matrix,
                child,
            } => {
                let player = *player;
                let child = *child;
                let to_dim = self.tree.nodes[child].space[player];
                // forward: remap acting player's reach via matrix [from][to]
                let (cr0, cr1): (Vec<f64>, Vec<f64>) = if player == 0 {
                    (remap_forward(r0, matrix, to_dim), r1.to_vec())
                } else {
                    (r0.to_vec(), remap_forward(r1, matrix, to_dim))
                };
                let (cv0, cv1) = self.cfr(child, &cr0, &cr1, t, update);
                // backward: map acting player's value via matrix rows
                if player == 0 {
                    (remap_backward(&cv0, matrix), cv1)
                } else {
                    (cv0, remap_backward(&cv1, matrix))
                }
            }

            NodeBody::Decision { player, children } => {
                let player = *player;
                let children = children.clone();
                let na = children.len();
                let sp = node.space[player];

                let mut strat = vec![0.0; sp * na];
                self.current_strategy(id, &mut strat);

                let (own_reach, opp_reach): (&[f64], &[f64]) =
                    if player == 0 { (r0, r1) } else { (r1, r0) };

                // recurse per action with the acting player's reach scaled by sigma
                let mut child_v_own: Vec<Vec<f64>> = Vec::with_capacity(na); // [a][bucket]
                let mut acc_v_opp = vec![0.0; opp_reach.len()];
                for a in 0..na {
                    let mut reach_a = own_reach.to_vec();
                    for b in 0..sp {
                        reach_a[b] *= strat[b * na + a];
                    }
                    let (cv0, cv1) = if player == 0 {
                        self.cfr(children[a], &reach_a, opp_reach, t, update)
                    } else {
                        self.cfr(children[a], opp_reach, &reach_a, t, update)
                    };
                    let (v_own_a, v_opp_a) = if player == 0 { (cv0, cv1) } else { (cv1, cv0) };
                    for (k, x) in v_opp_a.iter().enumerate() {
                        acc_v_opp[k] += x;
                    }
                    child_v_own.push(v_own_a);
                }

                // own value = sum_a sigma * child_v_own[a]
                let mut v_own = vec![0.0; sp];
                for b in 0..sp {
                    for a in 0..na {
                        v_own[b] += strat[b * na + a] * child_v_own[a][b];
                    }
                }

                // regret + strategy-sum updates (only for the updating player)
                if player == update {
                    let off = self.layout.offset[id];
                    for b in 0..sp {
                        let base = b * na;
                        for a in 0..na {
                            let inc = child_v_own[a][b] - v_own[b];
                            let r = &mut self.regret[off + base + a];
                            *r = (*r + inc).max(0.0); // CFR+
                            self.strat_sum[off + base + a] +=
                                t as f64 * own_reach[b] * strat[base + a];
                        }
                    }
                }

                if player == 0 {
                    (v_own, acc_v_opp)
                } else {
                    (acc_v_opp, v_own)
                }
            }
        }
    }

    /// Extract the average strategy and compute quality metrics.
    pub fn finish(self, iterations: u64) -> Solution {
        let mut avg = vec![0.0; self.layout.total];
        for id in 0..self.tree.nodes.len() {
            if self.layout.offset[id] == usize::MAX {
                continue;
            }
            let na = self.layout.nactions[id];
            let sp = self.layout.space[id];
            let off = self.layout.offset[id];
            for b in 0..sp {
                let base = b * na;
                let mut sum = 0.0;
                for a in 0..na {
                    sum += self.strat_sum[off + base + a];
                }
                if sum > 0.0 {
                    for a in 0..na {
                        avg[off + base + a] = self.strat_sum[off + base + a] / sum;
                    }
                } else {
                    let u = 1.0 / na as f64;
                    for a in 0..na {
                        avg[off + base + a] = u;
                    }
                }
            }
        }

        let sol = Solution {
            avg,
            offset: self.layout.offset.clone(),
            nactions: self.layout.nactions.clone(),
            space: self.layout.space.clone(),
            opener_ev_bb: 0.0,
            exploitability_mbb: 0.0,
            iterations,
        };

        // opener EV under the average profile
        let (v0, _v1) = avg_values(self.tree, &sol);
        let opener_ev_bb = dot(&self.tree.priors[0], &v0);

        // exploitability: best response value for each player vs avg opponent
        let br0 = best_response(self.tree, &sol, 0);
        let br1 = best_response(self.tree, &sol, 1);
        // value of avg profile to each player
        let avg0 = opener_ev_bb;
        let (_w0, w1) = avg_values(self.tree, &sol);
        let avg1 = dot(&self.tree.priors[1], &w1);
        let nash_conv = (br0 - avg0) + (br1 - avg1);
        let exploitability_mbb = (nash_conv / 2.0) * 1000.0;

        Solution {
            opener_ev_bb,
            exploitability_mbb,
            ..sol
        }
    }
}

/// Solve a tree for a fixed number of CFR+ iterations.
pub fn solve(tree: &Tree, iterations: u64) -> Solution {
    let mut cfr = Cfr::new(tree);
    for t in 1..=iterations {
        cfr.iterate(t);
    }
    cfr.finish(iterations)
}

// ---- helpers ----

fn terminal_values(
    p0: &[Vec<f64>],
    p1: &[Vec<f64>],
    r0: &[f64],
    r1: &[f64],
) -> (Vec<f64>, Vec<f64>) {
    let s0 = r0.len();
    let s1 = r1.len();
    let mut v0 = vec![0.0; s0];
    let mut v1 = vec![0.0; s1];
    for b0 in 0..s0 {
        let mut acc = 0.0;
        let row = &p0[b0];
        for b1 in 0..s1 {
            acc += r1[b1] * row[b1];
        }
        v0[b0] = acc;
    }
    for b1 in 0..s1 {
        let mut acc = 0.0;
        for b0 in 0..s0 {
            acc += r0[b0] * p1[b0][b1];
        }
        v1[b1] = acc;
    }
    (v0, v1)
}

/// `out[to] = sum_from reach[from] * matrix[from][to]`.
fn remap_forward(reach: &[f64], matrix: &[Vec<f64>], to_dim: usize) -> Vec<f64> {
    let mut out = vec![0.0; to_dim];
    for (from, &rf) in reach.iter().enumerate() {
        if rf == 0.0 {
            continue;
        }
        let row = &matrix[from];
        for to in 0..to_dim {
            out[to] += rf * row[to];
        }
    }
    out
}

/// `out[from] = sum_to matrix[from][to] * value[to]`.
fn remap_backward(value: &[f64], matrix: &[Vec<f64>]) -> Vec<f64> {
    let from_dim = matrix.len();
    let mut out = vec![0.0; from_dim];
    for from in 0..from_dim {
        let row = &matrix[from];
        let mut acc = 0.0;
        for (to, &m) in row.iter().enumerate() {
            acc += m * value[to];
        }
        out[from] = acc;
    }
    out
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

/// Values at the root under the average strategy profile (both players average).
fn avg_values(tree: &Tree, sol: &Solution) -> (Vec<f64>, Vec<f64>) {
    fn rec(tree: &Tree, sol: &Solution, id: NodeId, r0: &[f64], r1: &[f64]) -> (Vec<f64>, Vec<f64>) {
        let node = &tree.nodes[id];
        match &node.body {
            NodeBody::Terminal { p0, p1 } => terminal_values(p0, p1, r0, r1),
            NodeBody::Transition {
                player,
                matrix,
                child,
            } => {
                let player = *player;
                let to_dim = tree.nodes[*child].space[player];
                let (cr0, cr1) = if player == 0 {
                    (remap_forward(r0, matrix, to_dim), r1.to_vec())
                } else {
                    (r0.to_vec(), remap_forward(r1, matrix, to_dim))
                };
                let (cv0, cv1) = rec(tree, sol, *child, &cr0, &cr1);
                if player == 0 {
                    (remap_backward(&cv0, matrix), cv1)
                } else {
                    (cv0, remap_backward(&cv1, matrix))
                }
            }
            NodeBody::Decision { player, children } => {
                let player = *player;
                let na = children.len();
                let sp = node.space[player];
                let (own_reach, opp_reach): (&[f64], &[f64]) =
                    if player == 0 { (r0, r1) } else { (r1, r0) };
                let mut child_v_own: Vec<Vec<f64>> = Vec::with_capacity(na);
                let mut acc_v_opp = vec![0.0; opp_reach.len()];
                for a in 0..na {
                    let mut reach_a = own_reach.to_vec();
                    for b in 0..sp {
                        reach_a[b] *= sol.strategy(id, b)[a];
                    }
                    let (cv0, cv1) = if player == 0 {
                        rec(tree, sol, children[a], &reach_a, opp_reach)
                    } else {
                        rec(tree, sol, children[a], opp_reach, &reach_a)
                    };
                    let (v_own_a, v_opp_a) = if player == 0 { (cv0, cv1) } else { (cv1, cv0) };
                    for (k, x) in v_opp_a.iter().enumerate() {
                        acc_v_opp[k] += x;
                    }
                    child_v_own.push(v_own_a);
                }
                let mut v_own = vec![0.0; sp];
                for b in 0..sp {
                    for a in 0..na {
                        v_own[b] += sol.strategy(id, b)[a] * child_v_own[a][b];
                    }
                }
                if player == 0 {
                    (v_own, acc_v_opp)
                } else {
                    (acc_v_opp, v_own)
                }
            }
        }
    }
    rec(tree, sol, tree.root, &tree.priors[0], &tree.priors[1])
}

/// Best-response value to `br_player` when the opponent plays `sol`'s average
/// strategy. Returns the prior-weighted root value to `br_player` (in bb).
/// Per-decision-node action EVs under the average strategy:
/// `map[node][bucket][action]` = the acting player's expected value (bb) when it
/// holds `bucket` and takes `action`, conditional on the opponent's range reaching
/// the node (so it reads as a clean "play X with this class → net Y bb"). Mirrors
/// [`avg_values`] but records each action's value and normalizes by opponent reach.
pub type NodeActionEv = std::collections::HashMap<usize, Vec<Vec<f64>>>;
/// Acting player's reach vector (over its buckets) at each decision node, under the
/// average strategy — the aggregation weight for display-class summaries.
pub type NodeReach = std::collections::HashMap<usize, Vec<f64>>;

pub fn action_values(tree: &Tree, sol: &Solution) -> (NodeActionEv, NodeReach) {
    fn rec(
        tree: &Tree,
        sol: &Solution,
        id: NodeId,
        r0: &[f64],
        r1: &[f64],
        out: &mut NodeActionEv,
        reach: &mut NodeReach,
    ) -> (Vec<f64>, Vec<f64>) {
        let node = &tree.nodes[id];
        match &node.body {
            NodeBody::Terminal { p0, p1 } => terminal_values(p0, p1, r0, r1),
            NodeBody::Transition { player, matrix, child } => {
                let player = *player;
                let to_dim = tree.nodes[*child].space[player];
                let (cr0, cr1) = if player == 0 {
                    (remap_forward(r0, matrix, to_dim), r1.to_vec())
                } else {
                    (r0.to_vec(), remap_forward(r1, matrix, to_dim))
                };
                let (cv0, cv1) = rec(tree, sol, *child, &cr0, &cr1, out, reach);
                if player == 0 {
                    (remap_backward(&cv0, matrix), cv1)
                } else {
                    (cv0, remap_backward(&cv1, matrix))
                }
            }
            NodeBody::Decision { player, children } => {
                let player = *player;
                let na = children.len();
                let sp = node.space[player];
                let (own_reach, opp_reach): (&[f64], &[f64]) =
                    if player == 0 { (r0, r1) } else { (r1, r0) };
                reach.insert(id, own_reach.to_vec());
                let mut child_v_own: Vec<Vec<f64>> = Vec::with_capacity(na);
                let mut acc_v_opp = vec![0.0; opp_reach.len()];
                for a in 0..na {
                    let mut reach_a = own_reach.to_vec();
                    for b in 0..sp {
                        reach_a[b] *= sol.strategy(id, b)[a];
                    }
                    let (cv0, cv1) = if player == 0 {
                        rec(tree, sol, children[a], &reach_a, opp_reach, out, reach)
                    } else {
                        rec(tree, sol, children[a], opp_reach, &reach_a, out, reach)
                    };
                    let (v_own_a, v_opp_a) = if player == 0 { (cv0, cv1) } else { (cv1, cv0) };
                    for (k, x) in v_opp_a.iter().enumerate() {
                        acc_v_opp[k] += x;
                    }
                    child_v_own.push(v_own_a);
                }
                // record per-action conditional EVs (normalize by opponent reach mass)
                let opp_mass: f64 = opp_reach.iter().sum();
                let mut ev = vec![vec![0.0; na]; sp];
                for b in 0..sp {
                    for a in 0..na {
                        ev[b][a] = if opp_mass > 1e-12 { child_v_own[a][b] / opp_mass } else { 0.0 };
                    }
                }
                out.insert(id, ev);

                let mut v_own = vec![0.0; sp];
                for b in 0..sp {
                    for a in 0..na {
                        v_own[b] += sol.strategy(id, b)[a] * child_v_own[a][b];
                    }
                }
                if player == 0 {
                    (v_own, acc_v_opp)
                } else {
                    (acc_v_opp, v_own)
                }
            }
        }
    }
    let mut out = NodeActionEv::new();
    let mut reach = NodeReach::new();
    rec(tree, sol, tree.root, &tree.priors[0], &tree.priors[1], &mut out, &mut reach);
    (out, reach)
}

fn best_response(tree: &Tree, sol: &Solution, br_player: usize) -> f64 {
    // Returns the value vector to br_player at this node (best-responding), given
    // the opponent's reach vector (opp uses average strategy).
    fn rec(
        tree: &Tree,
        sol: &Solution,
        id: NodeId,
        br_player: usize,
        opp_reach: &[f64],
    ) -> Vec<f64> {
        let node = &tree.nodes[id];
        let opp = 1 - br_player;
        match &node.body {
            NodeBody::Terminal { p0, p1 } => {
                let pm = if br_player == 0 { p0 } else { p1 };
                // value to br_player per own bucket = sum_opp opp_reach * payoff
                let own_dim = node.space[br_player];
                let opp_dim = node.space[opp];
                let mut v = vec![0.0; own_dim];
                for bo in 0..own_dim {
                    let mut acc = 0.0;
                    for bp in 0..opp_dim {
                        // pm is indexed [b0][b1]
                        let val = if br_player == 0 { pm[bo][bp] } else { pm[bp][bo] };
                        acc += opp_reach[bp] * val;
                    }
                    v[bo] = acc;
                }
                v
            }
            NodeBody::Transition {
                player,
                matrix,
                child,
            } => {
                let player = *player;
                if player == opp {
                    // remap opponent reach forward; value space unchanged for br
                    let to_dim = tree.nodes[*child].space[player];
                    let cr = remap_forward(opp_reach, matrix, to_dim);
                    rec(tree, sol, *child, br_player, &cr)
                } else {
                    // br player's space changes; opp reach unchanged
                    let cv = rec(tree, sol, *child, br_player, opp_reach);
                    remap_backward(&cv, matrix)
                }
            }
            NodeBody::Decision { player, children } => {
                let player = *player;
                let na = children.len();
                if player == br_player {
                    // best response: max over actions per own bucket
                    let own_dim = node.space[br_player];
                    let mut child_vs: Vec<Vec<f64>> = Vec::with_capacity(na);
                    for a in 0..na {
                        child_vs.push(rec(tree, sol, children[a], br_player, opp_reach));
                    }
                    let mut v = vec![f64::NEG_INFINITY; own_dim];
                    for b in 0..own_dim {
                        for a in 0..na {
                            if child_vs[a][b] > v[b] {
                                v[b] = child_vs[a][b];
                            }
                        }
                    }
                    v
                } else {
                    // opponent acts with average strategy: scale opp reach by sigma,
                    // sum br values over actions
                    let opp_dim = node.space[opp];
                    let own_dim = node.space[br_player];
                    let mut v = vec![0.0; own_dim];
                    for a in 0..na {
                        let mut reach_a = opp_reach.to_vec();
                        for bo in 0..opp_dim {
                            reach_a[bo] *= sol.strategy(id, bo)[a];
                        }
                        let cv = rec(tree, sol, children[a], br_player, &reach_a);
                        for b in 0..own_dim {
                            v[b] += cv[b];
                        }
                    }
                    v
                }
            }
        }
    }
    let opp = 1 - br_player;
    let v = rec(tree, sol, tree.root, br_player, &tree.priors[opp]);
    dot(&tree.priors[br_player], &v)
}
