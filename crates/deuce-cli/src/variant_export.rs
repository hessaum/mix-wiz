//! Generic solve + export for any [`Game`](deuce_game::Game) variant, driven by
//! the trait rather than the 2-7-specific abstraction. Produces the same JSON
//! shape as the 2-7 exporter so the web app renders every variant identically.

use crate::export::{
    ClassInfo, ClassTable, DrawSolution, DrawSubBucket, RangeFile, SpotRanges, SubTable,
    PURIFY_THRESHOLD,
};
use deuce_game::precompute::NUM_DRAW_ACTIONS;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Game, Spot};
use deuce_solver::{action_values, exploitability_of, solve, NodeReach, Solution};
use std::collections::BTreeMap;

const DRAW_LABELS: [&str; NUM_DRAW_ACTIONS] = ["pat", "draw1", "draw2", "draw3"];

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Number of solve buckets in the model (refined or legacy).
fn n_solve(model: &CardModel) -> usize {
    model.pre_prior.len()
}
/// Display-class index of solve bucket `s` (maps through the fine-bucket table
/// when the model is refined, else 1:1 with pre-buckets).
fn solve_disp(game: &dyn Game, model: &CardModel, s: usize) -> usize {
    match &model.fine_pre {
        Some(fp) => game.pre_to_display(fp[s]),
        None => game.pre_to_display(s),
    }
}

/// Reach-weighted aggregation of a node's strategy from solve-buckets to the
/// game's display classes: each solve bucket contributes by its probability of
/// actually reaching `node` under the solved profile (prior only as a fallback
/// for classes that essentially never arrive). Mirrors `export::aggregate` so
/// variant display tables match the holdings that actually reach filtered nodes
/// (opener-vs-3bet etc.), not the dealt population. At the root, reach = prior.
fn aggregate(
    game: &dyn Game,
    sol: &Solution,
    model: &CardModel,
    reach: &NodeReach,
    node: usize,
    labels: &[&str],
) -> ClassTable {
    let ndisp = game.display_classes().len();
    let na_present = sol.nactions(node);
    let rv = reach.get(&node);
    // group solve buckets by display class
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); ndisp];
    for s in 0..n_solve(model) {
        groups[solve_disp(game, model, s)].push(s);
    }
    let classes = game.display_classes();
    let mut out: ClassTable = BTreeMap::new();
    for (d, (slug, _)) in classes.iter().enumerate() {
        let subs = &groups[d];
        // reach weight per solve bucket; fall back to prior if this class never
        // reaches the node (reach mass ~0).
        let mut w: Vec<f64> = subs
            .iter()
            .map(|&p| rv.and_then(|r| r.get(p)).copied().unwrap_or(0.0))
            .collect();
        let mut wsum: f64 = w.iter().sum();
        if wsum <= 1e-12 {
            w = subs.iter().map(|&p| model.pre_prior[p]).collect();
            wsum = w.iter().sum();
        }
        let mut row = BTreeMap::new();
        for (a, label) in labels.iter().enumerate() {
            let mut acc = 0.0;
            if a < na_present && wsum > 0.0 {
                for (i, &p) in subs.iter().enumerate() {
                    acc += w[i] * sol.strategy(node, p)[a];
                }
                acc /= wsum;
            }
            row.insert(label.to_string(), round4(acc));
        }
        out.insert(slug.clone(), row);
    }
    out
}

/// Refined sub-buckets for a draw node: per display class, the holdings grouped
/// by their favored draw, each with its population share (within the class) and
/// its solved draw-action mix. `strat_of(s)` returns solve bucket `s`'s mix.
/// Empty unless the model is refined (`fine_draw` present).
fn sub_table(
    game: &dyn Game,
    model: &CardModel,
    strat_of: impl Fn(usize) -> [f64; NUM_DRAW_ACTIONS],
) -> SubTable {
    let Some(fine_draw) = model.fine_draw.as_ref() else {
        return SubTable::new();
    };
    let classes = game.display_classes();
    let ndisp = classes.len();
    let mut acc: BTreeMap<(usize, usize), (f64, [f64; NUM_DRAW_ACTIONS])> = BTreeMap::new();
    for s in 0..n_solve(model) {
        let w = model.pre_prior[s];
        if w <= 0.0 {
            continue;
        }
        let d = solve_disp(game, model, s);
        let draw = fine_draw[s];
        let st = strat_of(s);
        let e = acc.entry((d, draw)).or_insert((0.0, [0.0; NUM_DRAW_ACTIONS]));
        e.0 += w;
        for a in 0..NUM_DRAW_ACTIONS {
            e.1[a] += w * st[a];
        }
    }
    let mut disp_w = vec![0.0f64; ndisp];
    for (&(d, _), &(w, _)) in &acc {
        disp_w[d] += w;
    }
    let mut out: SubTable = BTreeMap::new();
    for (&(d, draw), &(w, st)) in &acc {
        if w <= 0.0 {
            continue;
        }
        let within = if disp_w[d] > 0.0 { w / disp_w[d] } else { 0.0 };
        let mut sm = BTreeMap::new();
        for a in 0..NUM_DRAW_ACTIONS {
            sm.insert(DRAW_LABELS[a].to_string(), round4(st[a] / w));
        }
        out.entry(classes[d].0.clone()).or_default().push(DrawSubBucket {
            draw,
            weight: round4(within),
            strat: sm,
        });
    }
    for v in out.values_mut() {
        v.sort_by(|a, b| b.weight.partial_cmp(&a.weight).unwrap_or(std::cmp::Ordering::Equal));
    }
    out
}

