//! `deuce sixmax-probe key=value ...` — research probe for the multiway engine:
//! limp-variant viability (V0/V1/V2) and per-seat open-size lattices.
//!
//! Solves ONE spot with the requested configuration and writes a JSON report:
//! infosets, the abstract regret bound, timings, RFI strategy per seat and display
//! class (fold / limp / each size), counterfactual action values (EV per action
//! per class) at every RFI node, the BB-vs-SB-limp node (when limping is on),
//! per-seat EVs of the profile, limp line statistics and (optionally) the sampled
//! best-response gap. Nothing is written to `ranges/`.
//!
//! Keys: game=deuce fmt=cash|mtt depth=100 seats=6 iters=20000000 seed=1
//!       limp=none|v0|v1|v1leaf|v2 lattice=default|control|inband
//!       qsamples=4000 evdeals=200000 br=0,0 (deals,reps) out=path.json

use deuce_game::Game;
use deuce_sixmax::{
    action_values, exploitability_seq, node_info, position_names, rfi_prefix, seat_values,
    BucketTable, SixMaxConfig, SixMaxSolver, A_CALL, A_FOLD, A_RAISE,
};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Instant;

pub use deuce_sixmax::{band_sizes, seat_band};

fn arg<'a>(kv: &'a BTreeMap<String, String>, k: &str, d: &'a str) -> &'a str {
    kv.get(k).map(|s| s.as_str()).unwrap_or(d)
}

fn r4(x: f64) -> f64 {
    if x.is_finite() {
        (x * 10_000.0).round() / 10_000.0
    } else {
        f64::NAN
    }
}

