//! Full-hand export for the heads-up trainer (2-7 / A-5): serializes the entire
//! solved tree — preflop betting → draw → post-draw betting (5 bet sizes + sized
//! raises) — with the GTO action mix AND the per-action EV at every decision node,
//! so the web walker can play a hand street-by-street and show "EV per bet size".
//!
//! Action kinds/sizes are re-derived from the node labels + the same betting
//! formulas `tree_build` uses (open/3-bet/4-bet sizes, `bet_tos`, raise mults), so
//! the export matches the solved tree exactly; a root-EV check validates it.
//!
//! Same display contract as the HU range export (`export::export_spot`, Nash-loss
//! audit): every strategy, EV and reach weight serialized here comes from the
//! display-purified profile (rows snapped at [`PURIFY_THRESHOLD`] and
//! renormalized), and that exact profile is re-certified as
//! `purified_exploitability_mbb` — so the walker renders the file as-is and the
//! certificate describes the strategy users actually see.

use crate::export::{ClassInfo, PURIFY_THRESHOLD};
use deuce_game::config::{BB_ANTE, BIG_BLIND, SMALL_BLIND};
use deuce_game::precompute::NUM_DRAW_ACTIONS;
use deuce_game::tree::{NodeBody, Tree};
use deuce_game::{build_tree_with, BetSizes, CardModel, Format, Game, Spot, TreeConfig};
use deuce_solver::{action_values, exploitability_of, solve};
use serde::Serialize;
use std::collections::BTreeMap;

const DRAW_LABELS: [&str; NUM_DRAW_ACTIONS] = ["pat", "draw1", "draw2", "draw3"];
const EPS: f64 = 1e-6;
const OPENER: usize = 0;
const BB: usize = 1;

fn r4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Re-derived betting context (mirrors `tree_build::Ctx` numerics).
struct Fx {
    eff: f64,
    dead: f64,
    ante: f64,
    sizes: BetSizes,
    num_pre: usize,
    num_post: usize,
}
impl Fx {
    fn pot(&self, inv: [f64; 2]) -> f64 {
        inv[OPENER] + inv[BB] + self.dead + self.ante
    }
    fn bet_tos(&self, inv: [f64; 2], p: usize) -> Vec<f64> {
        let rem = self.eff - inv[p];
        if rem <= EPS {
            return Vec::new();
        }
        let pot = self.pot(inv);
        let mut tos = Vec::new();
        for &f in &self.sizes.post_draw_bet_fracs {
            let to = inv[p] + (f * pot).min(rem);
            if to > inv[p] + EPS && !tos.iter().any(|&x: &f64| (x - to).abs() < 1e-6) {
                tos.push(to);
            }
        }
        tos.sort_by(|a, b| a.partial_cmp(b).unwrap());
        tos
    }
    fn raise_tos(&self, inv: [f64; 2], caller: usize) -> Vec<f64> {
        let bettor = 1 - caller;
        let base = inv[caller];
        let wager = inv[bettor] - base;
        let mut tos = Vec::new();
        for &m in &self.sizes.post_draw_raise_mults {
            let to = (base + m * wager).min(self.eff);
            if to > inv[bettor] + EPS && !tos.iter().any(|&x: &f64| (x - to).abs() < 1e-6) {
                tos.push(to);
            }
        }
        tos
    }
}

#[derive(Serialize, Clone)]
pub struct FhAction {
    pub kind: String,     // fold | check | call | open | 3bet | 4bet | bet | raise | jam | draw
    pub label: String,    // human label, e.g. "Bet 4.5 (75% pot)" / "Draw 1"
    pub size_bb: f64,     // "to" amount (bb) for a bet/raise; cards for a draw; 0 otherwise
    pub to: i64,          // child node id (-1 for a terminal handled inline)
}

#[derive(Serialize)]
pub struct FhNode {
    pub phase: String,    // preflop | draw | postdraw | terminal
    pub player: i64,      // 0 = opener (in position), 1 = BB (OOP), -1 = terminal
    pub space: String,    // "pre" | "post" | ""
    pub pot_bb: f64,
    pub actions: Vec<FhAction>,
    pub strategy: Vec<Vec<f64>>, // [class][action] GTO frequency
    pub ev: Vec<Vec<f64>>,       // [class][action] EV in bb (conditional on opp range)
}

