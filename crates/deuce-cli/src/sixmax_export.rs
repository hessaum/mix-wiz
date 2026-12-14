//! Solve N-max preflop for any game and export per-position GTO ranges
//! (RFI + responses), generic over the [`Game`] and seat count.

use deuce_game::{Format, Game};
use deuce_sixmax::{
    enumerate_pruned, exploitability_seq, node_history, node_info, open_lattice_of, position_names, rfi_history,
    rfi_prefix, vs_open_history, BucketTable, SixMaxConfig, SixMaxSolver, A_FOLD, A_RAISE, MAX_SEATS,
};
use serde::Serialize;
use std::collections::BTreeMap;

pub type ClassTable = BTreeMap<String, BTreeMap<String, f64>>;

#[derive(Serialize)]
pub struct ClassInfo {
    pub slug: String,
    pub label: String,
}

/// One legal action at a tree node (for the interactive rotation walker).
#[derive(Serialize)]
pub struct TreeAction {
    pub kind: String,   // fold | check | call | limp | raise | allin (post: pat|drawN|bet)
    pub size_bb: f64,   // "to" amount in bb
    pub to: String,     // child node history (decimal string; u128 doesn't fit JSON f64)
    /// `true` only when the child is a real continuation (decision node, or a closed
    /// blind-vs-blind pot that enters the post-draw subgame) that was cut from the export
    /// for low line reach. An action whose `to` is absent from `tree` and is NOT
    /// `pruned` ends the hand (fold win, showdown, all-in draw-equity leaf).
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub pruned: bool,
}

/// A reachable preflop decision node: the acting seat + its solved strategy + the
/// legal actions (with child pointers) so the UI can walk the action rotation.
#[derive(Serialize)]
pub struct TreeNode {
    pub seat: usize,
    pub bet_to: f64,
    pub actions: Vec<TreeAction>,
    /// Acting seat's strategy as a compact matrix `strategy[classIndex][actionIndex]`.
    /// For a `post` node, classIndex follows `post_classes` (made-hand tiers); for a
    /// pre node it follows `classes`. actionIndex follows `actions`.
    pub strategy: Vec<Vec<f64>>,
    /// Class indices whose row in `strategy` is a uniform FALLBACK, not solver
    /// output (no sub-bucket infoset of that class was ever visited at this node).
    /// UIs should render these as "no data", not as a solved flat mix.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub unvisited: Vec<usize>,
    /// True for post-draw betting nodes (strategy keyed by made-hand tier, not the
    /// pre-draw class). Default false = preflop / draw-decision node.
    #[serde(default)]
    pub post: bool,
}

