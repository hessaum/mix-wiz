//! Generic solve + export for any [`Game`](deuce_game::Game) variant, driven by
//! the trait rather than the 2-7-specific abstraction. Produces the same JSON
//! shape as the 2-7 exporter so the web app renders every variant identically.

use crate::export::{ClassInfo, ClassTable, DrawSolution, RangeFile, SpotRanges};
use deuce_game::precompute::NUM_DRAW_ACTIONS;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Game, Spot};
use deuce_solver::{solve, Solution};
use std::collections::BTreeMap;

const DRAW_LABELS: [&str; NUM_DRAW_ACTIONS] = ["pat", "draw1", "draw2", "draw3"];

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Prior-weighted aggregation of a node's strategy from solve-buckets to the
/// game's display classes.
fn aggregate(
    game: &dyn Game,
    sol: &Solution,
    model: &CardModel,
    node: usize,
    labels: &[&str],
) -> ClassTable {
    let ndisp = game.display_classes().len();
    let na_present = sol.nactions(node);
    // group pre-buckets by display class
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); ndisp];
    for p in 0..game.num_pre() {
        groups[game.pre_to_display(p)].push(p);
    }
    let classes = game.display_classes();
    let mut out: ClassTable = BTreeMap::new();
    for (d, (slug, _)) in classes.iter().enumerate() {
        let subs = &groups[d];
        let wsum: f64 = subs.iter().map(|&p| model.pre_prior[p]).sum();
        let mut row = BTreeMap::new();
        for (a, label) in labels.iter().enumerate() {
            let mut acc = 0.0;
            if a < na_present && wsum > 0.0 {
                for &p in subs {
                    acc += model.pre_prior[p] * sol.strategy(node, p)[a];
                }
                acc /= wsum;
            }
            row.insert(label.to_string(), round4(acc));
        }
        out.insert(slug.clone(), row);
    }
    out
}

/// Solve `spot` for `game` and produce its range file.
pub fn export_variant_spot(
    game: &dyn Game,
    spot: Spot,
    model: &CardModel,
    iters: u64,
) -> RangeFile {
    let tree = build_tree(spot, model);
    let sol = solve(&tree, iters);

    let root = tree.root;
    let bb = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    let o3 = match &tree.nodes[bb].body {
        NodeBody::Decision { children, .. } if children.len() >= 3 => Some(children[2]),
        _ => None,
    };
    let bb_draw = match &tree.nodes[bb].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };

    // Limp line (>=50bb): root child[2] = open-limp -> BB vs limp (check/raise);
    // its iso child = limper vs iso (fold/call/3bet).
    let limp_node = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } if children.len() >= 3 => Some(children[2]),
        _ => None,
    };
    let opener_iso_node = match limp_node {
        Some(n) => match &tree.nodes[n].body {
            NodeBody::Decision { children, .. } if children.len() >= 2 => Some(children[1]),
            _ => None,
        },
        None => None,
    };

    let rfi = aggregate(game, &sol, model, root, &["fold", "open", "limp"]);
    let bb_3bet = aggregate(game, &sol, model, bb, &["fold", "call", "3bet"]);
    let opener_vs_3bet = match o3 {
        Some(n) => aggregate(game, &sol, model, n, &["fold", "call", "4bet"]),
        None => ClassTable::new(),
    };
    let bb_vs_limp = match limp_node {
        Some(n) => aggregate(game, &sol, model, n, &["check", "raise"]),
        None => ClassTable::new(),
    };
    let opener_vs_iso = match opener_iso_node {
        Some(n) => aggregate(game, &sol, model, n, &["fold", "call", "3bet"]),
        None => ClassTable::new(),
    };

    // draws: OOP = BB draw node; IP = opener draw, weighted by BB's draw mix
    let oop = aggregate(game, &sol, model, bb_draw, &DRAW_LABELS);
    let na = sol.nactions(bb_draw);
    let mut pa = [0.0f64; NUM_DRAW_ACTIONS];
    let mut wsum = 0.0;
    for p in 0..game.num_pre() {
        let w = model.pre_prior[p];
        wsum += w;
        let s = sol.strategy(bb_draw, p);
        for a in 0..na {
            pa[a] += w * s[a];
        }
    }
    if wsum > 0.0 {
        for a in 0..na {
            pa[a] /= wsum;
        }
    }
    let bb_children = match &tree.nodes[bb_draw].body {
        NodeBody::Decision { children, .. } => children.clone(),
        _ => unreachable!(),
    };
    let mut ip_acc: BTreeMap<String, BTreeMap<String, f64>> = BTreeMap::new();
    for (a, &trans) in bb_children.iter().enumerate() {
        let opener_draw = match &tree.nodes[trans].body {
            NodeBody::Transition { child, .. } => *child,
            _ => continue,
        };
        let t = aggregate(game, &sol, model, opener_draw, &DRAW_LABELS);
        for (slug, acts) in &t {
            let row = ip_acc.entry(slug.clone()).or_default();
            for (act, v) in acts {
                *row.entry(act.clone()).or_insert(0.0) += pa[a] * v;
            }
        }
    }
    let mut ip: ClassTable = BTreeMap::new();
    for (slug, acts) in ip_acc {
        let mut row = BTreeMap::new();
        for (act, v) in acts {
            row.insert(act, round4(v));
        }
        ip.insert(slug, row);
    }

    let classes = game
        .display_classes()
        .into_iter()
        .map(|(slug, label)| ClassInfo { slug, label })
        .collect();
    let mut class_weights = BTreeMap::new();
    let ndisp = game.display_classes().len();
    let mut wts = vec![0.0f64; ndisp];
    for p in 0..game.num_pre() {
        wts[game.pre_to_display(p)] += model.pre_prior[p];
    }
    for (d, (slug, _)) in game.display_classes().iter().enumerate() {
        class_weights.insert(slug.clone(), round4(wts[d]));
    }

    RangeFile {
        format: spot.format.slug().to_string(),
        depth_bb: spot.depth_bb as u32,
        iterations: iters,
        opener_ev_bb: round4(sol.opener_ev_bb),
        exploitability_mbb: round4(sol.exploitability_mbb),
        post_draw_betting: spot.has_post_draw_betting(),
        abstraction_version: model.abstraction_version,
        classes,
        class_weights,
        ranges: SpotRanges {
            rfi,
            bb_3bet,
            opener_vs_3bet,
            bb_vs_limp,
            opener_vs_iso,
        },
        draws: DrawSolution { oop, ip },
    }
}
