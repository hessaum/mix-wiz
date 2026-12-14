//! Fixed-limit triple-draw solve + export to the `FullHandFile` shape the web
//! multi-street walker already renders (preflop -> draw1 -> bet -> draw2 -> bet ->
//! draw3 -> bet -> showdown). Walks the fixed-limit tree
//! ([`build_triple_draw_limit`]) tracking chip investments precisely through each
//! capped raise ladder (small bets pre-draw + draw1, big bets after draws 2 & 3).

use crate::export::ClassInfo;
use crate::fullhand_export::{FhAction, FhNode, FullHandFile};
use deuce_game::config::{BB_ANTE, BIG_BLIND, SMALL_BLIND};
use deuce_game::tree::{NodeBody, Tree};
use deuce_game::{build_triple_draw_limit, CardModel, Format, Game, Spot};
use deuce_solver::{action_values, solve};
use std::collections::BTreeMap;

const EPS: f64 = 1e-6;
const OPENER: usize = 0;
const BB: usize = 1;

fn r4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

struct Fx {
    eff: f64,
    ante: f64,
    small: f64,
    big: f64,
    num_pre: usize,
    num_post: usize,
}
impl Fx {
    fn pot(&self, inv: [f64; 2]) -> f64 {
        inv[OPENER] + inv[BB] + self.ante
    }
    fn bet(&self, round: usize) -> f64 {
        if round <= 1 {
            self.small
        } else {
            self.big
        }
    }
}

struct Walker<'a> {
    tree: &'a Tree,
    sol: &'a deuce_solver::Solution,
    evs: deuce_solver::NodeActionEv,
    reach: deuce_solver::NodeReach,
    fx: Fx,
    nodes: BTreeMap<String, FhNode>,
    pre_group: Vec<usize>,
    ndisp: usize,
    /// Minimum cumulative node reach to materialize a (non-terminal) subtree. The
    /// full TD tree is ~72MB/spot; pruning deep, rarely-reached betting/draw lines
    /// keeps the walker file shippable while leaving the GTO main lines walkable.
    prune: f64,
}

