//! `deuce sixmax-prod key=value ...` — production solve + export of ONE multiway
//! spot with the ADR-0021 configuration (in-band per-seat open lattice; optional
//! V1f SB-complete + blind-vs-blind post-draw), plus a diagnostics JSON with the
//! convergence trajectory (regret bound + SB limp frequencies at checkpoints of the
//! SAME continuous run) and the no-artifact-trap check (counterfactual action values
//! at the SB's first-in node).
//!
//! Writes ONLY to `outdir` (the export, unless `noexport=1`) and `diag`.
//!
//! Keys: game=deuce fmt=cash|mtt depth=100 seats=6 iters=80000000 seed=1 limp=0|1
//!       outdir=DIR diag=PATH checkpoints=20000000,40000000,60000000 qsamples=30000
//!       noexport=0 tablecache=PATH
//! seed=1 is the production seed (`export_seed`); seed=k>1 perturbs it.

use crate::sixmax_export::{export_from_solver, export_seed};
use crate::sixmax_probe::node_rows;
use deuce_game::Game;
use deuce_sixmax::{
    action_values, node_info, position_names, production_config, rfi_prefix, BucketTable, SixMaxSolver, A_CALL,
    A_FOLD,
};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Instant;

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
    let get = |k: &str, d: &str| kv.get(k).cloned().unwrap_or_else(|| d.to_string());
    let slug = get("game", "deuce");
    let format = crate::parse_format(&get("fmt", "cash"));
    let depth: u32 = get("depth", "100").parse().unwrap();
    let seats: usize = get("seats", "6").parse().unwrap();
    let iters: u64 = get("iters", "80000000").parse().unwrap();
    let seed_no: u64 = get("seed", "1").parse().unwrap();
    let limp = get("limp", "0") == "1";
    let outdir = get("outdir", "");
    let diag = get("diag", "/dev/null");
    let qsamples: usize = get("qsamples", "30000").parse().unwrap();
    let noexport = get("noexport", "0") == "1";
    let default_cps = format!("{},{},{}", iters / 4, iters / 2, 3 * iters / 4);
    let mut cps: Vec<u64> = get("checkpoints", &default_cps)
        .split(',')
        .filter(|x| !x.is_empty())
        .map(|x| x.parse().unwrap())
        .filter(|&c| c > 0 && c <= iters)
        .collect();
    if !cps.contains(&iters) {
        cps.push(iters);
    }
    cps.sort();
    cps.dedup();

    let game = crate::mp_game_by_slug(&slug);
    let g: &dyn Game = game.as_ref();
    let t0 = Instant::now();
    let table = match kv.get("tablecache") {
        Some(p) => BucketTable::load_or_build(g, p),
        None => BucketTable::build_for(g),
    };
    let cfg = production_config(format, seats, depth, limp);
    let seed = export_seed(&cfg) ^ (seed_no - 1).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let prior = table.pre_prior();
    let nb = table.num_buckets();
    let ndisp = g.display_classes().len();
    let sb = seats - 2;
    let pos = position_names(seats);

    // SB first-in node (fold / [limp] / sizes...) and its labels
    let (_, sb_hist, sb_acts) = node_info(&cfg, &rfi_prefix(sb)).unwrap();
    let sb_labels: Vec<String> = sb_acts.iter().map(|a| format!("{}:{}", a.kind, a.size_bb)).collect();
    let limp_idx = sb_acts.iter().position(|a| a.kind == "limp");

    let mut solver = SixMaxSolver::new(cfg, g);
    let t1 = Instant::now();
    let mut traj: Vec<Value> = Vec::new();
    {
        let mut cb = |s: &SixMaxSolver, t: u64| {
            let (pop, by_class) = node_rows(s, g, &prior, nb, ndisp, sb_hist, sb_acts.len());
            let limp_by_class: BTreeMap<String, f64> = match limp_idx {
                Some(li) => by_class.iter().map(|(k, v)| (k.clone(), v[li])).collect(),
                None => BTreeMap::new(),
            };
            traj.push(json!({
                "iters": t,
                "secs": r4(t1.elapsed().as_secs_f64()),
                "nash_gap_bb": r4(s.regret_bound_mbb() / 1000.0),
                "infosets": s.num_infosets(),
                "sb_pop": pop,
                "sb_limp": limp_idx.map(|li| pop[li]),
                "sb_limp_by_class": limp_by_class,
            }));
            eprintln!(
                "  {t} iters: regret bound {:.4} bb, SB limp {:?} ({:.0}s)",
                s.regret_bound_mbb() / 1000.0,
                limp_idx.map(|li| pop[li]),
                t1.elapsed().as_secs_f64()
            );
        };
        solver.solve_with_checkpoints(&table, iters, seed, &cps, &mut cb);
    }
    let t_solve = t1.elapsed().as_secs_f64();
    let key = format!("{slug}_{seats}max_{}_{depth}bb", format.slug());
    eprintln!(
        "{key} limp={limp} seed={seed_no}: {iters} iters in {t_solve:.0}s, {} infosets, regret bound {:.4} bb",
        solver.num_infosets(),
        solver.regret_bound_mbb() / 1000.0
    );

    // ---- trap check: action values at the SB first-in node ----
    let t2 = Instant::now();
    let mut trap = Value::Null;
    let mut bb_vs_limp = Value::Null;
    if let Some(li) = limp_idx {
        if let Some(av) = action_values(&solver, &table, &rfi_prefix(sb), qsamples, seed ^ 0xAB) {
            let disp = g.display_classes();
            let na = av.actions.len();
            let raise_idx: Vec<usize> =
                (0..na).filter(|&a| av.actions[a].kind == "raise" || av.actions[a].kind == "allin").collect();
            // per class: prior-weighted limp freq, Q per action, (limp − best raise) ± se, max-Q
            let mut acc: Vec<(f64, f64, f64, f64, f64, Vec<f64>)> = vec![(0.0, 0.0, 0.0, 0.0, 0.0, vec![0.0; na]); ndisp];
            for b in 0..nb {
                let q = &av.q[b];
                if prior[b] <= 0.0 || q.iter().any(|x| !x.is_finite()) {
                    continue;
                }
                let s = solver.avg_strategy(sb_hist, b as u8).unwrap_or_else(|| vec![1.0 / na as f64; na]);
                let (bri, bestr) = raise_idx
                    .iter()
                    .map(|&a| (a, q[a]))
                    .fold((usize::MAX, f64::NEG_INFINITY), |m, x| if x.1 > m.1 { x } else { m });
                if bri == usize::MAX {
                    continue;
                }
                let se = av.diff_se[b][li].max(av.diff_se[b][bri]);
                let maxq = q.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let d = g.pre_to_display(b);
                let w = prior[b];
                let e = &mut acc[d];
                e.0 += w;
                e.1 += w * s[li];
                e.2 += w * (q[li] - bestr);
                e.3 += (w * se).powi(2);
                e.4 += w * maxq;
                for a in 0..na {
                    e.5[a] += w * q[a];
                }
            }
            let mut classes = serde_json::Map::new();
            let mut strength: Vec<(f64, String)> = Vec::new();
            for d in 0..ndisp {
                let e = &acc[d];
                if e.0 <= 0.0 {
                    continue;
                }
                strength.push((e.4 / e.0, disp[d].0.clone()));
                classes.insert(
                    disp[d].0.clone(),
                    json!({
                        "weight": r4(e.0),
                        "limp": r4(e.1 / e.0),
                        "limp_minus_best_raise": r4(e.2 / e.0),
                        "se": r4(e.3.sqrt() / e.0),
                        "max_q": r4(e.4 / e.0),
                        "q": e.5.iter().map(|x| r4(x / e.0)).collect::<Vec<_>>(),
                    }),
                );
            }
            strength.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
            let strongest: Vec<String> = strength.iter().take(2).map(|x| x.1.clone()).collect();
            trap = json!({"actions": sb_labels, "classes": classes, "strongest": strongest, "qsamples": qsamples});
        }
        let mut pre = vec![A_FOLD; sb];
        pre.push(A_CALL);
        if let Some((_, h, acts)) = node_info(&cfg, &pre) {
            let (pop, by_class) = node_rows(&solver, g, &prior, nb, ndisp, h, acts.len());
            bb_vs_limp = json!({
                "actions": acts.iter().map(|a| format!("{}:{}", a.kind, a.size_bb)).collect::<Vec<_>>(),
                "pop": pop, "by_class": by_class,
            });
        }
    }
    let t_q = t2.elapsed().as_secs_f64();

    // ---- export ----
    let t3 = Instant::now();
    let mut export_summary = Value::Null;
    if !noexport && !outdir.is_empty() {
        let f = export_from_solver(g, &solver, &table, iters);
        export_summary = json!({
            "nash_gap_bb": f.nash_gap_bb, "mc_br_bb": f.mc_br_bb, "mc_br_by_seat": f.mc_br_by_seat,
            "tree_nodes": f.tree.len(), "post_nodes": f.tree.values().filter(|n| n.post).count(),
            "sb_rfi_limp": f.rfi.get(&pos[sb]).map(|t| {
                let mut tot = 0.0; let mut wsum = 0.0;
                for (c, row) in t { let w = f.class_weights.get(c).copied().unwrap_or(0.0); wsum += w; tot += w * row.get("limp").copied().unwrap_or(0.0); }
                r4(if wsum > 0.0 { tot / wsum } else { 0.0 })
            }),
        });
        std::fs::create_dir_all(&outdir).ok();
        let path = format!("{outdir}/sixmax_{key}.json");
        std::fs::write(&path, serde_json::to_string(&f).unwrap()).unwrap();
        eprintln!("wrote {path}");
    }
    let t_export = t3.elapsed().as_secs_f64();

    let report = json!({
        "key": key, "game": slug, "format": format.slug(), "depth": depth, "seats": seats,
        "iters": iters, "seed": seed_no, "limp": limp,
        "positions": pos,
        "open_sizes_by_seat": (0..seats - 1).map(|q| (pos[q].clone(), deuce_sixmax::open_lattice_of(&cfg, q))).collect::<BTreeMap<_, _>>(),
        "infosets": solver.num_infosets(),
        "nash_gap_bb": r4(solver.regret_bound_mbb() / 1000.0),
        "trajectory": traj,
        "sb_actions": sb_labels,
        "trap": trap,
        "bb_vs_limp": bb_vs_limp,
        "export": export_summary,
        "secs": {"total": r4(t0.elapsed().as_secs_f64()), "solve": r4(t_solve), "q": r4(t_q), "export": r4(t_export)},
    });
    std::fs::write(&diag, serde_json::to_string_pretty(&report).unwrap()).unwrap();
}
