//! Solve a spot and serialize its ranges to deterministic JSON.
//!
//! The 13 solve-buckets are aggregated to the 11 public display classes by
//! prior-weighted averaging, so the trainer shows the familiar class set while
//! the solve uses the finer smooth/rough granularity.

use deuce_abstract::HandClass;
use deuce_game::abstraction::PreBucket;
use deuce_game::precompute::NUM_PRE;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Spot};
use deuce_solver::{solve, Solution};
use serde::Serialize;
use std::collections::BTreeMap;

const DRAW_LABELS: [&str; 4] = ["pat", "draw1", "draw2", "draw3"];

/// One display class entry (for ordered UI rendering).
#[derive(Serialize)]
pub struct ClassInfo {
    pub slug: String,
    pub label: String,
}

/// Per-class action frequencies for the three spots.
pub type ClassTable = BTreeMap<String, BTreeMap<String, f64>>;

#[derive(Serialize)]
pub struct SpotRanges {
    pub rfi: ClassTable,
    pub bb_3bet: ClassTable,
    pub opener_vs_3bet: ClassTable,
    /// Open-limp line (only populated at depths with a post-draw street, >=50bb;
    /// empty otherwise). `bb_vs_limp` = BB facing the limp (check/raise),
    /// `opener_vs_iso` = limper facing BB's iso-raise (fold/call/3bet).
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub bb_vs_limp: ClassTable,
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub opener_vs_iso: ClassTable,
}

/// One refined sub-bucket of a display class: the holdings that favor a given
/// draw count, with their own solved draw-action mix and population share. Lets
/// the UI split a mixed class into "these hands draw N" groups.
#[derive(Serialize)]
pub struct DrawSubBucket {
    pub draw: usize, // favored draw count (0..=3)
    pub weight: f64, // population fraction WITHIN the display class
    pub strat: BTreeMap<String, f64>,
}
/// display-class slug -> its refined sub-buckets (best-first by population).
pub type SubTable = BTreeMap<String, Vec<DrawSubBucket>>;

/// Solved draw strategy (pat/draw1/draw2/draw3 per class) in the single-raised
/// pot, for the out-of-position (BB) and in-position (opener) player. `*_sub`
/// carry the refined per-favored-draw sub-buckets (empty for the legacy 2-7 path).
#[derive(Serialize)]
pub struct DrawSolution {
    pub oop: ClassTable,
    pub ip: ClassTable,
    #[serde(default, skip_serializing_if = "SubTable::is_empty")]
    pub oop_sub: SubTable,
    #[serde(default, skip_serializing_if = "SubTable::is_empty")]
    pub ip_sub: SubTable,
}

#[derive(Serialize)]
pub struct RangeFile {
    pub format: String,
    pub depth_bb: u32,
    pub iterations: u64,
    pub opener_ev_bb: f64,
    pub exploitability_mbb: f64,
    pub post_draw_betting: bool,
    pub abstraction_version: u32,
    pub classes: Vec<ClassInfo>,
    /// Fraction of all dealt hands in each display class (population weight), for
    /// the population-weighted range visualization.
    pub class_weights: BTreeMap<String, f64>,
    pub ranges: SpotRanges,
    pub draws: DrawSolution,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Prior-weighted aggregation of a decision node's strategy into display classes.
/// `action_labels[a]` names action index `a`; missing actions default to 0.
fn aggregate(
    sol: &Solution,
    model: &CardModel,
    node: usize,
    action_labels: &[&str],
) -> ClassTable {
    let na_present = sol.nactions(node);
    let mut out: ClassTable = BTreeMap::new();
    for hc in HandClass::ALL {
        // pre-buckets mapping to this display class, weighted by prior.
        let subs: Vec<PreBucket> = PreBucket::ALL
            .iter()
            .copied()
            .filter(|b| b.display_class() == hc)
            .collect();
        let wsum: f64 = subs.iter().map(|b| model.pre_prior[b.index()]).sum();
        let mut freqs = BTreeMap::new();
        for (a, label) in action_labels.iter().enumerate() {
            let mut acc = 0.0;
            if a < na_present && wsum > 0.0 {
                for b in &subs {
                    let w = model.pre_prior[b.index()];
                    acc += w * sol.strategy(node, b.index())[a];
                }
                acc /= wsum;
            }
            freqs.insert(label.to_string(), round4(acc));
        }
        out.insert(hc.slug().to_string(), freqs);
    }
    out
}

/// Solve `spot` for `iters` iterations and produce its serializable range file.
pub fn export_spot(spot: Spot, model: &CardModel, iters: u64) -> RangeFile {
    let tree = build_tree(spot, model);
    let sol = solve(&tree, iters);

    let root = tree.root;
    let bb = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!("root must be opener-open decision"),
    };
    let o3 = match &tree.nodes[bb].body {
        NodeBody::Decision { children, .. } if children.len() >= 3 => Some(children[2]),
        _ => None,
    };

    // Limp line: root child[2] is the open-limp (present only at >=50bb). It leads
    // to the BB facing the limp (check / iso-raise); its iso child is the limper
    // facing the iso (fold / call / 3bet). These are the "react to a limp" spots.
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