#[derive(Serialize)]
pub struct FullHandFile {
    pub game: String,
    pub format: String,
    pub depth_bb: u32,
    pub iterations: u64,
    pub opener_ev_bb: f64,
    /// Certificate for the RAW average strategy (what the solver converged to).
    pub exploitability_mbb: f64,
    /// Certificate for the PURIFIED profile actually serialized in `nodes` — the
    /// number the UI surfaces next to displayed frequencies. `None` (omitted) for
    /// exporters that still serialize the raw mix (the triple-draw walker), which
    /// the web then purifies client-side as a legacy file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub purified_exploitability_mbb: Option<f64>,
    /// Nominal pre-draw sizes (contract A `sizes`); omitted for the legacy tree.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sizes: Option<crate::export::SizesOut>,
    pub pre_classes: Vec<ClassInfo>,
    pub post_classes: Vec<ClassInfo>,
    pub root: i64,
    pub nodes: BTreeMap<String, FhNode>,
}

struct Walker<'a> {
    tree: &'a Tree,
    sol: &'a deuce_solver::Solution,
    evs: deuce_solver::NodeActionEv,
    reach: deuce_solver::NodeReach,
    game: &'a dyn Game,
    fx: Fx,
    nodes: BTreeMap<String, FhNode>,
    // pre-bucket -> display-class index (preflop/draw aggregation)
    pre_group: Vec<usize>,
    ndisp: usize,
}

impl<'a> Walker<'a> {
    /// Reach-weighted aggregation of strategy + EV from solve-buckets to display
    /// classes. `pre` selects the bucket space (pre display classes vs post tiers).
    /// Classes that (essentially) never reach the node get an all-zero row — the
    /// walker uses that as its "not in range here" signal, so unlike the HU range
    /// tables there is deliberately no prior-weighted fallback.
    fn aggregate(&self, id: usize, na: usize, pre: bool) -> (Vec<Vec<f64>>, Vec<Vec<f64>>) {
        let reach = self.reach.get(&id);
        let evs = self.evs.get(&id);
        let nclass = if pre { self.ndisp } else { self.fx.num_post };
        let mut strat = vec![vec![0.0; na]; nclass];
        let mut ev = vec![vec![0.0; na]; nclass];
        let mut wsum = vec![0.0; nclass];
        let nb = if pre { self.fx.num_pre } else { self.fx.num_post };
        for b in 0..nb {
            let cls = if pre { self.pre_group[b] } else { b };
            let w = reach.map(|r| r.get(b).copied().unwrap_or(0.0)).unwrap_or(0.0);
            let sb = self.sol.strategy(id, b);
            for a in 0..na {
                strat[cls][a] += w * sb.get(a).copied().unwrap_or(0.0);
                if let Some(e) = evs {
                    ev[cls][a] += w * e.get(b).and_then(|r| r.get(a)).copied().unwrap_or(0.0);
                }
            }
            wsum[cls] += w;
        }
        for c in 0..nclass {
            for a in 0..na {
                if wsum[c] > EPS {
                    strat[c][a] = r4(strat[c][a] / wsum[c]);
                    ev[c][a] = r4(ev[c][a] / wsum[c]);
                } else {
                    // unreached: emit exact zeros, not un-normalized float dust
                    strat[c][a] = 0.0;
                    ev[c][a] = 0.0;
                }
            }
        }
        (strat, ev)
    }