pub fn run(args: &[String]) {
    let kv: BTreeMap<String, String> = args
        .iter()
        .skip(1)
        .filter_map(|a| a.split_once('=').map(|(k, v)| (k.to_string(), v.to_string())))
        .collect();
    let slug = arg(&kv, "game", "deuce").to_string();
    let format = crate::parse_format(arg(&kv, "fmt", "cash"));
    let depth: u32 = arg(&kv, "depth", "100").parse().unwrap();
    let seats: usize = arg(&kv, "seats", "6").parse().unwrap();
    let iters: u64 = arg(&kv, "iters", "20000000").parse().unwrap();
    let seed: u64 = arg(&kv, "seed", "1").parse().unwrap();
    let limp = arg(&kv, "limp", "none").to_string();
    let lattice = arg(&kv, "lattice", "default").to_string();
    let qsamples: usize = arg(&kv, "qsamples", "4000").parse().unwrap();
    let evdeals: usize = arg(&kv, "evdeals", "200000").parse().unwrap();
    let br: Vec<usize> = arg(&kv, "br", "0,0").split(',').map(|x| x.parse().unwrap()).collect();
    let out = arg(&kv, "out", "/dev/null").to_string();
    // checkpoints: comma list of iteration counts at which to snapshot the RFI limp
    // frequencies + regret bound (convergence trajectory). Final = iters.
    let checkpoints: Vec<u64> = arg(&kv, "checkpoints", "")
        .split(',')
        .filter(|x| !x.is_empty())
        .map(|x| x.parse().unwrap())
        .collect();

    let game = crate::mp_game_by_slug(&slug);
    let t0 = Instant::now();
    // optional on-disk cache of the bucket/equity tables (saves ~1 min per probe)
    let table = match kv.get("tablecache") {
        Some(p) => BucketTable::load_or_build(game.as_ref(), p),
        None => BucketTable::build_for(game.as_ref()),
    };
    let t_table = t0.elapsed().as_secs_f64();

    let mut cfg = SixMaxConfig::new(format, seats, depth).with_max_in(3);
    match limp.as_str() {
        "none" => {}
        "v0" => cfg = cfg.with_limp(true),
        "v1" => cfg = cfg.with_sb_limp(true).with_post_draw_limped(true),
        "v1leaf" => cfg = cfg.with_sb_limp(true),
        // fair V1: post-draw in every blind-vs-blind pot (limped AND raised)
        "v1f" => cfg = cfg.with_sb_limp(true).with_post_draw_bvb(true),
        // its no-limp control (same BvB post-draw, SB may only fold/raise)
        "bvb" => cfg = cfg.with_post_draw_bvb(true),
        "v2" => cfg = cfg.with_limp(true).with_post_draw_limped(true),
        o => panic!("limp={o}"),
    }
    let pos = position_names(seats);
    let mut inband: Vec<(f64, f64)> = vec![(0.0, 0.0); seats];
    for seat in 0..seats - 1 {
        let band = seat_band(seats, seat);
        let (lo, hi) = band_sizes(format, depth, band);
        inband[seat] = (lo, hi);
        match lattice.as_str() {
            "default" => {}
            "inband" => cfg = cfg.with_open_lattice(seat, &[lo, hi]),
            "control" => {
                let mut v = vec![lo, hi];
                for c in [2.0, 3.0] {
                    if !v.iter().any(|&x| (x - c).abs() < 1e-9) {
                        v.push(c);
                    }
                }
                // leave room for the gated jam (MAX_RAISE_SIZES = 4)
                let room = if (depth as f64) <= cfg.open_jam_max_bb { 3 } else { 4 };
                v.truncate(room);
                cfg = cfg.with_open_lattice(seat, &v);
            }
            o => panic!("lattice={o}"),
        }
    }

    let mut solver = SixMaxSolver::new(cfg, game.as_ref());
    let prior = table.pre_prior();
    let nb = table.num_buckets();
    let disp = game.display_classes();
    let ndisp = disp.len();
    let t1 = Instant::now();
    let base_seed = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0x5152_2752 ^ (depth as u64) ^ ((seats as u64) << 40);
    // MCCFR is resumable only via one continuous solve (Linear-CFR weights depend
    // on t); emulate checkpoints by solving in segments with the SAME rng stream is
    // not possible through the public API, so checkpoints are separate solves of
    // the given lengths (each its own run, seed-matched) — reported as trajectory.
    let mut traj = Vec::new();
    for &cp in &checkpoints {
        if cp >= iters {
            continue;
        }
        let mut s2 = SixMaxSolver::new(cfg, game.as_ref());
        let tc = Instant::now();
        s2.solve(&table, cp, base_seed);
        let rows = rfi_rows(&s2, game.as_ref(), &prior, nb, ndisp, seats);
        traj.push(json!({
            "iters": cp, "secs": r4(tc.elapsed().as_secs_f64()),
            "nash_gap_bb": r4(s2.regret_bound_mbb() / 1000.0),
            "infosets": s2.num_infosets(),
            "rfi_pop": rows.iter().map(|r| r.1.clone()).collect::<Vec<_>>(),
        }));
        eprintln!("checkpoint {cp} done ({:.0}s)", tc.elapsed().as_secs_f64());
    }
    solver.solve(&table, iters, base_seed);
    let t_solve = t1.elapsed().as_secs_f64();
    let nash_gap_bb = solver.regret_bound_mbb() / 1000.0;
    let infosets = solver.num_infosets();
    eprintln!(
        "{slug} {seats}max {} {depth}bb limp={limp} lattice={lattice}: solved {iters} iters in {t_solve:.0}s, {infosets} infosets, regret bound {nash_gap_bb:.4} bb",
        format.slug()
    );

    // ---- RFI read-out + action values per seat ----
    let t2 = Instant::now();
    let mut rfi_json = serde_json::Map::new();
    let rows = rfi_rows(&solver, game.as_ref(), &prior, nb, ndisp, seats);
    for seat in 0..seats - 1 {
        let (labels, pop, by_class) = &rows[seat];
        let mut entry = json!({
            "band": seat_band(seats, seat),
            "inband": [inband[seat].0, inband[seat].1],
            "actions": labels,
            "pop": pop,
            "by_class": by_class,
        });
        if qsamples > 0 {
            if let Some(av) = action_values(&solver, &table, &rfi_prefix(seat), qsamples, base_seed ^ 0xAB ^ seat as u64) {
                entry["q"] = q_summary(&av, &solver, game.as_ref(), &prior, &cfg, seat, inband[seat], depth);
            }
        }
        rfi_json.insert(pos[seat].clone(), entry);
    }
    // ---- BB vs SB limp (V1 / V2 / V0) and SB vs BB iso ----
    let mut limp_nodes = serde_json::Map::new();
    if cfg.limp_enabled() {
        let mut pre = vec![A_FOLD; seats - 2];
        pre.push(A_CALL); // SB completes
        let mut iso = pre.clone();
        iso.push(A_RAISE); // BB iso-raises (smallest size)
        for (name, prefix) in [("BB_vs_SB_limp", pre), ("SB_limp_vs_BB_iso", iso)] {
            if let Some((_, hist, acts)) = node_info(&cfg, &prefix) {
                let labels: Vec<String> = acts.iter().map(|a| format!("{}:{}", a.kind, a.size_bb)).collect();
                let (pop, by_class) = node_rows(&solver, game.as_ref(), &prior, nb, ndisp, hist, acts.len());
                let mut e = json!({"actions": labels, "pop": pop, "by_class": by_class});
                if qsamples > 0 {
                    if let Some(av) = action_values(&solver, &table, &prefix, qsamples, base_seed ^ 0xCD) {
                        e["q_by_class"] = q_by_class(&av, game.as_ref(), &prior, nb, ndisp);
                    }
                }
                limp_nodes.insert(name.to_string(), e);
            }
        }
    }
    let t_q = t2.elapsed().as_secs_f64();

    // ---- per-seat EVs + limp line stats ----
    let t3 = Instant::now();
    let (ev, ev_se, p_limp, p_limped_pot) = if evdeals > 0 {
        seat_values(&solver, &table, evdeals, base_seed ^ 0xE5)
    } else {
        (vec![], vec![], f64::NAN, f64::NAN)
    };
    let t_ev = t3.elapsed().as_secs_f64();

    // ---- optional sampled best-response gap ----
    let t4 = Instant::now();
    let (mc_br, mc_br_seat) = if br[0] > 0 {
        let (g, by) = exploitability_seq(&solver, &table, br[0], br[1].max(1), 0xE9_5152 ^ depth as u64 ^ seed);
        (r4(g), by.iter().map(|&x| r4(x)).collect::<Vec<_>>())
    } else {
        (f64::NAN, vec![])
    };
    let t_br = t4.elapsed().as_secs_f64();

    let report = json!({
        "game": slug, "format": format.slug(), "depth": depth, "seats": seats,
        "iters": iters, "seed": seed, "limp": limp, "lattice": lattice,
        "positions": pos,
        "classes": disp.iter().map(|d| d.0.clone()).collect::<Vec<_>>(),
        "infosets": infosets,
        "nash_gap_bb": r4(nash_gap_bb),
        "mc_br_bb": mc_br, "mc_br_by_seat": mc_br_seat, "br_cfg": br,
        "secs": {"table": r4(t_table), "solve": r4(t_solve), "q": r4(t_q), "ev": r4(t_ev), "br": r4(t_br)},
        "trajectory": traj,
        "rfi": rfi_json,
        "limp_nodes": limp_nodes,
        "seat_ev": ev.iter().map(|&x| r4(x)).collect::<Vec<_>>(),
        "seat_ev_se": ev_se.iter().map(|&x| r4(x)).collect::<Vec<_>>(),
        "p_open_limp": r4(p_limp), "p_limped_pot_unraised": r4(p_limped_pot),
    });
    std::fs::write(&out, serde_json::to_string_pretty(&report).unwrap()).unwrap();
    eprintln!("wrote {out}");
}