impl<'a> Walker<'a> {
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
            if wsum[c] > EPS {
                for a in 0..na {
                    strat[c][a] = r4(strat[c][a] / wsum[c]);
                    ev[c][a] = r4(ev[c][a] / wsum[c]);
                }
            }
        }
        (strat, ev)
    }

    fn target(&self, child: usize) -> usize {
        match &self.tree.nodes[child].body {
            NodeBody::Transition { child: c, .. } => *c,
            _ => child,
        }
    }

    /// Total reach probability of a node (summed over the acting player's buckets):
    /// the cumulative likelihood this node is reached. ~1.0 at the root, shrinking
    /// down each branch — so a single threshold prunes deep, rare lines.
    fn node_reach(&self, id: usize) -> f64 {
        self.reach.get(&id).map(|r| r.iter().sum()).unwrap_or(0.0)
    }

    fn walk(&mut self, id: usize, inv: [f64; 2], phase: &str) {
        let key = id.to_string();
        if self.nodes.contains_key(&key) {
            return;
        }
        let node = &self.tree.nodes[id];
        match &node.body {
            NodeBody::Terminal { .. } => {
                self.nodes.insert(key, FhNode {
                    phase: "terminal".into(), player: -1, space: "".into(),
                    pot_bb: r4(self.fx.pot(inv)), actions: vec![], strategy: vec![], ev: vec![],
                });
            }
            NodeBody::Transition { child, .. } => {
                let c = *child;
                self.walk(c, inv, phase);
            }
            NodeBody::Decision { player, children } => {
                let player = *player;
                let children = children.clone();
                let label = node.label.clone();
                let pre = node.space[player] == self.fx.num_pre;
                let (mut acts, child_invs, child_phases) = self.actions_for(&label, inv, &children, player);
                let (strategy, ev) = self.aggregate(id, children.len(), pre);
                // Prune deep, rarely-reached subtrees so the file is shippable. Keep
                // a child if it leads to a terminal (1 node — keeps folds walkable)
                // or its node is reached with cumulative prob >= the threshold.
                // Pruned actions still display their frequency but are dead-ends.
                let mut keep = vec![true; children.len()];
                for i in 0..children.len() {
                    let tgt = self.target(children[i]);
                    let terminal = matches!(self.tree.nodes[tgt].body, NodeBody::Terminal { .. });
                    if !terminal && self.node_reach(tgt) < self.prune {
                        keep[i] = false;
                        if let Some(a) = acts.get_mut(i) {
                            a.to = -1;
                        }
                    }
                }
                self.nodes.insert(key, FhNode {
                    phase: phase.into(), player: player as i64,
                    space: if pre { "pre".into() } else { "post".into() },
                    pot_bb: r4(self.fx.pot(inv)), actions: acts, strategy, ev,
                });
                for i in 0..children.len() {
                    if !keep[i] {
                        continue;
                    }
                    let to = self.target(children[i]);
                    self.walk(to, child_invs[i], &child_phases[i]);
                }
            }
        }
    }

    /// Round number from an "r{n}-..." label (preflop labels => round 0).
    fn round_of(label: &str) -> usize {
        label
            .strip_prefix('r')
            .and_then(|s| s.split('-').next())
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0)
    }

    fn actions_for(
        &self, label: &str, inv: [f64; 2], children: &[usize], player: usize,
    ) -> (Vec<FhAction>, Vec<[f64; 2]>, Vec<String>) {
        let mut acts = Vec::new();
        let mut invs = Vec::new();
        let mut phases = Vec::new();
        let mut push = |kind: &str, lbl: String, size: f64, to: usize, ci: [f64; 2], ph: &str,
                        acts: &mut Vec<FhAction>, invs: &mut Vec<[f64; 2]>, phases: &mut Vec<String>| {
            acts.push(FhAction { kind: kind.into(), label: lbl, size_bb: r4(size), to: to as i64 });
            invs.push(ci);
            phases.push(ph.into());
        };
        let round = Self::round_of(label);
        let bet = self.fx.bet(round);
        let other = 1 - player;
        let next_phase = |closes: bool| -> String {
            // after this round closes: next draw, or showdown after round 3.
            if !closes {
                format!("bet{round}")
            } else if round >= 3 {
                "showdown".into()
            } else {
                format!("draw{}", round + 1)
            }
        };

        match label {
            // SB completes / raises pre-draw.
            "pf-sb" => {
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                let call = inv[BB];
                push("call", format!("Call {:.1}", call), call, children[1], [call, inv[BB]], "preflop", &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    let to = (inv[BB] + bet).min(self.fx.eff);
                    push("raise", format!("Raise to {:.1}", to), to, children[2], [to, inv[BB]], "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            // BB checks (close pre-draw) or raises after SB completed.
            "pf-bb-check" => {
                push("check", "Check".into(), 0.0, children[0], inv, "draw1", &mut acts, &mut invs, &mut phases);
                if children.len() > 1 {
                    let to = (inv[BB] + bet).min(self.fx.eff);
                    let mut ci = inv;
                    ci[BB] = to;
                    push("raise", format!("Raise to {:.1}", to), to, children[1], ci, "preflop", &mut acts, &mut invs, &mut phases);
                }
            }
            // a player faces a bet/raise: fold / call / (re)raise.
            l if l.ends_with("-vs-bet") => {
                let pre = round == 0;
                let cont = if pre { "draw1".to_string() } else { next_phase(true) };
                push("fold", "Fold".into(), 0.0, children[0], inv, "terminal", &mut acts, &mut invs, &mut phases);
                let call = inv[other].min(self.fx.eff);
                let mut ci = inv;
                ci[player] = call;
                push("call", format!("Call {:.1}", call), call, children[1], ci, &cont, &mut acts, &mut invs, &mut phases);
                if children.len() > 2 {
                    let to = (inv[other] + bet).min(self.fx.eff);
                    let mut ri = inv;
                    ri[player] = to;
                    let ph = if pre { "preflop".into() } else { format!("bet{round}") };
                    push("raise", format!("Raise to {:.1}", to), to, children[2], ri, &ph, &mut acts, &mut invs, &mut phases);
                }
            }
            // post-draw: first actor (BB or opener-after-check) checks or bets.
            l if l.ends_with("-bet-bb") || l.ends_with("-bet-o-check") => {
                let close = next_phase(true);
                push("check", "Check".into(), 0.0, children[0], inv, &close, &mut acts, &mut invs, &mut phases);
                if children.len() > 1 {
                    let to = (inv[player] + bet).min(self.fx.eff);
                    let mut ci = inv;
                    ci[player] = to;
                    let pot = self.fx.pot(inv);
                    let frac = if pot > EPS { (to - inv[player]) / pot * 100.0 } else { 0.0 };
                    push("bet", format!("Bet {:.1} ({:.0}% pot)", to - inv[player], frac), to, children[1], ci, &format!("bet{round}"), &mut acts, &mut invs, &mut phases);
                }
            }
            // draw decision: children are draw actions (pat/1/2/...). Chips unchanged.
            l if l.ends_with("-bb-draw") || l.ends_with("-o-draw") => {
                let is_bb = l.ends_with("-bb-draw");
                let next = if is_bb { format!("draw{round}") } else { format!("bet{round}") };
                for (k, &child) in children.iter().enumerate() {
                    let to = self.target(child);
                    let lbl = if k == 0 { "Pat".to_string() } else { format!("Draw {k}") };
                    push("draw", lbl, k as f64, to, inv, &next, &mut acts, &mut invs, &mut phases);
                }
            }
            _ => {
                for (i, &child) in children.iter().enumerate() {
                    let to = self.target(child);
                    push("act", format!("Action {i}"), 0.0, to, inv, "postdraw", &mut acts, &mut invs, &mut phases);
                }
            }
        }
        (acts, invs, phases)
    }
}

/// Solve `spot` for fixed-limit triple draw and export the multi-street tree.
pub fn export_triple_draw_limit(
    game: &dyn Game,
    spot: Spot,
    model: &CardModel,
    iters: u64,
    raise_cap: usize,
    draw_late: usize,
    prune: f64,
) -> FullHandFile {
    let tree = build_triple_draw_limit(spot, model, raise_cap, NUM_DRAW_R1, draw_late);
    let sol = solve(&tree, iters);
    let (evs, reach) = action_values(&tree, &sol);

    let num_pre = model.pre_prior.len();
    let num_post = model.equity.share.len();
    let ndisp = game.display_classes().len();
    let mut pre_group = vec![0usize; num_pre];
    for p in 0..num_pre {
        pre_group[p] = game.pre_to_display(p);
    }
    let fx = Fx {
        eff: spot.depth_bb,
        ante: match spot.format {
            Format::Mtt => BB_ANTE,
            Format::Cash => 0.0,
        },
        small: BIG_BLIND,
        big: 2.0 * BIG_BLIND,
        num_pre,
        num_post,
    };
    let mut w = Walker {
        tree: &tree, sol: &sol, evs, reach, fx,
        nodes: BTreeMap::new(), pre_group, ndisp, prune,
    };
    let inv = [SMALL_BLIND, BIG_BLIND];
    w.walk(tree.root, inv, "preflop");

    let pre_classes = game.display_classes().into_iter().map(|(slug, label)| ClassInfo { slug, label }).collect();
    // generic made-hand tier labels; the web relabels per game (POST_LABELS).
    let post_classes = (0..num_post)
        .map(|i| ClassInfo {
            slug: format!("m{i}"),
            label: if i == 0 {
                "best made".into()
            } else if i + 1 == num_post {
                "worst / busted".into()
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
        purified_exploitability_mbb: None, // raw mix; not yet server-purified
        sizes: None, // fixed-limit: no NL size lattice
        pre_classes,
        post_classes,
        root: tree.root as i64,
        nodes: w.nodes,
    }
}

const NUM_DRAW_R1: usize = 4;

struct StreetAcc {
    space: &'static str,
    actions: Vec<String>,
    order: usize,
    strat: Vec<Vec<f64>>, // [class][action]
    wsum: Vec<f64>,       // [class]
}

/// Compact street-by-street summary: per street, the reach-weighted GTO action
/// mix per hand class (preflop, each draw, each betting round). Tens of KB vs the
/// 72MB full tree. Late draws are pat-only in the (4,1) abstraction (documented).
pub fn export_triple_draw_summary(
    game: &dyn Game,
    spot: Spot,
    model: &CardModel,
    iters: u64,
    raise_cap: usize,
    draw_late: usize,
) -> serde_json::Value {
    let tree = build_triple_draw_limit(spot, model, raise_cap, NUM_DRAW_R1, draw_late);
    let sol = solve(&tree, iters);
    let (_evs, reach) = action_values(&tree, &sol);
    let num_pre = model.pre_prior.len();
    let num_post = model.equity.share.len();
    let disp = game.display_classes();
    let ndisp = disp.len();

    let draw_labels = |n: usize| -> Vec<String> {
        (0..n).map(|k| if k == 0 { "pat".into() } else { format!("draw{k}") }).collect()
    };
    let mut streets: BTreeMap<String, StreetAcc> = BTreeMap::new();

    for id in 0..tree.nodes.len() {
        let node = &tree.nodes[id];
        let NodeBody::Decision { player, children } = &node.body else { continue };
        let na = children.len();
        if na < 2 {
            continue; // skip trivial 1-action nodes (pat-only late draws)
        }
        let label = node.label.as_str();
        let round = label
            .strip_prefix('r')
            .and_then(|s| s.split('-').next())
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0);
        // (key, space, fixed action labels, render order)
        let (key, space, actions, order): (String, &'static str, Vec<String>, usize) =
            if label == "pf-sb" {
                ("preflop".into(), "pre", vec!["fold".into(), "call".into(), "raise".into()], 0)
            } else if label == "pf-bb-check" {
                ("preflop_bb".into(), "pre", vec!["check".into(), "raise".into()], 1)
            } else if label.ends_with("-bb-draw") {
                (format!("draw{round}_oop"), if round == 1 { "pre" } else { "post" }, draw_labels(na), round * 10 + 2)
            } else if label.ends_with("-o-draw") {
                (format!("draw{round}_ip"), if round == 1 { "pre" } else { "post" }, draw_labels(na), round * 10 + 3)
            } else if label.ends_with("-bet-bb") {
                (format!("bet{round}_oop"), "post", vec!["check".into(), "bet".into()], round * 10 + 5)
            } else if label.ends_with("-bet-o-check") {
                (format!("bet{round}_ip"), "post", vec!["check".into(), "bet".into()], round * 10 + 6)
            } else if label.ends_with("-vs-bet") {
                (format!("bet{round}_vs"), if round == 0 { "pre" } else { "post" }, vec!["fold".into(), "call".into(), "raise".into()], round * 10 + 7)
            } else {
                continue;
            };

        let pre = space == "pre";
        let nclass = if pre { ndisp } else { num_post };
        let aw = actions.len();
        let acc = streets.entry(key).or_insert_with(|| StreetAcc {
            space,
            actions,
            order,
            strat: vec![vec![0.0; aw]; nclass],
            wsum: vec![0.0; nclass],
        });
        let nb = if pre { num_pre } else { num_post };
        let r = reach.get(&id);
        for b in 0..nb {
            let cls = if pre { game.pre_to_display(b) } else { b };
            let w = r.map(|v| v.get(b).copied().unwrap_or(0.0)).unwrap_or(0.0);
            if w <= 0.0 {
                continue;
            }
            let sb = sol.strategy(id, b);
            for a in 0..na.min(acc.strat[cls].len()) {
                acc.strat[cls][a] += w * sb.get(a).copied().unwrap_or(0.0);
            }
            acc.wsum[cls] += w;
        }
    }

    let mut keys: Vec<String> = streets.keys().cloned().collect();
    keys.sort_by_key(|k| streets[k].order);
    let mut out_streets: Vec<serde_json::Value> = Vec::new();
    for k in keys {
        let acc = &streets[&k];
        let mut rows = serde_json::Map::new();
        for c in 0..acc.strat.len() {
            if acc.wsum[c] <= 1e-9 {
                continue;
            }
            let slug = if acc.space == "pre" { disp[c].0.clone() } else { format!("m{c}") };
            let mut row = serde_json::Map::new();
            for (a, al) in acc.actions.iter().enumerate() {
                row.insert(al.clone(), serde_json::json!(r4(acc.strat[c][a] / acc.wsum[c])));
            }
            rows.insert(slug, serde_json::Value::Object(row));
        }
        out_streets.push(serde_json::json!({
            "key": k, "space": acc.space, "actions": acc.actions, "rows": rows,
        }));
    }

    serde_json::json!({
        "game": game.slug(),
        "format": spot.format.slug(),
        "depth_bb": spot.depth_bb as u32,
        "iterations": iters,
        "cap": raise_cap,
        "late_draws": draw_late,
        "exploitability_mbb": r4(sol.exploitability_mbb),
        "opener_ev_bb": r4(sol.opener_ev_bb),
        "pre_classes": disp.iter().map(|(s, l)| serde_json::json!({"slug": s, "label": l})).collect::<Vec<_>>(),
        "streets": out_streets,
    })
}
