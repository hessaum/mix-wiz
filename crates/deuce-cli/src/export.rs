//! Solve a spot and serialize its ranges to deterministic JSON.
//!
//! The 13 solve-buckets are aggregated to the 11 public display classes by
//! REACH-weighted averaging (prior × own-strategy probability of arriving at the
//! node under the solved profile), so downstream tables (e.g. opener-vs-3bet)
//! reflect the holdings that actually get there — prior-weighting counted
//! never-arriving sub-buckets at full weight and distorted every node below the
//! root. At the root, reach = prior, so RFI is unchanged.

use deuce_abstract::HandClass;
use deuce_game::abstraction::PreBucket;
use deuce_game::precompute::NUM_PRE;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Spot};
use deuce_solver::{action_values, exploitability_of, solve, NodeReach, Solution};
use serde::Serialize;
use std::collections::BTreeMap;

const DRAW_LABELS: [&str; 4] = ["pat", "draw1", "draw2", "draw3"];

/// Display purification threshold: per (node, bucket) row, actions mixed below
/// this probability are snapped to 0 and the row renormalized BEFORE any
/// aggregation or serialization. Must match `PURIFY_THRESHOLD` in
/// `web/src/lib/ranges.ts` — the web no longer re-purifies, it renders these
/// frequencies as-is, so the exported `purified_exploitability_mbb` certifies
/// exactly the strategy users see.
///
/// Set to strip only CFR numerical dust (dominated actions the solver left at a
/// fraction of a percent), NOT genuine equilibrium mixing. A `purify_sweep`
/// (cash 100bb, 60k iters) measured the exploitability cost of purification —
/// dominated by the post-draw betting street, where thin value / bluff-catch
/// nodes carry real 1–15% mixes:
///   0.001 → 0.48 mbb   0.005 → 5.3 mbb   0.01 → 21 mbb   0.03 → 86 mbb
/// The old 0.03 was chosen cosmetically and destroyed real mixed strategies
/// (turning a 0.0128 mbb solve into an 0.086 bb displayed strategy). 0.001 keeps
/// the displayed profile within ~0.5 mbb of the true equilibrium — negligible in
/// poker terms — while still removing sub-0.1% noise. Shallow (check-down) spots
/// have no post-draw tree and purify essentially for free either way.
pub const PURIFY_THRESHOLD: f64 = 0.001;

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
    /// Certificate for the RAW average strategy (what the solver converged to).
    pub exploitability_mbb: f64,
    /// Certificate for the PURIFIED profile actually serialized below (rows
    /// snapped at [`PURIFY_THRESHOLD`] and renormalized). This is the number
    /// the UI must surface next to displayed frequencies.
    pub purified_exploitability_mbb: f64,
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

/// Reach-weighted aggregation of a decision node's strategy into display classes.
/// Each pre-bucket contributes by the probability it actually REACHES this node
/// under the solved profile (prior × the acting player's own strategy along the
/// path), so a class's displayed mix reflects the holdings that get here — not
/// the population at large. Classes with ~zero reach at the node fall back to
/// prior weights (their row is then a range-agnostic readout, not an in-play
/// mix). `action_labels[a]` names action index `a`; missing actions default to 0.
fn aggregate(
    sol: &Solution,
    model: &CardModel,
    reach: &NodeReach,
    node: usize,
    action_labels: &[&str],
) -> ClassTable {
    let na_present = sol.nactions(node);
    let rv = reach.get(&node);
    let mut out: ClassTable = BTreeMap::new();
    for hc in HandClass::ALL {
        // pre-buckets mapping to this display class, weighted by reach.
        let subs: Vec<PreBucket> = PreBucket::ALL
            .iter()
            .copied()
            .filter(|b| b.display_class() == hc)
            .collect();
        let mut w: Vec<f64> = subs
            .iter()
            .map(|b| rv.and_then(|r| r.get(b.index())).copied().unwrap_or(0.0))
            .collect();
        let mut wsum: f64 = w.iter().sum();
        if wsum <= 1e-12 {
            w = subs.iter().map(|b| model.pre_prior[b.index()]).collect();
            wsum = w.iter().sum();
        }
        let mut freqs = BTreeMap::new();
        for (a, label) in action_labels.iter().enumerate() {
            let mut acc = 0.0;
            if a < na_present && wsum > 0.0 {
                for (i, b) in subs.iter().enumerate() {
                    acc += w[i] * sol.strategy(node, b.index())[a];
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
    // Everything serialized below comes from the display-purified profile, and
    // that exact profile is re-certified with an exact tree walk — so the JSON's
    // frequencies and its `purified_exploitability_mbb` describe the SAME
    // strategy. (`sol` is still used for the raw certificate + opener EV.)
    let pure = sol.purified(PURIFY_THRESHOLD);
    let purified_exploitability_mbb = exploitability_of(&tree, &pure);
    // Per-node own-reach under the purified (displayed) profile: the aggregation
    // weights for every table below (at the root this equals the prior).
    let (_evs, reach) = action_values(&tree, &pure);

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
    let rfi = aggregate(&pure, model, &reach, root, &["fold", "open", "limp"]);
    let bb_3bet = aggregate(&pure, model, &reach, bb, &["fold", "call", "3bet"]);
    let opener_vs_3bet = match o3 {
        Some(n) => aggregate(&pure, model, &reach, n, &["fold", "call", "4bet"]),
        None => ClassTable::new(),
    };
    let bb_vs_limp = match limp_node {
        Some(n) => aggregate(&pure, model, &reach, n, &["check", "raise"]),
        None => ClassTable::new(),
    };
    let opener_vs_iso = match opener_iso_node {
        Some(n) => aggregate(&pure, model, &reach, n, &["fold", "call", "3bet"]),
        None => ClassTable::new(),
    };

    // draw strategies in the single-raised (open-called) pot: bb_draw = call child of bb node
    let bb_draw = match &tree.nodes[bb].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    let draws = extract_draws(&pure, model, &reach, &tree, bb_draw);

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
        draws,
    }
}

/// Extract the OOP (BB) and IP (opener) draw strategies in the single-raised pot.
/// `bb_draw` is BB's draw decision node; opener's draw decisions (one per BB draw
/// action, since the count is public) are reach-weighted by BB's marginal draw mix.
fn extract_draws(
    sol: &Solution,
    model: &CardModel,
    reach: &NodeReach,
    tree: &deuce_game::Tree,
    bb_draw: usize,
) -> DrawSolution {
    let oop = aggregate(sol, model, reach, bb_draw, &DRAW_LABELS);

    // BB's marginal probability of each draw action, weighted by BB's actual
    // reach at the draw node (falls back to prior if the node was never visited).
    let wv: Vec<f64> = match reach.get(&bb_draw) {
        Some(r) => (0..NUM_PRE).map(|b| r.get(b).copied().unwrap_or(0.0)).collect(),
        None => (0..NUM_PRE).map(|b| model.pre_prior[b]).collect(),
    };
    let na = sol.nactions(bb_draw);
    let mut pa = [0.0f64; 4];
    let mut wsum = 0.0;
    for b in 0..NUM_PRE {
        let w = wv[b];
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
        let t = aggregate(sol, model, reach, opener_draw, &DRAW_LABELS);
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
