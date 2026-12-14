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
use deuce_game::{build_tree_with, CardModel, Spot, Tree, TreeConfig};
use deuce_solver::{action_values, exploitability_of, solve, NodeReach, Solution};
use serde::Serialize;
use std::collections::BTreeMap;

/// The opener's root decision and its optional children, identified by node
/// label (the TreeConfig decides which exist, so positions alone are ambiguous).
pub struct RootKids {
    pub root: usize,
    /// BB facing the sized open.
    pub bb_vs_open: usize,
    /// Action labels of the BB-vs-open node in child order: `fold`, `call`,
    /// `3bet` (primary), then `3bet_small` / `3bet_big` / `3bet_jam` per extra
    /// 3-bet size (absent in production).
    pub bb_vs_open_labels: Vec<&'static str>,
    /// Opener facing the primary 3-bet (`opener-vs-3bet`), if any.
    pub opener_vs_3bet: Option<usize>,
    /// Opener facing each extra 3-bet, as `(bb_3bet key, node)`.
    pub opener_vs_3bet_extra: Vec<(&'static str, usize)>,
    /// BB facing the open-limp (`bb-vs-limp`), if offered.
    pub bb_vs_limp: Option<usize>,
    /// Limper facing BB's small (~pot) iso-raise (`opener-vs-iso`), if reachable.
    pub opener_vs_iso: Option<usize>,
    /// Limper facing BB's big iso-raise (`opener-vs-iso-big`), if offered.
    pub opener_vs_iso_big: Option<usize>,
    /// Action labels of the BB-vs-limp node in child order: `check`, then one
    /// per iso child (`iso`, `iso_big`, `iso_3`).
    pub bb_vs_limp_labels: Vec<&'static str>,
    /// BB facing the open-jam (`bb-vs-openjam`), if offered.
    pub bb_vs_openjam: Option<usize>,
    /// Root action labels in child order (fold, open, [limp], [jam]).
    pub root_labels: Vec<&'static str>,
}

pub fn root_kids(tree: &Tree) -> RootKids {
    let root = tree.root;
    let kids = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } => children.clone(),
        _ => unreachable!("root must be opener-open decision"),
    };
    let mut rk = RootKids {
        root,
        bb_vs_open: kids[1],
        bb_vs_open_labels: vec!["fold", "call"],
        opener_vs_3bet: None,
        opener_vs_3bet_extra: Vec::new(),
        bb_vs_limp: None,
        opener_vs_iso: None,
        opener_vs_iso_big: None,
        bb_vs_limp_labels: Vec::new(),
        bb_vs_openjam: None,
        root_labels: vec!["fold", "open"],
    };
    if let NodeBody::Decision { children, .. } = &tree.nodes[kids[1]].body {
        for &k in &children[2..] {
            let key = match tree.nodes[k].label.as_str() {
                "opener-vs-3bet" => {
                    rk.opener_vs_3bet = Some(k);
                    "3bet"
                }
                "opener-vs-3bet-small" => "3bet_small",
                "opener-vs-3bet-big" => "3bet_big",
                "opener-vs-3bet-jam" => "3bet_jam",
                other => panic!("unknown bb-vs-open child '{other}'"),
            };
            if key != "3bet" {
                rk.opener_vs_3bet_extra.push((key, k));
            }
            rk.bb_vs_open_labels.push(key);
        }
    }
    for &c in &kids[2..] {
        match tree.nodes[c].label.as_str() {
            "bb-vs-limp" => {
                rk.bb_vs_limp = Some(c);
                rk.root_labels.push("limp");
                rk.bb_vs_limp_labels.push("check");
                if let NodeBody::Decision { children, .. } = &tree.nodes[c].body {
                    for &k in &children[1..] {
                        match tree.nodes[k].label.as_str() {
                            "opener-vs-iso" => {
                                rk.opener_vs_iso = Some(k);
                                rk.bb_vs_limp_labels.push("iso");
                            }
                            "opener-vs-iso-big" => {
                                rk.opener_vs_iso_big = Some(k);
                                rk.bb_vs_limp_labels.push("iso_big");
                            }
                            "opener-vs-iso-3" => rk.bb_vs_limp_labels.push("iso_3"),
                            other => panic!("unknown bb-vs-limp child '{other}'"),
                        }
                    }
                }
            }
            "bb-vs-openjam" => {
                rk.bb_vs_openjam = Some(c);
                rk.root_labels.push("jam");
            }
            other => panic!("unknown opener-open child '{other}'"),
        }
    }
    rk
}