    // RFI now carries the limp action when offered (0 elsewhere).
    let rfi = aggregate(&sol, model, root, &["fold", "open", "limp"]);
    let bb_3bet = aggregate(&sol, model, bb, &["fold", "call", "3bet"]);
    let opener_vs_3bet = match o3 {
        Some(n) => aggregate(&sol, model, n, &["fold", "call", "4bet"]),
        None => ClassTable::new(),
    };
    let bb_vs_limp = match limp_node {
        Some(n) => aggregate(&sol, model, n, &["check", "raise"]),
        None => ClassTable::new(),
    };
    let opener_vs_iso = match opener_iso_node {
        Some(n) => aggregate(&sol, model, n, &["fold", "call", "3bet"]),
        None => ClassTable::new(),
    };

    // draw strategies in the single-raised (open-called) pot: bb_draw = call child of bb node
    let bb_draw = match &tree.nodes[bb].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    let draws = extract_draws(&sol, model, &tree, bb_draw);

    let classes = HandClass::ALL
        .iter()
        .map(|hc| ClassInfo {
            slug: hc.slug().to_string(),
            label: hc.label().to_string(),
        })
        .collect();

    // population weight per display class (sum of pre-bucket priors)
    let mut class_weights = BTreeMap::new();
    for hc in HandClass::ALL {
        let w: f64 = PreBucket::ALL
            .iter()
            .filter(|b| b.display_class() == hc)
            .map(|b| model.pre_prior[b.index()])
            .sum();
        class_weights.insert(hc.slug().to_string(), round4(w));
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
        draws,
    }
}

/// Extract the OOP (BB) and IP (opener) draw strategies in the single-raised pot.
/// `bb_draw` is BB's draw decision node; opener's draw decisions (one per BB draw
/// action, since the count is public) are reach-weighted by BB's marginal draw mix.
fn extract_draws(
    sol: &Solution,
    model: &CardModel,
    tree: &deuce_game::Tree,
    bb_draw: usize,
) -> DrawSolution {
    let oop = aggregate(sol, model, bb_draw, &DRAW_LABELS);

    // BB's marginal probability of each draw action (prior-weighted over buckets).
    let na = sol.nactions(bb_draw);
    let mut pa = [0.0f64; 4];
    let mut wsum = 0.0;
    for b in 0..NUM_PRE {
        let w = model.pre_prior[b];
        wsum += w;
        let s = sol.strategy(bb_draw, b);
        for a in 0..na {
            pa[a] += w * s[a];
        }
    }
    if wsum > 0.0 {
        for a in 0..na {
            pa[a] /= wsum;
        }
    }

    // opener's draw nodes are the children (transitions) of bb_draw.
    let bb_children = match &tree.nodes[bb_draw].body {
        NodeBody::Decision { children, .. } => children.clone(),
        _ => unreachable!(),
    };

    // accumulate opener draw, weighted by BB's draw mix.
    let mut ip_acc: BTreeMap<String, BTreeMap<String, f64>> = BTreeMap::new();
    for (a, &trans) in bb_children.iter().enumerate() {
        let opener_draw = match &tree.nodes[trans].body {
            NodeBody::Transition { child, .. } => *child,
            _ => continue,
        };
        let t = aggregate(sol, model, opener_draw, &DRAW_LABELS);
        for (slug, acts) in &t {
            let row = ip_acc.entry(slug.clone()).or_default();
            for (act, v) in acts {
                *row.entry(act.clone()).or_insert(0.0) += pa[a] * v;
            }
        }
    }
    // round
    let mut ip: ClassTable = BTreeMap::new();
    for (slug, acts) in ip_acc {
        let mut row = BTreeMap::new();
        for (act, v) in acts {
            row.insert(act, round4(v));
        }
        ip.insert(slug, row);
    }

    DrawSolution { oop, ip, oop_sub: SubTable::new(), ip_sub: SubTable::new() }
}

/// Manifest listing all available spots for the web app.
#[derive(Serialize)]
pub struct Manifest {
    pub abstraction_version: u32,
    pub iterations: u64,
    pub cash_depths: Vec<u32>,
    pub mtt_depths: Vec<u32>,
}

/// File name for a spot's range JSON, e.g. `cash_100bb.json`.
pub fn spot_filename(spot: Spot) -> String {
    format!("{}_{}bb.json", spot.format.slug(), spot.depth_bb as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_game::Format;

    fn model() -> Option<CardModel> {
        CardModel::load("../../ranges/card_model.json")
            .or_else(|| CardModel::load("ranges/card_model.json"))
    }

    #[test]
    fn export_is_byte_deterministic() {
        let Some(m) = model() else {
            eprintln!("skipping: card model not built");
            return;
        };
        let spot = Spot::new(Format::Cash, 100);
        let a = serde_json::to_string(&export_spot(spot, &m, 3000)).unwrap();
        let b = serde_json::to_string(&export_spot(spot, &m, 3000)).unwrap();
        assert_eq!(a, b, "range export is not byte-deterministic");
    }

    #[test]
    fn rfi_frequencies_are_in_range() {
        let Some(m) = model() else { return };
        let rf = export_spot(Spot::new(Format::Cash, 100), &m, 3000);
        for (_class, acts) in &rf.ranges.rfi {
            let sum: f64 = acts.values().sum();
            assert!((sum - 1.0).abs() < 1e-3, "RFI freqs must sum to 1: {sum}");
            for &v in acts.values() {
                assert!((0.0..=1.0).contains(&v));
            }
        }
    }
}
