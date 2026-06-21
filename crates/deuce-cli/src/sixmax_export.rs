//! Solve 6-max preflop and export per-position GTO ranges (RFI + responses).

use deuce_abstract::HandClass;
use deuce_game::abstraction::PreBucket;
use deuce_game::{CardModel, Format};
use deuce_sixmax::{
    node_history, rfi_history, vs_open_history, BucketTable, SixMaxConfig, SixMaxSolver, A_FOLD,
    A_RAISE, POSITIONS,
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
    pub format: String,
    pub depth_bb: u32,
    pub seats: usize,
    pub iterations: u64,
    pub positions: Vec<String>,
    pub classes: Vec<ClassInfo>,
    pub class_weights: BTreeMap<String, f64>,
    /// position -> {class -> {fold, open}}
    pub rfi: BTreeMap<String, ClassTable>,
    /// "OPENER_v_RESPONDER" -> {class -> {fold, call, 3bet}}
    pub vs_open: BTreeMap<String, ClassTable>,
    /// "OPENER_v_3BETTOR" -> opener's response {class -> {fold, call, 4bet}} when
    /// the 3-bettor 3-bets and it folds back to the opener (the next preflop layer).
    pub vs_3bet: BTreeMap<String, ClassTable>,
    /// Total distinct preflop infosets the MCCFR solver covers (the full preflop
    /// action tree: every fold/call/raise sequence across all 6 seats up to the cap).
    pub preflop_infosets: usize,
    /// ε-Nash certificate (bb): the most any single seat can gain by deviating from
    /// the solved profile, MC-estimated by per-seat best response. Small = near-Nash.
    pub nash_gap_bb: f64,
    /// Per-seat best-response gain (bb), same order as `positions`.
    pub nash_gap_by_seat: Vec<f64>,
    pub note: String,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Aggregate a solved node's strategy (13 refined buckets) to the 11 display
/// classes, prior-weighted. `labels[a]` names action index `a`.
fn aggregate_node(
    solver: &SixMaxSolver,
    model: &CardModel,
    history: u128,
    labels: &[&str],
) -> ClassTable {
    let mut out: ClassTable = BTreeMap::new();
    for hc in HandClass::ALL {
        let subs: Vec<PreBucket> = PreBucket::ALL
            .iter()
            .copied()
            .filter(|b| b.display_class() == hc)
            .collect();
        let mut acc = vec![0.0f64; labels.len()];
        let mut wsum = 0.0;
        for b in &subs {
            if let Some(strat) = solver.avg_strategy(history, b.index() as u8) {
                if strat.len() == labels.len() {
                    let w = model.pre_prior[b.index()];
                    wsum += w;
                    for a in 0..labels.len() {
                        acc[a] += w * strat[a];
                    }
                }
            }
        }
        let mut row = BTreeMap::new();
        for (a, label) in labels.iter().enumerate() {
            let v = if wsum > 0.0 { acc[a] / wsum } else { 0.0 };
            row.insert(label.to_string(), round4(v));
        }
        out.insert(hc.slug().to_string(), row);
    }
    out
}

/// Solve one 6-max spot and produce its export.
pub fn export_sixmax(
    format: Format,
    depth: u32,
    table: &BucketTable,
    model: &CardModel,
    iters: u64,
) -> SixMaxFile {
    let seats = 6;
    let cfg = SixMaxConfig::new(format, seats, depth);
    let mut solver = SixMaxSolver::new(cfg);
    solver.solve(table, iters, 0x5152_2752 ^ (depth as u64));

    // RFI for each opening seat (UTG..SB = 0..=4); BB has no RFI.
    let mut rfi = BTreeMap::new();
    for seat in 0..(seats - 1) {
        let h = rfi_history(seat);
        rfi.insert(
            POSITIONS[seat].to_string(),
            aggregate_node(&solver, model, h, &["fold", "open"]),
        );
    }

    // Responses to a single open (opener -> responder).
    let mut vs_open = BTreeMap::new();
    for opener in 0..(seats - 1) {
        for responder in (opener + 1)..seats {
            let h = vs_open_history(opener, responder);
            let key = format!("{}_v_{}", POSITIONS[opener], POSITIONS[responder]);
            vs_open.insert(
                key,
                aggregate_node(&solver, model, h, &["fold", "call", "3bet"]),
            );
        }
    }

    // Next preflop layer: opener faces a 3-bet from the BB (folds back to opener).
    // History = [folds before opener, opener RAISE, folds to BB, BB RAISE] -> opener acts.
    let bb = seats - 1;
    let mut vs_3bet = BTreeMap::new();
    for opener in 0..(seats - 1) {
        let mut actions: Vec<usize> = Vec::new();
        for _ in 0..opener {
            actions.push(A_FOLD);
        }
        actions.push(A_RAISE); // opener opens
        for _ in (opener + 1)..bb {
            actions.push(A_FOLD);
        }
        actions.push(A_RAISE); // BB 3-bets
        let h = node_history(&actions);
        let key = format!("{}_v_{}", POSITIONS[opener], POSITIONS[bb]);
        vs_3bet.insert(
            key,
            aggregate_node(&solver, model, h, &["fold", "call", "4bet"]),
        );
    }
    let preflop_infosets = solver.num_infosets();
    // ε-Nash certificate: per-seat best-response gain vs the solved profile.
    let (nash_gap_bb, nash_gap_by_seat) =
        deuce_sixmax::exploitability(&solver, table, 6000, 8, 0xE9_5152 ^ depth as u64);

    let classes = HandClass::ALL
        .iter()
        .map(|hc| ClassInfo {
            slug: hc.slug().to_string(),
            label: hc.label().to_string(),
        })
        .collect();
    let mut class_weights = BTreeMap::new();
    for hc in HandClass::ALL {
        let w: f64 = PreBucket::ALL
            .iter()
            .filter(|b| b.display_class() == hc)
            .map(|b| model.pre_prior[b.index()])
            .sum();
        class_weights.insert(hc.slug().to_string(), round4(w));
    }

    SixMaxFile {
        format: format.slug().to_string(),
        depth_bb: depth,
        seats,
        iterations: iters,
        positions: POSITIONS.iter().map(|s| s.to_string()).collect(),
        classes,
        class_weights,
        rfi,
        vs_open,
        vs_3bet,
        preflop_infosets,
        nash_gap_bb: round4(nash_gap_bb),
        nash_gap_by_seat: nash_gap_by_seat.iter().map(|&x| round4(x)).collect(),
        note: "6-max preflop via external-sampling MCCFR over the FULL preflop action \
               tree (every fold/call/raise sequence for all 6 seats up to a 5-bet cap), \
               with an all-in draw-equity leaf. Approximate multiway equilibrium (not \
               provable Nash for N>2); late-position / deep response nodes converge more \
               slowly. See methodology."
            .to_string(),
    }
}