/// Overall (reach-weighted over the acting player's whole range) action
/// frequencies at `node`, keyed by `labels`. Empty if the node is unreached.
pub fn overall_freqs(sol: &Solution, reach: &NodeReach, node: usize, labels: &[&str]) -> BTreeMap<String, f64> {
    let mut out = BTreeMap::new();
    let Some(rv) = reach.get(&node) else { return out };
    let na = sol.nactions(node);
    let tot: f64 = rv.iter().sum();
    if tot <= 1e-15 {
        return out;
    }
    for (a, l) in labels.iter().enumerate() {
        if a >= na {
            break;
        }
        let mut acc = 0.0;
        for (b, &r) in rv.iter().enumerate() {
            acc += r * sol.strategy(node, b)[a];
        }
        out.insert(l.to_string(), round4(acc / tot));
    }
    out
}

/// Probe / study summary of one HU solve (not part of the web JSON).
#[derive(Serialize, Clone, Debug)]
pub struct HuSummary {
    pub open_to: f64,
    pub limp: bool,
    pub post_draw: bool,
    pub open_jam: bool,
    pub nodes: usize,
    pub infosets: usize,
    pub solve_secs: f64,
    pub opener_ev_bb: f64,
    pub exploitability_mbb: f64,
    pub purified_exploitability_mbb: f64,
    /// Opener root mix over its whole range (prior-weighted).
    pub root: BTreeMap<String, f64>,
    /// Reach-weighted mixes at the key reaction nodes.
    pub bb_vs_open: BTreeMap<String, f64>,
    /// Opener's overall mix facing each BB 3-bet (`3bet`, and `3bet_small` /
    /// `3bet_big` / `3bet_jam` when the lattice has them).
    pub opener_vs_3bets: BTreeMap<String, BTreeMap<String, f64>>,
    pub bb_vs_limp: BTreeMap<String, f64>,
    pub opener_vs_iso: BTreeMap<String, f64>,
    pub opener_vs_iso_big: BTreeMap<String, f64>,
    pub bb_vs_openjam: BTreeMap<String, f64>,
    /// Probability the BB reaches its decision facing the limp / open-jam
    /// (= opener's overall limp / jam frequency).
    pub limp_reach: f64,
    /// Per display class: prior-weighted EV (bb) of each root action (fold /
    /// open / limp / jam) under the solved profile — shows whether a class's limp
    /// is a strict preference or an indifference.
    pub root_action_ev: BTreeMap<String, BTreeMap<String, f64>>,
}

/// Prior-weighted per-class EV of each root action. `class_of(b)` names the
/// display class of solve bucket `b`.
pub fn root_action_ev(
    tree: &Tree,
    evs: &deuce_solver::NodeActionEv,
    rk: &RootKids,
    class_of: &dyn Fn(usize) -> String,
) -> BTreeMap<String, BTreeMap<String, f64>> {
    let mut acc: BTreeMap<String, (f64, Vec<f64>)> = BTreeMap::new();
    let Some(ev) = evs.get(&rk.root) else { return BTreeMap::new() };
    for (b, row) in ev.iter().enumerate() {
        let w = tree.priors[0][b];
        let e = acc.entry(class_of(b)).or_insert((0.0, vec![0.0; row.len()]));
        e.0 += w;
        for (a, v) in row.iter().enumerate() {
            e.1[a] += w * v;
        }
    }
    acc.into_iter()
        .map(|(c, (w, v))| {
            let m = rk
                .root_labels
                .iter()
                .enumerate()
                .map(|(a, l)| (l.to_string(), if w > 0.0 { round4(v[a] / w) } else { 0.0 }))
                .collect();
            (c, m)
        })
        .collect()
}