/// Fetch a solve bucket's draw-action mix at `node` as a fixed array.
fn strat_arr(sol: &Solution, node: usize, s: usize) -> [f64; NUM_DRAW_ACTIONS] {
    let st = sol.strategy(node, s);
    let mut a = [0.0f64; NUM_DRAW_ACTIONS];
    for i in 0..st.len().min(NUM_DRAW_ACTIONS) {
        a[i] = st[i];
    }
    a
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
    // Serialize the display-purified profile and certify THAT profile, exactly
    // as in `export::export_spot` (`sol` keeps the raw certificate + EV).
    let pure = sol.purified(PURIFY_THRESHOLD);
    let purified_exploitability_mbb = exploitability_of(&tree, &pure);
    // Per-node own-reach under the purified (displayed) profile — the aggregation
    // weights for every display table below (at the root this equals the prior).
    let (_evs, reach) = action_values(&tree, &pure);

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

    let rfi = aggregate(game, &pure, model, &reach, root, &["fold", "open", "limp"]);
    let bb_3bet = aggregate(game, &pure, model, &reach, bb, &["fold", "call", "3bet"]);
    let opener_vs_3bet = match o3 {
        Some(n) => aggregate(game, &pure, model, &reach, n, &["fold", "call", "4bet"]),
        None => ClassTable::new(),
    };
    let bb_vs_limp = match limp_node {
        Some(n) => aggregate(game, &pure, model, &reach, n, &["check", "raise"]),
        None => ClassTable::new(),
    };
    let opener_vs_iso = match opener_iso_node {
        Some(n) => aggregate(game, &pure, model, &reach, n, &["fold", "call", "3bet"]),
        None => ClassTable::new(),
    };

    // draws: OOP = BB draw node; IP = opener draw, weighted by BB's draw mix.
    // BB's draw marginal is reach-weighted (BB only reaches bb_draw after calling),
    // falling back to prior if the node was unreached.
    let oop = aggregate(game, &pure, model, &reach, bb_draw, &DRAW_LABELS);
    let na = pure.nactions(bb_draw);
    let rv_draw = reach.get(&bb_draw);
    let mut pa = [0.0f64; NUM_DRAW_ACTIONS];
    let mut wsum = 0.0;
    for p in 0..n_solve(model) {
        let w = rv_draw
            .and_then(|r| r.get(p))
            .copied()
            .unwrap_or(model.pre_prior[p]);
        wsum += w;
        let s = pure.strategy(bb_draw, p);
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
        let t = aggregate(game, &pure, model, &reach, opener_draw, &DRAW_LABELS);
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

    // Refined sub-buckets (only populated when the model is fine-grained). OOP is
    // the BB draw node; IP is the opener's draw weighted over BB's draw mix.
    let ip_nodes: Vec<(usize, f64)> = bb_children
        .iter()
        .enumerate()
        .filter_map(|(a, &trans)| match &tree.nodes[trans].body {
            NodeBody::Transition { child, .. } => Some((*child, pa[a])),
            _ => None,
        })
        .collect();
    let oop_sub = sub_table(game, model, |s| strat_arr(&pure, bb_draw, s));
    let ip_sub = sub_table(game, model, |s| {
        let mut acc = [0.0f64; NUM_DRAW_ACTIONS];
        for &(node, w) in &ip_nodes {
            let st = strat_arr(&pure, node, s);
            for a in 0..NUM_DRAW_ACTIONS {
                acc[a] += w * st[a];
            }
        }
        acc
    });

    let classes = game
        .display_classes()
        .into_iter()
        .map(|(slug, label)| ClassInfo { slug, label })
        .collect();
    let mut class_weights = BTreeMap::new();
    let ndisp = game.display_classes().len();
    let mut wts = vec![0.0f64; ndisp];
    for s in 0..n_solve(model) {
        wts[solve_disp(game, model, s)] += model.pre_prior[s];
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
        purified_exploitability_mbb: round4(purified_exploitability_mbb),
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
        draws: DrawSolution { oop, ip, oop_sub, ip_sub },
    }
}