/// Which limp options the tree offers (ADR-0021).
#[derive(Serialize)]
pub struct LimpInfo {
    /// The SB may complete (tree action kind "limp") when everyone folds to it.
    pub sb_complete: bool,
    /// Every blind-vs-blind pot (limped or raised) continues into the real draw +
    /// post-draw betting subgame; all other pots use the all-in draw-equity leaf.
    pub post_draw_bvb: bool,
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
    /// Made-hand tiers (best→worst) for post-draw nodes' strategy rows. Empty when
    /// post-draw isn't solved for this spot.
    #[serde(default)]
    pub post_classes: Vec<ClassInfo>,
    /// Whether this spot includes a solved post-draw betting subgame.
    #[serde(default)]
    pub post_draw: bool,
    pub class_weights: BTreeMap<String, f64>,
    /// Limp options in this tree (SB complete + BvB post-draw), ADR-0021.
    pub limp: LimpInfo,
    /// Nominal open sizes (bb "to", ascending; the open-jam, when gated in at
    /// ≤30bb, is not listed here but appears as an `allin` action) per opening seat.
    pub open_sizes_by_seat: BTreeMap<String, Vec<f64>>,
    /// position -> {class -> {fold, open, call(=0)}} (+ `limp` for an SB that may complete)
    pub rfi: BTreeMap<String, ClassTable>,
    /// "OPENER_v_RESPONDER" -> {class -> {fold, call, 3bet}}
    pub vs_open: BTreeMap<String, ClassTable>,
    /// "OPENER_v_3BETTOR" -> opener {class -> {fold, call, 4bet}} (next preflop layer)
    pub vs_3bet: BTreeMap<String, ClassTable>,
    /// Full reachable action-rotation tree: history(string) -> node. `root` is the
    /// UTG opening decision. Powers the interactive "pick an action, advance the
    /// rotation" walker.
    pub tree: BTreeMap<String, TreeNode>,
    pub tree_root: String,
    pub preflop_infosets: usize,
    /// Average-regret bound (bb) of the average strategy WITHIN the bucketed
    /// abstraction; → 0 as MCCFR converges. It certifies the abstract game is solved,
    /// but is NOT a real-game Nash certificate: it is blind to abstraction-induced and
    /// multiway (N>2) exploitability. The real-game gap (`mc_br_bb`) is materially larger.
    pub nash_gap_bb: f64,
    /// Real-game Monte-Carlo best-response gap (bb): max over seats of how much a seat
    /// could gain by best-responding to the others' average strategies. The honest
    /// exploitability figure. Still biased slightly high (finite reps); the de-biased
    /// value is ~1–1.5 bb at deep stacks, ≫ `nash_gap_bb`.
    #[serde(default)]
    pub mc_br_bb: Option<f64>,
    /// Per-seat real-game best-response gap (bb), clamped at 0. (Formerly mislabeled
    /// `nash_gap_by_seat`; it is the MC best-response gap, not the regret bound.)
    pub mc_br_by_seat: Vec<f64>,
    pub note: String,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}
fn round3(x: f64) -> f64 {
    (x * 1_000.0).round() / 1_000.0
}

/// Compact per-class strategy matrix `[classIndex][actionIndex]` for a node,
/// prior-weighted within each display class (mirrors `aggregate_node` but flat).
/// Also returns the indices of classes whose row is a uniform FALLBACK (no
/// sub-bucket infoset visited) rather than solver output, so callers can mark
/// them instead of passing fabricated rows off as solved strategy.
fn aggregate_node_compact(
    game: &dyn Game,
    solver: &SixMaxSolver,
    prior: &[f64],
    history: u128,
    nactions: usize,
) -> (Vec<Vec<f64>>, Vec<usize>) {
    let ndisp = game.display_classes().len();
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); ndisp];
    for b in 0..game.num_pre() {
        groups[game.pre_to_display(b)].push(b);
    }
    let mut out = Vec::with_capacity(ndisp);
    let mut unvisited = Vec::new();
    for (ci, subs) in groups.iter().enumerate() {
        let wsum: f64 = subs.iter().map(|&b| prior[b]).sum();
        let mut row = vec![0.0; nactions];
        let mut contributed = false;
        if wsum > 0.0 {
            for &b in subs {
                if let Some(s) = solver.avg_strategy(history, b as u8) {
                    contributed = true;
                    for a in 0..nactions.min(s.len()) {
                        row[a] += prior[b] * s[a];
                    }
                }
            }
            for v in &mut row {
                *v = round3(*v / wsum);
            }
        }
        // A class with reach weight but no visited sub-bucket infoset would leave an
        // all-zero (invalid) distribution; emit uniform so every row is a valid
        // probability distribution that sums to 1 — and RECORD it as unvisited.
        if !contributed || row.iter().sum::<f64>() <= 0.0 {
            unvisited.push(ci);
            let u = round3(1.0 / nactions as f64);
            row = vec![u; nactions];
            // fix rounding drift so it sums to exactly 1.
            let drift = 1.0 - row.iter().sum::<f64>();
            if let Some(last) = row.last_mut() {
                *last = round3(*last + drift);
            }
        }
        out.push(row);
    }
    (out, unvisited)
}