#[allow(clippy::too_many_arguments)]
pub fn hu_summary(
    tree: &Tree,
    cfg: &TreeConfig,
    sol: &Solution,
    pure: &Solution,
    purified_expl: f64,
    reach: &NodeReach,
    rk: &RootKids,
    solve_secs: f64,
    root_action_ev: BTreeMap<String, BTreeMap<String, f64>>,
) -> HuSummary {
    let root = overall_freqs(pure, reach, rk.root, &rk.root_labels);
    let limp_reach = root.get("limp").copied().unwrap_or(0.0);
    let get = |n: Option<usize>, l: &[&str]| n.map(|n| overall_freqs(pure, reach, n, l)).unwrap_or_default();
    HuSummary {
        open_to: cfg.sizes.open_to,
        limp: cfg.allow_limp,
        post_draw: cfg.post_draw_betting,
        open_jam: rk.bb_vs_openjam.is_some(),
        nodes: tree.nodes.len(),
        infosets: tree.infoset_count(),
        solve_secs,
        opener_ev_bb: sol.opener_ev_bb,
        exploitability_mbb: sol.exploitability_mbb,
        purified_exploitability_mbb: purified_expl,
        root,
        bb_vs_open: overall_freqs(pure, reach, rk.bb_vs_open, &rk.bb_vs_open_labels),
        opener_vs_3bets: rk
            .opener_vs_3bet
            .map(|n| ("3bet", n))
            .into_iter()
            .chain(rk.opener_vs_3bet_extra.iter().copied())
            .map(|(k, n)| (k.to_string(), overall_freqs(pure, reach, n, &["fold", "call", "4bet"])))
            .collect(),
        bb_vs_limp: get(rk.bb_vs_limp, &rk.bb_vs_limp_labels),
        opener_vs_iso: get(rk.opener_vs_iso, &["fold", "call", "3bet"]),
        opener_vs_iso_big: get(rk.opener_vs_iso_big, &["fold", "call", "3bet"]),
        bb_vs_openjam: get(rk.bb_vs_openjam, &["fold", "call"]),
        limp_reach,
        root_action_ev,
    }
}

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
    /// Opener facing the BB's extra 3-bet sizes (`bb_3bet` keys `3bet_small` /
    /// `3bet_big` / `3bet_jam`): fold/call/4bet (`4bet` 0 facing the jam). Only
    /// when the tree has a richer BB 3-bet lattice (not in production).
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub opener_vs_3bet_small: ClassTable,
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub opener_vs_3bet_big: ClassTable,
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub opener_vs_3bet_jam: ClassTable,
    /// Open-limp line (empty when the tree offers no limp). `bb_vs_limp` = BB
    /// facing the limp (`check` / `iso` / `iso_big`), `opener_vs_iso` = limper
    /// facing BB's small iso (fold/call/3bet).
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub bb_vs_limp: ClassTable,
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub opener_vs_iso: ClassTable,
    /// Limper facing the BB's big iso (`sizes.iso_to[1]`): fold/call/3bet (the
    /// "3bet" is the all-in when capped; the table is fold/call-only data with
    /// `3bet` 0 when the big iso is itself all-in).
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub opener_vs_iso_big: ClassTable,
    /// BB facing the opener's open-jam (fold/call); only when the tree offers an
    /// open-jam (shove-or-fold depths).
    #[serde(default, skip_serializing_if = "ClassTable::is_empty")]
    pub bb_vs_openjam: ClassTable,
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
    /// The tree's nominal pre-draw sizes (bb, "to" amounts, uncapped — the web
    /// caps at `depth_bb`). Omitted only for the legacy tree, so legacy exports
    /// stay byte-identical.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sizes: Option<SizesOut>,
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

/// Keys of the `bb_3bet` table: `fold` / `call` / `3bet` (always, `3bet` 0
/// when no 3-bet fits) plus one key per extra 3-bet in the tree.
pub fn bb_3bet_labels(rk: &RootKids) -> Vec<&'static str> {
    let mut l = vec!["fold", "call", "3bet"];
    l.extend(rk.opener_vs_3bet_extra.iter().map(|e| e.0));
    l
}

/// RFI rows always carry `fold`/`open`/`limp` (limp 0 where not offered, as the
/// web schema expects); `jam` appears only when the tree offers an open-jam.
pub fn ensure_rfi_keys(t: &mut ClassTable) {
    for row in t.values_mut() {
        row.entry("limp".to_string()).or_insert(0.0);
    }
}