type RfiRow = (Vec<String>, Vec<f64>, BTreeMap<String, Vec<f64>>);

fn rfi_rows(
    solver: &SixMaxSolver,
    game: &dyn Game,
    prior: &[f64],
    nb: usize,
    ndisp: usize,
    seats: usize,
) -> Vec<RfiRow> {
    let cfg = *solver.config();
    (0..seats - 1)
        .map(|seat| {
            let (_, hist, acts) = node_info(&cfg, &rfi_prefix(seat)).unwrap();
            let labels: Vec<String> = acts.iter().map(|a| format!("{}:{}", a.kind, a.size_bb)).collect();
            let (pop, by_class) = node_rows(solver, game, prior, nb, ndisp, hist, acts.len());
            (labels, pop, by_class)
        })
        .collect()
}

/// Population mix (over ALL dealt hands, prior-weighted) and per-display-class mix
/// at a node keyed by `hist`.
pub(crate) fn node_rows(
    solver: &SixMaxSolver,
    game: &dyn Game,
    prior: &[f64],
    nb: usize,
    ndisp: usize,
    hist: u128,
    na: usize,
) -> (Vec<f64>, BTreeMap<String, Vec<f64>>) {
    let disp = game.display_classes();
    let mut pop = vec![0.0; na];
    let mut cls = vec![vec![0.0; na]; ndisp];
    let mut cw = vec![0.0; ndisp];
    for b in 0..nb {
        let w = prior[b];
        if w <= 0.0 {
            continue;
        }
        let s = solver.avg_strategy(hist, b as u8).unwrap_or_else(|| vec![1.0 / na as f64; na]);
        let d = game.pre_to_display(b);
        cw[d] += w;
        for a in 0..na.min(s.len()) {
            pop[a] += w * s[a];
            cls[d][a] += w * s[a];
        }
    }
    let mut by = BTreeMap::new();
    for d in 0..ndisp {
        if cw[d] > 0.0 {
            by.insert(disp[d].0.clone(), cls[d].iter().map(|x| r4(x / cw[d])).collect());
        }
    }
    (pop.iter().map(|&x| r4(x)).collect(), by)
}

