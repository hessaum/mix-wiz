//! Solve N-max preflop for any game and export per-position GTO ranges
//! (RFI + responses), generic over the [`Game`] and seat count.

use deuce_game::{Format, Game};
use deuce_sixmax::{
    exploitability_seq, node_history, position_names, rfi_history, vs_open_history, BucketTable,
    SixMaxConfig, SixMaxSolver, A_FOLD, A_RAISE,
};
use serde::Serialize;
use std::collections::BTreeMap;

pub type ClassTable = BTreeMap<String, BTreeMap<String, f64>>;

#[derive(Serialize)]
pub struct ClassInfo {
    pub slug: String,
    pub label: String,
}

#[derive(Serialize)]
pub struct SixMaxFile {
    pub game: String,
    pub format: String,
    pub depth_bb: u32,
    pub seats: usize,
    pub max_in: u8,
    pub iterations: u64,
    pub positions: Vec<String>,
    pub classes: Vec<ClassInfo>,
    pub class_weights: BTreeMap<String, f64>,
    /// position -> {class -> {fold, open}}
    pub rfi: BTreeMap<String, ClassTable>,
    /// "OPENER_v_RESPONDER" -> {class -> {fold, call, 3bet}}
    pub vs_open: BTreeMap<String, ClassTable>,
    /// "OPENER_v_3BETTOR" -> opener {class -> {fold, call, 4bet}} (next preflop layer)
    pub vs_3bet: BTreeMap<String, ClassTable>,
    pub preflop_infosets: usize,
    pub nash_gap_bb: f64,
    pub nash_gap_by_seat: Vec<f64>,
    pub note: String,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Aggregate a solved node's strategy (solve-buckets) to the game's display
/// classes, prior-weighted by `prior` (per pre-bucket).
fn aggregate_node(
    game: &dyn Game,
    solver: &SixMaxSolver,
    prior: &[f64],
    history: u128,
    labels: &[&str],
) -> ClassTable {
    let ndisp = game.display_classes().len();
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); ndisp];
    for b in 0..game.num_pre() {
        groups[game.pre_to_display(b)].push(b);
    }
    let classes = game.display_classes();
    let mut out: ClassTable = BTreeMap::new();
    for (d, (slug, _)) in classes.iter().enumerate() {
        let subs = &groups[d];
        let wsum: f64 = subs.iter().map(|&b| prior[b]).sum();
        let mut row = BTreeMap::new();
        for (a, label) in labels.iter().enumerate() {
            let mut acc = 0.0;
            if wsum > 0.0 {
                for &b in subs {
                    if let Some(s) = solver.avg_strategy(history, b as u8) {
                        if a < s.len() {
                            acc += prior[b] * s[a];
                        }
                    }
                }
                acc /= wsum;
            }
            row.insert(label.to_string(), round4(acc));
        }
        out.insert(slug.clone(), row);
    }
    out
}

/// Solve one N-max spot for `game` and produce its export.
pub fn export_sixmax(
    game: &dyn Game,
    format: Format,
    seats: usize,
    depth: u32,
    table: &BucketTable,
    iters: u64,
) -> SixMaxFile {
    let cfg = SixMaxConfig::new(format, seats, depth).with_max_in(3);
    let mut solver = SixMaxSolver::new(cfg, game);
    solver.solve(table, iters, 0x5152_2752 ^ (depth as u64) ^ ((seats as u64) << 40));

    let pos = position_names(seats);
    let prior = table.pre_prior();
    let bb = seats - 1;

    // RFI for each opening seat (everyone before folds); BB never opens.
    let mut rfi = BTreeMap::new();
    for seat in 0..(seats - 1) {
        let h = rfi_history(seat);
        rfi.insert(pos[seat].clone(), aggregate_node(game, &solver, &prior, h, &["fold", "open"]));
    }

    // Responses to a single open (opener -> responder).
    let mut vs_open = BTreeMap::new();
    for opener in 0..(seats - 1) {
        for responder in (opener + 1)..seats {
            let h = vs_open_history(opener, responder);
            vs_open.insert(
                format!("{}_v_{}", pos[opener], pos[responder]),
                aggregate_node(game, &solver, &prior, h, &["fold", "call", "3bet"]),
            );
        }
    }

    // vs-3bet: opener faces a 3-bet from the BB (folds back to opener).
    let mut vs_3bet = BTreeMap::new();
    for opener in 0..(seats - 1) {
        let mut actions: Vec<usize> = Vec::new();
        for _ in 0..opener {
            actions.push(A_FOLD);
        }
        actions.push(A_RAISE);
        for _ in (opener + 1)..bb {
            actions.push(A_FOLD);
        }
        actions.push(A_RAISE);
        let h = node_history(&actions);
        vs_3bet.insert(
            format!("{}_v_{}", pos[opener], pos[bb]),
            aggregate_node(game, &solver, &prior, h, &["fold", "call", "4bet"]),
        );
    }

    let preflop_infosets = solver.num_infosets();
    let (nash_gap_bb, nash_gap_by_seat) =
        exploitability_seq(&solver, table, 2500, 1, 0xE9_5152 ^ depth as u64 ^ ((seats as u64) << 32));

    let classes = game
        .display_classes()
        .into_iter()
        .map(|(slug, label)| ClassInfo { slug, label })
        .collect();
    let mut class_weights = BTreeMap::new();
    let ndisp = game.display_classes().len();
    let mut wts = vec![0.0f64; ndisp];
    for b in 0..game.num_pre() {
        wts[game.pre_to_display(b)] += prior[b];
    }
    for (d, (slug, _)) in game.display_classes().iter().enumerate() {
        class_weights.insert(slug.clone(), round4(wts[d]));
    }

    SixMaxFile {
        game: game.slug().to_string(),
        format: format.slug().to_string(),
        depth_bb: depth,
        seats,
        max_in: cfg.max_in,
        iterations: iters,
        positions: pos,
        classes,
        class_weights,
        rfi,
        vs_open,
        vs_3bet,
        preflop_infosets,
        nash_gap_bb: round4(nash_gap_bb),
        nash_gap_by_seat: nash_gap_by_seat.iter().map(|&x| round4(x)).collect(),
        note: "N-max preflop via external-sampling MCCFR over the full preflop action \
               tree (≤3 players may enter the pot), with an all-in draw-equity leaf. \
               Approximate multiway equilibrium certified by the per-seat best-response \
               gap (nash_gap_bb); not an a-priori Nash for N>2. See methodology."
            .to_string(),
    }
}