/// The `sizes` object of the HU range / real-card / full-hand files (data
/// contract A): nominal "to" amounts in bb, uncapped.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct SizesOut {
    pub open_to: f64,
    pub three_bet_to: f64,
    pub four_bet_to: f64,
    /// Extra BB 3-bet sizes (richer 3-bet lattice only; omitted in production):
    /// the small / big 3-bet "to" with the opener's 4-bet "to" over it, and
    /// whether the BB may 3-bet jam.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub three_bet_small_to: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub four_bet_small_to: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub three_bet_big_to: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub four_bet_big_to: Option<f64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub three_bet_jam: bool,
    /// BB iso-raise sizes over a limp, ascending: `[iso]` or `[iso, iso_big]`
    /// (`iso_big` = `depth_bb` when it is the jam). Nominal: present even where
    /// the limp is not offered (then `ranges.bb_vs_limp` is absent).
    pub iso_to: Vec<f64>,
    /// Limper's re-raise over the small iso (`iso_to[0]`).
    pub iso_3bet_to: f64,
    /// Limper's re-raise over the big iso (`iso_to[1]`): the `3bet` "to" of
    /// `ranges.opener_vs_iso_big` (nominal; the web caps it at `depth_bb`).
    /// Extra to contract A (which has a single `iso_3bet_to`). Omitted with one
    /// iso and when the big iso is the all-in (`iso_to[1] >= depth_bb`: no
    /// re-raise exists).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub iso_big_3bet_to: Option<f64>,
    pub open_jam: bool,
}