/// Compact strategy for a post-draw betting node: one row per made-hand tier
/// (post-bucket), `row[b][action] = avg_strategy(history, b)[action]`. Unvisited
/// tiers get a uniform fallback row and are reported in the second return value
/// (previously they were silently emitted as invalid all-zero rows).
fn post_node_compact(
    solver: &SixMaxSolver,
    history: u128,
    num_post: usize,
    nactions: usize,
) -> (Vec<Vec<f64>>, Vec<usize>) {
    let mut unvisited = Vec::new();
    let rows = (0..num_post)
        .map(|b| match solver.avg_strategy(history, b as u8) {
            Some(s) => (0..nactions).map(|a| round3(s.get(a).copied().unwrap_or(0.0))).collect(),
            None => {
                unvisited.push(b);
                vec![round3(1.0 / nactions as f64); nactions]
            }
        })
        .collect();
    (rows, unvisited)
}

/// Size-collapsed `{<raise_key>, call, fold}` summary for a node, computed directly
/// from the solver at `history` (decoupled from tree pruning). Action layout: a
/// fold (always present here), then a call if `has_call`, then the raise sizes
/// (summed). Returns `None` if the node was never solved.
fn collapse_history(
    game: &dyn Game,
    solver: &SixMaxSolver,
    prior: &[f64],
    disp: &[(String, String)],
    history: u128,
    has_call: bool,
    raise_key: &str,
    call_key: &str,
) -> Option<ClassTable> {
    let na = solver.avg_strategy(history, 0).map(|s| s.len())?;
    if na == 0 {
        return None;
    }
    let (mat, _unvisited) = aggregate_node_compact(game, solver, prior, history, na);
    let mut out: ClassTable = BTreeMap::new();
    for (ci, (slug, _)) in disp.iter().enumerate() {
        let row = &mat[ci];
        let fold = row.first().copied().unwrap_or(0.0);
        let (call, raise) = if has_call {
            (row.get(1).copied().unwrap_or(0.0), row.iter().skip(2).sum())
        } else {
            (0.0, row.iter().skip(1).sum())
        };
        let mut m = BTreeMap::new();
        m.insert(raise_key.to_string(), round4(raise));
        m.insert(call_key.to_string(), round4(call));
        if call_key != "call" {
            // keep the legacy `call` column (always 0 at an RFI node) for consumers
            m.insert("call".to_string(), 0.0);
        }
        m.insert("fold".to_string(), round4(fold));
        out.insert(slug.clone(), m);
    }
    Some(out)
}

/// Solve one N-max spot for `game` and produce its export.
pub fn export_sixmax(
    game: &dyn Game,
    format: Format,
    seats: usize,
    depth: u32,
    table: &BucketTable,
    iters: u64,
    post_draw: bool,
    open_sizes: [f64; MAX_SEATS],
) -> SixMaxFile {
    let cfg = SixMaxConfig::new(format, seats, depth)
        .with_max_in(3)
        .with_post_draw(post_draw)
        .with_open_sizes(open_sizes);
    export_sixmax_cfg(game, cfg, table, iters)
}

/// [`export_sixmax`] for an explicit config (per-seat open lattices, limp
/// variants, limped/BvB post-draw). With a config built exactly as
/// `export_sixmax` builds it, the output is byte-identical.
pub fn export_sixmax_cfg(game: &dyn Game, cfg: SixMaxConfig, table: &BucketTable, iters: u64) -> SixMaxFile {
    let mut solver = SixMaxSolver::new(cfg, game);
    solver.solve(table, iters, export_seed(&cfg));
    export_from_solver(game, &solver, table, iters)
}

/// The production solve seed of a spot (unchanged since ADR-0011).
pub fn export_seed(cfg: &SixMaxConfig) -> u64 {
    0x5152_2752 ^ (cfg.eff as u64) ^ ((cfg.seats as u64) << 40)
}