    /// `(iso_to, iso_3bet_to)` of the iso whose limper node carries `label`.
    /// The BB's 3-bets over an open to `opener_to`, as tree_build builds them:
    /// `(node label, capped 3-bet "to", nominal 4-bet "to")`, primary first,
    /// sizes capping onto an earlier one dropped.
    fn three_bets(&self, opener_to: f64) -> Vec<(&'static str, f64, f64)> {
        let eff = self.fx.eff;
        let mut out: Vec<(&'static str, f64, f64)> = Vec::new();
        if eff <= opener_to + EPS {
            return out;
        }
        let mut primary_to = f64::INFINITY;
        for (i, (t, f)) in self.fx.sizes.three_bet_ladder().into_iter().enumerate() {
            let to = t.min(eff).max(opener_to);
            if out.iter().any(|e| (e.1 - to).abs() < 1e-9) {
                continue;
            }
            if i == 0 {
                primary_to = to;
            }
            out.push((deuce_game::opener_vs_3bet_label(i == 0, to, primary_to, eff), to, f));
        }
        out
    }

    fn iso_for(&self, label: &str) -> (f64, f64) {
        let ladder = self.fx.sizes.iso_ladder();
        let i = (0..ladder.len())
            .find(|&i| deuce_game::opener_vs_iso_label(i) == label)
            .unwrap_or_else(|| panic!("unknown iso node '{label}'"));
        ladder[i]
    }

    /// The serialized target id for a child: draw children point through their
    /// chance Transition to the next decision; everything else is the child itself.
    fn target(&self, child: usize) -> usize {
        match &self.tree.nodes[child].body {
            NodeBody::Transition { child: c, .. } => *c,
            _ => child,
        }
    }

    fn walk(&mut self, id: usize, inv: [f64; 2], phase: &str) {
        let key = id.to_string();
        if self.nodes.contains_key(&key) {
            return;
        }
        let node = &self.tree.nodes[id];
        match &node.body {
            NodeBody::Terminal { .. } => {
                self.nodes.insert(
                    key,
                    FhNode {
                        phase: "terminal".into(),
                        player: -1,
                        space: "".into(),
                        pot_bb: r4(self.fx.pot(inv)),
                        actions: vec![],
                        strategy: vec![],
                        ev: vec![],
                    },
                );
            }
            NodeBody::Transition { child, .. } => {
                // not serialized directly; continue (chips unchanged through the draw)
                let c = *child;
                self.walk(c, inv, phase);
            }
            NodeBody::Decision { player, children } => {
                let player = *player;
                let children = children.clone();
                let label = node.label.clone();
                let pre = node.space[player] == self.fx.num_pre;
                let (acts, child_invs, child_phases) = self.actions_for(&label, inv, &children, player);
                let (strategy, ev) = self.aggregate(id, children.len(), pre);
                self.nodes.insert(
                    key,
                    FhNode {
                        phase: phase.into(),
                        player: player as i64,
                        space: if pre { "pre".into() } else { "post".into() },
                        pot_bb: r4(self.fx.pot(inv)),
                        actions: acts,
                        strategy,
                        ev,
                    },
                );
                for i in 0..children.len() {
                    let to = self.target(children[i]);
                    self.walk(to, child_invs[i], &child_phases[i]);
                }
            }
        }
    }

    /// Re-derive each child's (action label, child invested, child phase) from the
    /// node label + betting formulas (mirrors tree_build's child order exactly).
    fn actions_for(
        &self,
        label: &str,
        inv: [f64; 2],
        children: &[usize],
        player: usize,
    ) -> (Vec<FhAction>, Vec<[f64; 2]>, Vec<String>) {
        let mut acts = Vec::new();
        let mut invs = Vec::new();
        let mut phases = Vec::new();
        let mut push = |kind: &str, lbl: String, size: f64, to: usize, ci: [f64; 2], ph: &str, acts: &mut Vec<FhAction>, invs: &mut Vec<[f64;2]>, phases: &mut Vec<String>| {
            acts.push(FhAction { kind: kind.into(), label: lbl, size_bb: r4(size), to: to as i64 });
            invs.push(ci);
            phases.push(ph.into());
        };
        let opener_to = inv[OPENER];
        let bb_to = inv[BB];
        match label {
            "opener-open" => {
                let open = self.fx.sizes.open_to.min(self.fx.eff);
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("open", format!("Open to {:.1}", open), open, children[1], [open, bb_to], "preflop", &mut acts, &mut invs, &mut phases);
                // Optional root children, identified by their node label (the
                // TreeConfig decides which exist): open-limp (complete to 1bb) and
                // open-jam (all-in).
                for &c in &children[2..] {
                    match self.tree.nodes[c].label.as_str() {
                        "bb-vs-limp" => push("limp", "Limp".into(), BIG_BLIND, c, [BIG_BLIND, bb_to], "preflop", &mut acts, &mut invs, &mut phases),
                        "bb-vs-openjam" => push("jam", format!("Jam {:.1}", self.fx.eff), self.fx.eff, c, [self.fx.eff, bb_to], "preflop", &mut acts, &mut invs, &mut phases),
                        other => panic!("unknown opener-open child '{other}'"),
                    }
                }
            }
            "bb-vs-openjam" => {
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", self.fx.eff), self.fx.eff, children[1], [opener_to, self.fx.eff], "draw", &mut acts, &mut invs, &mut phases);
            }
            "bb-vs-open" => {
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", opener_to), opener_to, children[1], [opener_to, opener_to], "draw", &mut acts, &mut invs, &mut phases);
                // One child per BB 3-bet (primary, then the extra sizes), in
                // tree_build's order; kinds = the bb_3bet keys, the all-in = jam.
                let tb = self.three_bets(opener_to);
                assert_eq!(children.len() - 2, tb.len(), "bb-vs-open children vs 3-bet ladder");
                for (k, &(lbl, to, _)) in tb.iter().enumerate() {
                    let c = children[2 + k];
                    assert_eq!(self.tree.nodes[c].label, lbl, "bb-vs-open child {k}");
                    let (kind, text) = match lbl {
                        "opener-vs-3bet-small" => ("3bet_small", format!("3-bet to {:.1}", to)),
                        "opener-vs-3bet-big" => ("3bet_big", format!("3-bet to {:.1}", to)),
                        "opener-vs-3bet-jam" => ("jam", format!("Jam {:.1}", to)),
                        _ => ("3bet", format!("3-bet to {:.1}", to)),
                    };
                    push(kind, text, to, c, [opener_to, to], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            "opener-vs-3bet" | "opener-vs-3bet-small" | "opener-vs-3bet-big" | "opener-vs-3bet-jam" => {
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", bb_to), bb_to, children[1], [bb_to, bb_to], "draw", &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    let four = self
                        .three_bets(opener_to)
                        .into_iter()
                        .find(|e| e.0 == label)
                        .map(|e| e.2)
                        .unwrap_or_else(|| panic!("no 3-bet for node '{label}'"));
                    let to = four.min(self.fx.eff).max(bb_to);
                    push("4bet", format!("4-bet to {:.1}", to), to, children[2], [to, bb_to], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            "bb-vs-4bet" => {
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", opener_to), opener_to, children[1], [opener_to, opener_to], "draw", &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    push("jam", format!("Jam {:.1}", self.fx.eff), self.fx.eff, children[2], [opener_to, self.fx.eff], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            "opener-vs-jam" => {
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", bb_to), bb_to.min(self.fx.eff), children[1], [bb_to.min(self.fx.eff), bb_to], "draw", &mut acts, &mut invs, &mut phases);
            }
            // ---- open-limp line (mirrors tree_build's build_bb_vs_limp etc.) ----
            "bb-vs-limp" => {
                // Both in for 1bb. Check -> draw, or one iso-raise per size in the
                // iso lattice (children labelled opener-vs-iso / -big / -3).
                push("check", "Check".into(), 0.0, children[0], inv, "draw", &mut acts, &mut invs, &mut phases);
                for &c in &children[1..] {
                    let (iso, _) = self.iso_for(&self.tree.nodes[c].label);
                    let iso = iso.min(self.fx.eff).max(opener_to);
                    // kind stays "raise" (schema unchanged); the label says
                    // when the big iso is the all-in.
                    let lbl = if iso >= self.fx.eff - EPS {
                        format!("Jam {:.1}", iso)
                    } else {
                        format!("Raise to {:.1}", iso)
                    };
                    push("raise", lbl, iso, c, [opener_to, iso], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            "opener-vs-iso" | "opener-vs-iso-big" | "opener-vs-iso-3" => {
                // Limper facing BB's iso-raise: Fold, Call, 3-bet (to that iso's
                // own re-raise size, capped at all-in).
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", bb_to), bb_to, children[1], [bb_to, bb_to], "draw", &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    let (_, three) = self.iso_for(label);
                    let to = three.min(self.fx.eff).max(bb_to);
                    push("3bet", format!("3-bet to {:.1}", to), to, children[2], [to, bb_to], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            "bb-vs-iso3bet" => {
                // BB facing the limper's re-raise over the iso: Fold, Call, Jam.
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                push("call", format!("Call {:.1}", opener_to), opener_to, children[1], [opener_to, opener_to], "draw", &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    push("jam", format!("Jam {:.1}", self.fx.eff), self.fx.eff, children[2], [opener_to, self.fx.eff], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            "bb-draw" | "opener-draw" => {
                let next = if label == "bb-draw" { "draw" } else { "postdraw" };
                for (k, child) in children.iter().enumerate() {
                    let to = self.target(*child);
                    let lbl = if k == 0 { "Pat".to_string() } else { format!("Draw {k}") };
                    push("draw", lbl, k as f64, to, inv, next, &mut acts, &mut invs, &mut phases);
                }
            }
            "pd-bb" | "pd-opener-check" => {
                // child 0 = check; children 1.. = bets in bet_tos order.
                let pot = self.fx.pot(inv);
                push("check", "Check".into(), 0.0, children[0], inv, "postdraw", &mut acts, &mut invs, &mut phases);
                let tos = self.fx.bet_tos(inv, player);
                for (i, &to) in tos.iter().enumerate() {
                    if i + 1 >= children.len() {
                        break;
                    }
                    let mut ci = inv;
                    ci[player] = to;
                    let frac = (to - inv[player]) / pot * 100.0;
                    push("bet", format!("Bet {:.1} ({:.0}% pot)", to, frac), to, children[i + 1], ci, "postdraw", &mut acts, &mut invs, &mut phases);
                }
            }
            "pd-vs-bet" => {
                let bettor = 1 - player;
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                let mut call_inv = inv;
                call_inv[player] = inv[bettor].min(self.fx.eff);
                push("call", format!("Call {:.1}", inv[bettor]), inv[bettor], children[1], call_inv, "postdraw", &mut acts, &mut invs, &mut phases);
                let tos = self.fx.raise_tos(inv, player);
                for (i, &to) in tos.iter().enumerate() {
                    if i + 2 >= children.len() {
                        break;
                    }
                    let mut ci = inv;
                    ci[player] = to;
                    let (kind, lbl) = if to >= self.fx.eff - EPS {
                        ("jam", format!("Jam {:.1}", to))
                    } else {
                        ("raise", format!("Raise to {:.1}", to))
                    };
                    push(kind, lbl, to, children[i + 2], ci, "postdraw", &mut acts, &mut invs, &mut phases);
                }
            }
            "pd-vs-raise" => {
                let raiser = 1 - player;
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                let mut call_inv = inv;
                call_inv[player] = inv[raiser].min(self.fx.eff);
                push("call", format!("Call {:.1}", inv[raiser]), inv[raiser], children[1], call_inv, "postdraw", &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    let mut ci = inv;
                    ci[player] = self.fx.eff;
                    push("jam", format!("Jam {:.1}", self.fx.eff), self.fx.eff, children[2], ci, "postdraw", &mut acts, &mut invs, &mut phases);
                }
            }
            "pd-vs-jam" => {
                let jammer = 1 - player;
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                let mut call_inv = inv;
                call_inv[player] = inv[jammer].min(self.fx.eff);
                push("call", format!("Call {:.1}", inv[jammer]), inv[jammer], children[1], call_inv, "postdraw", &mut acts, &mut invs, &mut phases);
            }
            _ => {
                // unknown decision: label generically, keep invested unchanged
                for (i, &child) in children.iter().enumerate() {
                    let to = self.target(child);
                    push("act", format!("Action {i}"), 0.0, to, inv, "postdraw", &mut acts, &mut invs, &mut phases);
                }
            }
        }
        (acts, invs, phases)
    }
}

/// Solve `spot` for `game` and export the full preflop→draw→post-draw tree with
/// per-action EVs for the heads-up full-hand trainer.
pub fn export_full_hand(game: &dyn Game, spot: Spot, model: &CardModel, iters: u64) -> FullHandFile {
    export_full_hand_cfg(game, spot, model, iters, &TreeConfig::for_game_spot(game.slug(), spot))
}

/// As [`export_full_hand`] with an explicit tree shape.
pub fn export_full_hand_cfg(
    game: &dyn Game,
    spot: Spot,
    model: &CardModel,
    iters: u64,
    cfg: &TreeConfig,
) -> FullHandFile {
    let cfg = *cfg;
    let tree = build_tree_with(spot, model, &cfg);
    let sol = solve(&tree, iters);
    // Serialize the display-purified profile and certify THAT profile, exactly as
    // in `export::export_spot` (`sol` keeps the raw certificate + opener EV).
    // Reach weights and on-path EVs are computed under `pure`, so every number in
    // a node is consistent with the frequencies shown beside it.
    let pure = sol.purified(PURIFY_THRESHOLD);
    let purified_exploitability_mbb = exploitability_of(&tree, &pure);
    let (mut evs, reach) = action_values(&tree, &pure);
    // Off-path fallback: purification zeroes the dust actions that led into many
    // post-draw subtrees, so under `pure` the OPPONENT never reaches them and
    // `action_values` reports every EV there as exactly 0 (it normalizes by
    // opponent reach mass). The walker still lets users click into those lines,
    // so for such nodes keep the raw profile's conditional EVs (vs the opponent's
    // residual range) — what this file showed before server-side purification.
    let (evs_raw, _) = action_values(&tree, &sol);
    for (id, ev) in evs.iter_mut() {
        if ev.iter().all(|row| row.iter().all(|&x| x == 0.0)) {
            if let Some(raw) = evs_raw.get(id) {
                *ev = raw.clone();
            }
        }
    }

    let num_pre = model.pre_prior.len();
    let num_post = model.equity.share.len();
    let ndisp = game.display_classes().len();
    let mut pre_group = vec![0usize; num_pre];
    for p in 0..num_pre {
        pre_group[p] = match &model.fine_pre {
            Some(fp) => game.pre_to_display(fp[p]),
            None => game.pre_to_display(p),
        };
    }
    let fx = Fx {
        eff: spot.depth_bb,
        dead: SMALL_BLIND,
        ante: match spot.format {
            Format::Mtt => BB_ANTE,
            Format::Cash => 0.0,
        },
        sizes: cfg.sizes,
        num_pre,
        num_post,
    };

    let mut w = Walker {
        tree: &tree,
        sol: &pure,
        evs,
        reach,
        game,
        fx,
        nodes: BTreeMap::new(),
        pre_group,
        ndisp,
    };
    let bb_init = BIG_BLIND;
    w.walk(tree.root, [0.0, bb_init], "preflop");

    let pre_classes = game
        .display_classes()
        .into_iter()
        .map(|(slug, label)| ClassInfo { slug, label })
        .collect();
    // post-draw made-hand tiers (best -> worst), generic labels
    let post_classes = (0..num_post)
        .map(|i| ClassInfo {
            slug: format!("m{i}"),
            label: if i == 0 {
                "best made".to_string()
            } else if i + 1 == num_post {
                "worst / busted".to_string()
            } else {
                format!("tier {i}")
            },
        })
        .collect();

    FullHandFile {
        game: game.slug().to_string(),
        format: spot.format.slug().to_string(),
        depth_bb: spot.depth_bb as u32,
        iterations: iters,
        opener_ev_bb: r4(sol.opener_ev_bb),
        exploitability_mbb: r4(sol.exploitability_mbb),
        purified_exploitability_mbb: Some(r4(purified_exploitability_mbb)),
        sizes: crate::export::sizes_field(spot, &cfg),
        pre_classes,
        post_classes,
        root: tree.root as i64,
        nodes: w.nodes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A short-stack recommended tree (limp + open-jam + post-draw at 20bb) walks
    /// cleanly: the root offers fold/open/limp/jam and the jam leads to the BB's
    /// fold/call node.
    #[test]
    fn recommended_short_tree_walks_with_limp_and_jam() {
        let Some(m) = CardModel::load("../../ranges/card_model.json")
            .or_else(|| CardModel::load("ranges/card_model.json"))
        else {
            eprintln!("skipping: card model not built");
            return;
        };
        let spot = Spot::new(Format::Mtt, 20);
        let f = export_full_hand_cfg(&deuce_game::SevenLow, spot, &m, 200, &TreeConfig::recommended(spot));
        let root = &f.nodes[&f.root.to_string()];
        let kinds: Vec<&str> = root.actions.iter().map(|a| a.kind.as_str()).collect();
        assert_eq!(kinds, ["fold", "open", "limp", "jam"]);
        let bb = &f.nodes[&root.actions[3].to.to_string()];
        let bk: Vec<&str> = bb.actions.iter().map(|a| a.kind.as_str()).collect();
        assert_eq!(bk, ["fold", "call"]);
        // contract B: top-level sizes; BB vs limp = check + two isos (big = jam)
        let sz = f.sizes.as_ref().expect("sizes");
        assert_eq!(sz.iso_to, vec![5.0, 20.0]);
        let limp = &f.nodes[&root.actions[2].to.to_string()];
        let lk: Vec<(&str, f64)> = limp.actions.iter().map(|a| (a.kind.as_str(), a.size_bb)).collect();
        assert_eq!(lk, [("check", 0.0), ("raise", 5.0), ("raise", 20.0)]);
        // limper vs small iso re-raises to 14.5; vs the jam iso only fold/call
        let vs_small = &f.nodes[&limp.actions[1].to.to_string()];
        assert_eq!(vs_small.actions.iter().map(|a| a.size_bb).collect::<Vec<_>>(), [0.0, 5.0, 14.5]);
        let vs_big = &f.nodes[&limp.actions[2].to.to_string()];
        assert_eq!(vs_big.actions.iter().map(|a| a.kind.as_str()).collect::<Vec<_>>(), ["fold", "call"]);
    }

    /// Deep MTT: both isos are sized raises, each with its own re-raise size.
    #[test]
    fn recommended_deep_tree_has_two_sized_isos() {
        let Some(m) = CardModel::load("../../ranges/card_model.json") else { return };
        let spot = Spot::new(Format::Mtt, 40);
        let f = export_full_hand_cfg(&deuce_game::SevenLow, spot, &m, 100, &TreeConfig::recommended(spot));
        let root = &f.nodes[&f.root.to_string()];
        let limp = &f.nodes[&root.actions[2].to.to_string()];
        let sizes: Vec<f64> = limp.actions.iter().map(|a| a.size_bb).collect();
        assert_eq!(sizes, [0.0, 5.0, 9.0]);
        let three: Vec<f64> = limp.actions[1..]
            .iter()
            .map(|a| f.nodes[&a.to.to_string()].actions[2].size_bb)
            .collect();
        assert_eq!(three, [14.5, 26.0]);
        // BB vs the open: fold / call / 3-bet 3.4x / 3-bet 2.5x / 3-bet jam, and
        // the opener's 4-bet over each sized 3-bet is 2.235x that 3-bet
        let open = deuce_game::recommended_open_to_for("deuce", spot);
        let bb = &f.nodes[&root.actions[1].to.to_string()];
        let bk: Vec<(&str, f64)> = bb.actions.iter().map(|a| (a.kind.as_str(), a.size_bb)).collect();
        let r1 = |x: f64| (x * 10.0).round() / 10.0;
        let (t3, ts) = (r1(3.4 * open), r1(2.5 * open));
        assert_eq!(bk, [("fold", 0.0), ("call", open), ("3bet", t3), ("3bet_small", ts), ("jam", 40.0)]);
        for (k, t) in [(2usize, t3), (3, ts)] {
            let o = &f.nodes[&bb.actions[k].to.to_string()];
            let ok: Vec<(&str, f64)> = o.actions.iter().map(|a| (a.kind.as_str(), a.size_bb)).collect();
            assert_eq!(ok, [("fold", 0.0), ("call", t), ("4bet", r1(2.235 * t))]);
        }
        let oj = &f.nodes[&bb.actions[4].to.to_string()];
        assert_eq!(oj.actions.iter().map(|a| a.kind.as_str()).collect::<Vec<_>>(), ["fold", "call"]);
        let sz = f.sizes.as_ref().expect("sizes");
        assert_eq!((sz.three_bet_small_to, sz.four_bet_small_to, sz.three_bet_jam), (Some(ts), Some(r1(2.235 * ts)), true));
    }
}