fn r4o(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// `sizes` for `cfg` at `spot`: `None` for the exact legacy tree (so legacy
/// exports stay byte-identical), else the nominal lattice.
pub fn sizes_field(spot: Spot, cfg: &TreeConfig) -> Option<SizesOut> {
    let l = TreeConfig::legacy(spot);
    let same = l.sizes.open_to == cfg.sizes.open_to
        && l.sizes.three_bet_to == cfg.sizes.three_bet_to
        && l.sizes.four_bet_to == cfg.sizes.four_bet_to
        && l.sizes.iso_ladder() == cfg.sizes.iso_ladder()
        && l.allow_limp == cfg.allow_limp
        && l.post_draw_betting == cfg.post_draw_betting
        && l.open_jam == cfg.open_jam;
    if same {
        return None;
    }
    // Nominal iso lattice, also when the limp is not offered (contract: 1-2
    // entries); the limp tables are then absent and rfi `limp` is 0.
    let ladder = cfg.sizes.iso_ladder();
    let jam_ok = cfg.open_jam && spot.depth_bb > cfg.sizes.open_to.min(spot.depth_bb) + 1e-6;
    let x3 = extra_three_bets(spot, cfg);
    let x3_get = |k: &str| x3.iter().find(|e| e.0 == k).map(|e| (r4o(e.1), r4o(e.2)));
    Some(SizesOut {
        open_to: r4o(cfg.sizes.open_to),
        three_bet_to: r4o(cfg.sizes.three_bet_to),
        four_bet_to: r4o(cfg.sizes.four_bet_to),
        three_bet_small_to: x3_get("3bet_small").map(|p| p.0),
        four_bet_small_to: x3_get("3bet_small").map(|p| p.1),
        three_bet_big_to: x3_get("3bet_big").map(|p| p.0),
        four_bet_big_to: x3_get("3bet_big").map(|p| p.1),
        three_bet_jam: x3_get("3bet_jam").is_some(),
        iso_to: ladder.iter().take(2).map(|&(t, _)| r4o(t)).collect(),
        iso_3bet_to: r4o(cfg.sizes.iso_3bet_to),
        iso_big_3bet_to: ladder.get(1).filter(|&&(t, _)| t < spot.depth_bb - 1e-6).map(|&(_, t)| r4o(t)),
        open_jam: jam_ok,
    })
}

/// The extra BB 3-bets of `cfg` at `spot` as `(bb_3bet key, three_to, four_to)`
/// (nominal "to" amounts), classified exactly like the tree builder labels them
/// ([`deuce_game::opener_vs_3bet_label`]); sizes capping onto an earlier one are
/// dropped.
pub fn extra_three_bets(spot: Spot, cfg: &TreeConfig) -> Vec<(&'static str, f64, f64)> {
    let eff = spot.depth_bb;
    let open = cfg.sizes.open_to.min(eff);
    let ladder = cfg.sizes.three_bet_ladder();
    let mut out = Vec::new();
    if eff <= open + 1e-6 {
        return out;
    }
    let primary = ladder[0].0.min(eff).max(open);
    let mut seen = vec![primary];
    for &(t, f) in &ladder[1..] {
        let capped = t.min(eff).max(open);
        if seen.iter().any(|&x| (x - capped).abs() < 1e-9) {
            continue;
        }
        seen.push(capped);
        let key = match deuce_game::opener_vs_3bet_label(false, capped, primary, eff) {
            "opener-vs-3bet-jam" => "3bet_jam",
            "opener-vs-3bet-small" => "3bet_small",
            _ => "3bet_big",
        };
        out.push((key, t, f));
    }
    out
}

/// Solve `spot` for `iters` iterations and produce its serializable range file
/// (tree shape from [`TreeConfig::for_spot`]).
pub fn export_spot(spot: Spot, model: &CardModel, iters: u64) -> RangeFile {
    export_spot_cfg(spot, model, iters, &TreeConfig::for_spot(spot)).0
}

/// As [`export_spot`] with an explicit tree shape; also returns the study summary.
pub fn export_spot_cfg(spot: Spot, model: &CardModel, iters: u64, cfg: &TreeConfig) -> (RangeFile, HuSummary) {
    let tree = build_tree_with(spot, model, cfg);
    let t0 = std::time::Instant::now();
    let sol = solve(&tree, iters);
    let solve_secs = t0.elapsed().as_secs_f64();
    // Everything serialized below comes from the display-purified profile, and
    // that exact profile is re-certified with an exact tree walk — so the JSON's
    // frequencies and its `purified_exploitability_mbb` describe the SAME
    // strategy. (`sol` is still used for the raw certificate + opener EV.)
    let pure = sol.purified(PURIFY_THRESHOLD);
    let purified_exploitability_mbb = exploitability_of(&tree, &pure);
    // Per-node own-reach under the purified (displayed) profile: the aggregation
    // weights for every table below (at the root this equals the prior).
    let (evs, reach) = action_values(&tree, &pure);

    let rk = root_kids(&tree);
    let class_of = |b: usize| PreBucket::ALL[b].display_class().slug().to_string();
    let rae = root_action_ev(&tree, &evs, &rk, &class_of);
    let summary = hu_summary(&tree, cfg, &sol, &pure, purified_exploitability_mbb, &reach, &rk, solve_secs, rae);
    let root = rk.root;
    let bb = rk.bb_vs_open;
    let o3 = rk.opener_vs_3bet;
    let o3x = |key: &str| match rk.opener_vs_3bet_extra.iter().find(|e| e.0 == key) {
        Some(&(_, n)) => aggregate(&pure, model, &reach, n, &["fold", "call", "4bet"]),
        None => ClassTable::new(),
    };

    // Limp line (when offered): the BB facing the limp (check / iso-raise) and the
    // limper facing the iso (fold / call / 3bet) — the "react to a limp" spots.
    // RFI carries the limp action (0 where not offered) and `jam` with an open-jam.
    let mut rfi = aggregate(&pure, model, &reach, root, &rk.root_labels);
    ensure_rfi_keys(&mut rfi);
    let bb_3bet = aggregate(&pure, model, &reach, bb, &bb_3bet_labels(&rk));
    let opener_vs_3bet = match o3 {
        Some(n) => aggregate(&pure, model, &reach, n, &["fold", "call", "4bet"]),
        None => ClassTable::new(),
    };
    let (opener_vs_3bet_small, opener_vs_3bet_big, opener_vs_3bet_jam) = (o3x("3bet_small"), o3x("3bet_big"), o3x("3bet_jam"));
    let bb_vs_limp = match rk.bb_vs_limp {
        Some(n) => aggregate(&pure, model, &reach, n, &rk.bb_vs_limp_labels),
        None => ClassTable::new(),
    };
    let opener_vs_iso = match rk.opener_vs_iso {
        Some(n) => aggregate(&pure, model, &reach, n, &["fold", "call", "3bet"]),
        None => ClassTable::new(),
    };
    let opener_vs_iso_big = match rk.opener_vs_iso_big {
        Some(n) => aggregate(&pure, model, &reach, n, &["fold", "call", "3bet"]),
        None => ClassTable::new(),
    };
    let bb_vs_openjam = match rk.bb_vs_openjam {
        Some(n) => aggregate(&pure, model, &reach, n, &["fold", "call"]),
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

    let rf = RangeFile {
        format: spot.format.slug().to_string(),
        depth_bb: spot.depth_bb as u32,
        iterations: iters,
        opener_ev_bb: round4(sol.opener_ev_bb),
        exploitability_mbb: round4(sol.exploitability_mbb),
        purified_exploitability_mbb: round4(purified_exploitability_mbb),
        post_draw_betting: cfg.post_draw_betting,
        sizes: sizes_field(spot, cfg),
        abstraction_version: model.abstraction_version,
        classes,
        class_weights,
        ranges: SpotRanges {
            rfi,
            bb_3bet,
            opener_vs_3bet,
            opener_vs_3bet_small,
            opener_vs_3bet_big,
            opener_vs_3bet_jam,
            bb_vs_limp,
            opener_vs_iso,
            opener_vs_iso_big,
            bb_vs_openjam,
        },
        draws,
    };
    (rf, summary)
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
pub(crate) mod tests {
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

    /// Data contract A: the exported JSON carries exactly the agreed keys.
    pub(crate) fn assert_contract_a(v: &serde_json::Value, what: &str) {
        use std::collections::BTreeSet;
        let keys = |t: &serde_json::Value| -> BTreeSet<String> {
            let mut out = BTreeSet::new();
            for row in t.as_object().unwrap().values() {
                out.extend(row.as_object().unwrap().keys().cloned());
            }
            out
        };
        let set = |xs: &[&str]| xs.iter().map(|s| s.to_string()).collect::<BTreeSet<_>>();
        let sz = &v["sizes"];
        for k in ["open_to", "three_bet_to", "four_bet_to", "iso_3bet_to"] {
            assert!(sz[k].as_f64().unwrap() > 0.0, "{what}: sizes.{k}");
        }
        let iso: Vec<f64> = sz["iso_to"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
        assert!(iso.len() == 1 || iso.len() == 2, "{what}: iso_to len");
        assert!(iso.windows(2).all(|w| w[0] < w[1]), "{what}: iso_to ascending");
        let jam = sz["open_jam"].as_bool().unwrap();
        assert_eq!(v["post_draw_betting"], serde_json::json!(true), "{what}");
        let r = &v["ranges"];
        let mut rfi = set(&["fold", "open", "limp"]);
        if jam {
            rfi.insert("jam".into());
        }
        assert_eq!(keys(&r["rfi"]), rfi, "{what}: rfi");
        // BB 3-bet lattice: primary `3bet` + `3bet_small` (sizes.three_bet_small_to
        // / four_bet_small_to) [+ `3bet_jam` iff sizes.three_bet_jam], each with
        // its opener_vs_3bet_* table; `3bet_big` only with three_bet_big_to.
        let mut b3 = set(&["fold", "call", "3bet"]);
        for (key, size_key, table) in [
            ("3bet_small", "three_bet_small_to", "opener_vs_3bet_small"),
            ("3bet_big", "three_bet_big_to", "opener_vs_3bet_big"),
        ] {
            let present = sz.get(size_key).is_some();
            assert_eq!(r.get(table).is_some(), present, "{what}: {table} iff sizes.{size_key}");
            if present {
                b3.insert(key.into());
                assert!(sz[size_key.replace("three", "four")].as_f64().is_some(), "{what}: 4-bet over {key}");
                assert_eq!(keys(&r[table]), set(&["fold", "call", "4bet"]), "{what}: {table}");
            }
        }
        let j3 = sz.get("three_bet_jam").and_then(|x| x.as_bool()).unwrap_or(false);
        assert_eq!(r.get("opener_vs_3bet_jam").is_some(), j3, "{what}: opener_vs_3bet_jam iff sizes.three_bet_jam");
        if j3 {
            b3.insert("3bet_jam".into());
            assert_eq!(keys(&r["opener_vs_3bet_jam"]), set(&["fold", "call", "4bet"]), "{what}: opener_vs_3bet_jam");
            for row in r["opener_vs_3bet_jam"].as_object().unwrap().values() {
                assert_eq!(row["4bet"].as_f64().unwrap(), 0.0, "{what}: no 4-bet over a jam");
            }
        }
        assert_eq!(keys(&r["bb_3bet"]), b3, "{what}: bb_3bet");
        assert_eq!(keys(&r["opener_vs_3bet"]), set(&["fold", "call", "4bet"]), "{what}: opener_vs_3bet");
        let want_limp = if iso.len() == 2 { set(&["check", "iso", "iso_big"]) } else { set(&["check", "iso"]) };
        assert_eq!(keys(&r["bb_vs_limp"]), want_limp, "{what}: bb_vs_limp");
        assert_eq!(keys(&r["opener_vs_iso"]), set(&["fold", "call", "3bet"]), "{what}: opener_vs_iso");
        if iso.len() == 2 {
            assert_eq!(keys(&r["opener_vs_iso_big"]), set(&["fold", "call", "3bet"]), "{what}: opener_vs_iso_big");
        } else {
            assert!(r.get("opener_vs_iso_big").is_none());
        }
        assert_eq!(r.get("bb_vs_openjam").is_some(), jam, "{what}: bb_vs_openjam iff open_jam");
        if jam {
            assert_eq!(keys(&r["bb_vs_openjam"]), set(&["fold", "call"]), "{what}: bb_vs_openjam");
        }
        assert!(v.get("open_to_bb").is_none(), "{what}: open_to_bb replaced by sizes");
        let allowed = set(&[
            "rfi",
            "bb_3bet",
            "opener_vs_3bet",
            "opener_vs_3bet_small",
            "opener_vs_3bet_big",
            "opener_vs_3bet_jam",
            "bb_vs_limp",
            "opener_vs_iso",
            "opener_vs_iso_big",
            "bb_vs_openjam",
        ]);
        let got: BTreeSet<String> = r.as_object().unwrap().keys().cloned().collect();
        assert!(got.is_subset(&allowed), "{what}: unexpected range tables {got:?}");
    }

    #[test]
    fn recommended_export_matches_contract_a() {
        let Some(m) = model() else { return };
        for (fmt, d) in [(Format::Cash, 100u32), (Format::Cash, 25), (Format::Mtt, 40), (Format::Mtt, 10)] {
            let spot = Spot::new(fmt, d);
            let cfg = TreeConfig::recommended(spot);
            let (rf, _) = export_spot_cfg(spot, &m, 300, &cfg);
            let v = serde_json::to_value(&rf).unwrap();
            assert_contract_a(&v, &format!("{} {d}", fmt.slug()));
            assert_eq!(v["sizes"]["open_jam"].as_bool().unwrap(), d <= 25);
            // production BB 3-bet lattice: 2.5x small and the jam (unless the 3.4x is all-in)
            let open = v["sizes"]["open_to"].as_f64().unwrap();
            assert!((v["sizes"]["three_bet_small_to"].as_f64().unwrap() - 2.5 * open).abs() < 0.051);
            let three = v["sizes"]["three_bet_to"].as_f64().unwrap();
            let want_j3 = three < d as f64;
            assert_eq!(v["sizes"].get("three_bet_jam").is_some(), want_j3, "{} {d}", fmt.slug());
            assert_eq!(v["sizes"]["iso_to"].as_array().unwrap().len(), 2);
            if d <= 25 {
                // big iso is the jam: nominal = depth, no re-raise over it
                assert_eq!(v["sizes"]["iso_to"][1].as_f64().unwrap(), d as f64);
                assert!(v["sizes"].get("iso_big_3bet_to").is_none(), "no re-raise over an all-in iso");
                for row in v["ranges"]["opener_vs_iso_big"].as_object().unwrap().values() {
                    assert_eq!(row["3bet"].as_f64().unwrap(), 0.0);
                }
            } else {
                assert!(v["sizes"]["iso_big_3bet_to"].as_f64().is_some());
            }
        }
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