/// Export an already-solved spot (`iters` = the iterations it was solved for).
pub fn export_from_solver(game: &dyn Game, solver: &SixMaxSolver, table: &BucketTable, iters: u64) -> SixMaxFile {
    let cfg = *solver.config();
    let (format, seats, depth) = (cfg.format, cfg.seats, cfg.eff as u32);
    // any real post-draw subgame in the tree (global deep mode or limp/BvB scoped)
    let post_draw = cfg.post_draw || cfg.post_draw_limped || cfg.post_draw_bvb;

    let pos = position_names(seats);
    let prior = table.pre_prior();
    let bb = seats - 1;
    let disp = game.display_classes();
    let num_post = game.num_post();
    let ndisp = disp.len();

    // per-display-class population weights (for the reach mix + class_weights).
    let mut wts = vec![0.0f64; ndisp];
    for b in 0..game.num_pre() {
        wts[game.pre_to_display(b)] += prior[b];
    }
    let wsum: f64 = wts.iter().sum();

    // Reach-guided enumeration: only realistic lines are generated (keeps the
    // post-draw tree small + correct by construction). The mix callback returns the
    // population-weighted action mix at a node from the solved strategy.
    // Preflop threshold keeps realistic lines; the post-draw subgame of each kept
    // close is retained down to a much lower threshold (its per-line reach is small).
    const THR_PRE: f64 = 0.0003;
    const THR_POST: f64 = 0.00002;
    let mix = |history: u128, is_post: bool, na: usize| -> Vec<f64> {
        if is_post {
            let mut m = vec![0.0; na];
            for b in 0..num_post {
                if let Some(s) = solver.avg_strategy(history, b as u8) {
                    for a in 0..na.min(s.len()) {
                        m[a] += s[a];
                    }
                }
            }
            for v in &mut m {
                *v /= num_post as f64;
            }
            m
        } else {
            let (mat, _unvisited) = aggregate_node_compact(game, solver, &prior, history, na);
            (0..na)
                .map(|a| {
                    let mut acc = 0.0;
                    for ci in 0..ndisp {
                        acc += wts[ci] * mat[ci].get(a).copied().unwrap_or(0.0);
                    }
                    if wsum > 0.0 { acc / wsum } else { 0.0 }
                })
                .collect()
        }
    };
    let mut tree: BTreeMap<String, TreeNode> = BTreeMap::new();
    for node in enumerate_pruned(&cfg, THR_PRE, THR_POST, &mix) {
        let is_post = node.stage == "post";
        let na = node.actions.len();
        let (strategy, unvisited) = if is_post {
            post_node_compact(solver, node.history, num_post, na)
        } else {
            aggregate_node_compact(game, solver, &prior, node.history, na)
        };
        let actions: Vec<TreeAction> = node
            .actions
            .iter()
            .map(|a| TreeAction {
                kind: a.kind.clone(),
                size_bb: round4(a.size_bb),
                to: a.child.to_string(),
                pruned: a.pruned,
            })
            .collect();
        tree.insert(
            node.history.to_string(),
            TreeNode {
                seat: node.seat,
                bet_to: round4(node.bet_to),
                actions,
                strategy,
                unvisited,
                post: is_post,
            },
        );
    }
    let tree_root = "1".to_string(); // State::root starts history at 1 (UTG to act)

    // Size-collapsed summaries (open/call/raise) computed directly from the solver
    // (decoupled from tree pruning), for the size-agnostic Browse + Trainer views.
    let rfi: BTreeMap<String, ClassTable> = (0..(seats - 1))
        .filter_map(|seat| {
            // A limp-enabled seat's RFI node is [fold, limp, sizes...]: report the limp
            // under `limp` instead of folding it into `open` (no-limp trees unchanged).
            let has_limp = node_info(&cfg, &rfi_prefix(seat))
                .map(|(_, _, acts)| acts.iter().any(|a| a.kind == "limp"))
                .unwrap_or(false);
            let call_key = if has_limp { "limp" } else { "call" };
            collapse_history(game, solver, &prior, &disp, rfi_history(seat), has_limp, "open", call_key)
                .map(|t| (pos[seat].clone(), t))
        })
        .collect();
    let mut vs_open = BTreeMap::new();
    for opener in 0..(seats - 1) {
        for responder in (opener + 1)..seats {
            if let Some(t) =
                collapse_history(game, solver, &prior, &disp, vs_open_history(opener, responder), true, "3bet", "call")
            {
                vs_open.insert(format!("{}_v_{}", pos[opener], pos[responder]), t);
            }
        }
    }
    let mut vs_3bet = BTreeMap::new();
    for opener in 0..(seats - 1) {
        let mut acts: Vec<usize> = Vec::new();
        for _ in 0..opener {
            acts.push(A_FOLD);
        }
        acts.push(A_RAISE);
        for _ in (opener + 1)..bb {
            acts.push(A_FOLD);
        }
        acts.push(A_RAISE);
        if let Some(t) = collapse_history(game, solver, &prior, &disp, node_history(&acts), true, "4bet", "call") {
            vs_3bet.insert(format!("{}_v_{}", pos[opener], pos[bb]), t);
        }
    }

    let preflop_infosets = solver.num_infosets();
    // Two distinct certificates (do NOT conflate them):
    //  - nash_gap_bb = average-regret bound: certifies the *abstract* game converged,
    //    but is blind to abstraction-induced + multiway exploitability (→0 even when the
    //    real-game gap is ~1 bb). NOT a real-game Nash certificate.
    //  - mc_br_bb / mc_br_by_seat = real-game best-response gap (the honest figure).
    //    Estimated with multiple reps to de-bias the optimizer's-curse upward bias
    //    (a single rep, r=1, is biased high); per-seat values clamped at 0 since a true
    //    best-response gain is >=0 and small negatives are pure MC noise.
    let nash_gap_bb = solver.regret_bound_mbb() / 1000.0;
    // Real-game MC best-response estimate for EVERY spot, including post-draw
    // (which previously shipped with no real-game figure at all). The post-draw
    // best-response recurses the whole draw + betting subgame, and its cost grows
    // ~reps^(BR decision depth) per deal — so post-draw uses far fewer reps/deals
    // than the preflop path to stay tractable (a noisier but honest estimate beats
    // a missing one, and the figure is disclosed as an estimate regardless).
    // (The post-draw BR's inner reps are capped at 2 since ADR-0021, so the same
    // deals/reps are now affordable for post-draw spots too.)
    let (deals, reps) = (400, 16);
    let (mc_br_bb, mc_br_by_seat) = {
        let (g, by) = exploitability_seq(
            solver,
            table,
            deals,
            reps,
            0xE9_5152 ^ depth as u64 ^ ((seats as u64) << 32),
        );
        let by: Vec<f64> = by.iter().map(|&x| x.max(0.0)).collect();
        (Some(round4(g.max(0.0))), by)
    };

    let classes: Vec<ClassInfo> = game
        .display_classes()
        .into_iter()
        .map(|(slug, label)| ClassInfo { slug, label })
        .collect();
    // Made-hand tiers (best→worst) for post-draw nodes' strategy rows.
    let post_classes: Vec<ClassInfo> = if post_draw {
        (0..num_post)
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
            .collect()
    } else {
        Vec::new()
    };
    // class_weights for display (wts computed earlier for the reach mix).
    let mut class_weights = BTreeMap::new();
    for (d, (slug, _)) in disp.iter().enumerate() {
        class_weights.insert(slug.clone(), round4(wts[d]));
    }

    let open_sizes_by_seat: BTreeMap<String, Vec<f64>> = (0..(seats - 1))
        .map(|seat| {
            let mut v: Vec<f64> = open_lattice_of(&cfg, seat).into_iter().map(round4).collect();
            v.sort_by(|a, b| a.partial_cmp(b).unwrap());
            (pos[seat].clone(), v)
        })
        .collect();
    let sb_complete = cfg.sb_limp_only || cfg.allow_limp;
    let note = sixmax_note(&cfg, post_draw, sb_complete);

    SixMaxFile {
        game: game.slug().to_string(),
        format: format.slug().to_string(),
        depth_bb: depth,
        seats,
        max_in: cfg.max_in,
        iterations: iters,
        positions: pos,
        classes,
        post_classes,
        post_draw,
        class_weights,
        limp: LimpInfo { sb_complete, post_draw_bvb: cfg.post_draw_bvb },
        open_sizes_by_seat,
        rfi,
        vs_open,
        vs_3bet,
        tree,
        tree_root,
        preflop_infosets,
        nash_gap_bb: round4(nash_gap_bb),
        mc_br_bb,
        mc_br_by_seat: mc_br_by_seat.iter().map(|&x| round4(x)).collect(),
        note,
    }
}