/// Per-display-class action values (prior-weighted over sub-buckets with a value).
fn q_by_class(av: &deuce_sixmax::ActionValues, game: &dyn Game, prior: &[f64], nb: usize, ndisp: usize) -> Value {
    let disp = game.display_classes();
    let na = av.actions.len();
    let mut acc = vec![vec![0.0; na]; ndisp];
    let mut w = vec![0.0; ndisp];
    for b in 0..nb {
        if av.q[b].iter().any(|x| !x.is_finite()) || prior[b] <= 0.0 {
            continue;
        }
        let d = game.pre_to_display(b);
        w[d] += prior[b];
        for a in 0..na {
            acc[d][a] += prior[b] * av.q[b][a];
        }
    }
    let mut m = serde_json::Map::new();
    for d in 0..ndisp {
        if w[d] > 0.0 {
            m.insert(disp[d].0.clone(), json!(acc[d].iter().map(|x| r4(x / w[d])).collect::<Vec<_>>()));
        }
    }
    Value::Object(m)
}

/// Action values at an RFI node + open-size EV accounting against the in-band set.
#[allow(clippy::too_many_arguments)]
fn q_summary(
    av: &deuce_sixmax::ActionValues,
    solver: &SixMaxSolver,
    game: &dyn Game,
    prior: &[f64],
    cfg: &SixMaxConfig,
    seat: usize,
    band: (f64, f64),
    depth: u32,
) -> Value {
    let nb = prior.len();
    let ndisp = game.display_classes().len();
    let hist = deuce_sixmax::rfi_history(seat);
    let na = av.actions.len();
    let is_raise: Vec<bool> = av.actions.iter().map(|a| a.kind == "raise" || a.kind == "allin").collect();
    let is_in: Vec<bool> = av
        .actions
        .iter()
        .map(|a| {
            (a.kind == "allin" && (depth as f64) <= cfg.open_jam_max_bb + 1e-9)
                || (a.kind == "raise" && a.size_bb >= band.0 - 1e-6 && a.size_bb <= band.1 + 1e-6)
        })
        .collect();
    let limp_idx = av.actions.iter().position(|a| a.kind == "limp");
    // open-mass-weighted sizing loss and limp accounting
    let (mut wopen, mut loss, mut loss_var, mut open_in, mut open_all) = (0.0, 0.0, 0.0, 0.0, 0.0);
    let (mut limp_mass, mut limp_gain) = (0.0, 0.0);
    let mut per_bucket = Vec::new();
    for b in 0..nb {
        let q = &av.q[b];
        if q.iter().any(|x| !x.is_finite()) || prior[b] <= 0.0 {
            continue;
        }
        let s = solver.avg_strategy(hist, b as u8).unwrap_or_else(|| vec![1.0 / na as f64; na]);
        let m_open: f64 = (0..na).filter(|&a| is_raise[a]).map(|a| s[a]).sum();
        let m_in: f64 = (0..na).filter(|&a| is_in[a]).map(|a| s[a]).sum();
        let best_all = (0..na).filter(|&a| is_raise[a]).map(|a| q[a]).fold(f64::NEG_INFINITY, f64::max);
        let (bi_in, best_in) = (0..na)
            .filter(|&a| is_in[a])
            .map(|a| (a, q[a]))
            .fold((usize::MAX, f64::NEG_INFINITY), |acc, x| if x.1 > acc.1 { x } else { acc });
        let l = if best_in.is_finite() { (best_all - best_in).max(0.0) } else { f64::NAN };
        // SE of (best_all − best_in) ≈ max of the two diff-SEs vs the bucket's best action
        let se = if bi_in != usize::MAX { av.diff_se[b][bi_in] } else { f64::NAN };
        let w = prior[b] * m_open;
        if w > 0.0 && l.is_finite() {
            wopen += w;
            loss += w * l;
            loss_var += (w * se).powi(2);
        }
        open_in += prior[b] * m_in;
        open_all += prior[b] * m_open;
        let mut limp_vs_raise = f64::NAN;
        if let Some(li) = limp_idx {
            limp_mass += prior[b] * s[li];
            limp_vs_raise = q[li] - best_all;
            limp_gain += prior[b] * s[li] * limp_vs_raise;
        }
        per_bucket.push(json!({
            "b": b, "label": game.pre_label(b), "class": game.display_classes()[game.pre_to_display(b)].0,
            "prior": r4(prior[b]), "strat": s.iter().map(|&x| r4(x)).collect::<Vec<_>>(),
            "q": q.iter().map(|&x| r4(x)).collect::<Vec<_>>(),
            "diff_se": av.diff_se[b].iter().map(|&x| r4(x)).collect::<Vec<_>>(),
            "n_eff": r4(av.n_eff[b]), "inband_loss": r4(l), "limp_minus_best_raise": r4(limp_vs_raise),
        }));
    }
    json!({
        "actions": av.actions.iter().map(|a| format!("{}:{}", a.kind, a.size_bb)).collect::<Vec<_>>(),
        "inband_flags": is_in,
        "open_mass": r4(open_all), "open_mass_inband": r4(open_in),
        "inband_share": r4(if open_all > 0.0 { open_in / open_all } else { f64::NAN }),
        // EV (bb) lost per OPENED hand if forced to the best in-band size (one-shot
        // deviation vs the solved profile), and its standard error.
        "inband_loss_per_open_bb": r4(if wopen > 0.0 { loss / wopen } else { f64::NAN }),
        "inband_loss_se_bb": r4(if wopen > 0.0 { loss_var.sqrt() / wopen } else { f64::NAN }),
        // EV lost per hand DEALT to this seat.
        "inband_loss_per_dealt_bb": r4(loss),
        "limp_mass": r4(limp_mass),
        "limp_ev_vs_best_raise_weighted": r4(if limp_mass > 0.0 { limp_gain / limp_mass } else { f64::NAN }),
        "q_by_class": q_by_class(av, game, prior, nb, ndisp),
        "buckets": per_bucket,
    })
}