/// Honest per-spot methodology note (ADR-0021).
fn sixmax_note(cfg: &SixMaxConfig, post_draw: bool, sb_complete: bool) -> String {
    let mut n = String::from(
        "N-max preflop via importance-weighted external-sampling MCCFR over the full preflop \
         action tree (≤3 players may enter the pot). Each opening seat offers the two in-band \
         open sizes in `open_sizes_by_seat` (ADR-0021; plus an open-jam at ≤30bb). ",
    );
    if cfg.post_draw_bvb {
        n.push_str(
            "Every blind-vs-blind pot (limped or raised) continues into a real draw and one \
             post-draw betting round (bet 0.75 pot, raise 3x, at most bet + raise), solved \
             heads-up over real cards; all other pots end at an all-in draw-equity leaf (no \
             multiway post-draw play). ",
        );
    } else if post_draw {
        n.push_str("Pots that reach the draw continue into a real draw + post-draw betting round. ");
    } else {
        n.push_str(
            "Every pot that reaches the draw is resolved by an all-in draw-equity leaf (no \
             post-draw betting). ",
        );
    }
    if sb_complete {
        n.push_str(
            "The SB may complete (action kind `limp`, rfi column `limp`) when everyone folds \
             to it; no other seat may open-limp (multiway open-limping was degenerate or \
             unconverged in this engine, ADR-0021). ",
        );
        n.push_str(LIMP_PRECISION_SENTENCE);
    } else {
        n.push_str("Open-limping is not offered (ADR-0021). ");
    }
    n.push_str(
        "`nash_gap_bb` is the MEAN PER-SEAT average-regret bound INSIDE the bucketed \
         abstraction: it certifies the abstract game converged and is NOT a real-game Nash \
         gap. ",
    );
    if post_draw {
        n.push_str(
            "`mc_br_bb` is NOT a valid exploitability certificate for this spot: the sampled \
             best response fixes the opponents' cards per deal and, through the post-draw \
             betting round, effectively sees the opponent's made hand, so it is clairvoyant, \
             overstates the gap by several bb and does not shrink with iterations. \
             Convergence for this spot rests on the regret-bound trajectory and agreement \
             across two seeds (ADR-0021). ",
        );
    } else {
        n.push_str(
            "`mc_br_bb` is a sampled real-game best-response gap (per-seat best response with \
             the opponents' hands fixed per deal, so partly clairvoyant and biased high); it \
             is materially larger than `nash_gap_bb` (~1-1.5 bb at deep stacks): these N>2 \
             solves are a strong approximation, not a certified equilibrium. ",
        );
    }
    n.push_str(PRUNED_SENTENCE);
    n.push_str("Tree rows listed in a node's `unvisited` are uniform fallbacks, not solver output. See methodology.");
    n
}

/// Precision caveat for the SB-complete frequency (review of ADR-0021: 320M extensions moved
/// it by up to 0.05 after the gate had passed).
pub const LIMP_PRECISION_SENTENCE: &str = "The SB complete is close to indifferent with raising (the \
     option is worth about 0 EV), so its frequency is only weakly pinned: in four spots extended from 80M \
     to 320M it moved by 0.03-0.08 after the convergence gate had passed (the two that moved most were \
     then shipped without limp). Read the limp column to about +-0.05. ";

/// Note sentence explaining reach-pruned tree actions (shared with `sixmax-annotate`).
pub const PRUNED_SENTENCE: &str = "The tree export keeps only lines with reach >= 0.03% (preflop) / \
     0.002% (post-draw): an action whose `to` child is absent from `tree` ends the hand (fold, \
     showdown or all-in equity leaf) unless it carries `pruned: true`, which marks a low-reach \
     continuation the solver did play (e.g. a blind-vs-blind call that goes on to the draw) but \
     that is not exported. ";
