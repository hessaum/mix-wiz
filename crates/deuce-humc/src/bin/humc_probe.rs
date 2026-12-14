//! Probe one HU real-card MCCFR spot under [`HumcOptions`] (limp line, open size,
//! open-jam, post-draw depth gate) and dump a JSON report: convergence curve
//! (avg-regret bound + wall time), opener EV ± MC standard error, and the
//! preflop tables (RFI incl. limp/jam, BB vs limp, limper vs iso, BB vs jam).
//!
//! Usage: humc_probe <game> <cash|mtt> <depth> <iters> [key=value ...]
//!   prod=1         start from the ADR-0020 production tree (HumcOptions::production);
//!                  then: limp=0|1 overrides the limp, sopen=<bb> moves the open with
//!                  the 3-bet/4-bet rescaled (ADR-0020 ladder)
//!   open=<bb>      opener raise-to (default lattice 2.5)
//!   three=<bb>     BB 3-bet raise-to (default lattice 8.5)
//!   limp=0|1       offer the open-limp line
//!   jam=<bb>       offer an open-jam when depth <= this (0 = never)
//!   post=<bb>      post-draw betting when depth >= this (50 = production, 0 = always)
//!   seed=<u64>     MCCFR seed
//!   evn=<n>        EV play-outs (default 2_000_000)
//!   br=<n>         also run the MC best-response with n samples (0 = skip)
//!   tables=<dir>   bucket-table cache dir (default ranges)
//!   out=<path>     JSON report path (default stdout)

use deuce_game::config::{Format, Spot};
use deuce_humc::{export_spot, exploitability_mbb, BlkKind, BucketTables, HumcOptions, Solver};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Instant;

fn mp_game(slug: &str) -> Box<dyn deuce_game::game::Game> {
    match slug {
        "deuce" => Box::new(deuce_game::SevenLow),
        "a5" => Box::new(deuce_game::FiveLow),
        "high" => Box::new(deuce_game::FiveHigh),
        "badeucy" => Box::new(deuce_game::SplitDraw::badeucy()),
        "badacey" => Box::new(deuce_game::SplitDraw::badacey()),
        "archie" => Box::new(deuce_game::Archie),
        other => {
            eprintln!("unknown game '{other}'");
            std::process::exit(1);
        }
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 5 {
        eprintln!("usage: humc_probe <game> <cash|mtt> <depth> <iters> [key=value ...]");
        std::process::exit(2);
    }
    let slug = a[1].as_str();
    let format = if a[2] == "mtt" { Format::Mtt } else { Format::Cash };
    let depth: u32 = a[3].parse().expect("depth");
    let iters: u64 = a[4].parse().expect("iters");
    let kv: BTreeMap<String, String> = a[5..]
        .iter()
        .filter_map(|s| s.split_once('=').map(|(k, v)| (k.to_string(), v.to_string())))
        .collect();
    let getf = |k: &str| kv.get(k).and_then(|v| v.parse::<f64>().ok());
    let spot = Spot::new(format, depth);
    let opts = if kv.get("prod").is_some_and(|v| v == "1") {
        let mut o = HumcOptions::production(slug, spot);
        if let Some(l) = kv.get("limp") {
            o.allow_limp = l == "1";
        }
        if let Some(so) = getf("sopen") {
            o = o.with_scaled_open(spot, so);
        }
        // isos=a,b[,c]: replace the iso lattice over a limp (1-3 sizes, "to" bb,
        // capped at the stack); each limper re-raise is 2.9x its iso (0.5bb steps).
        if let Some(list) = kv.get("isos") {
            let v: Vec<f64> = list.split(',').filter_map(|x| x.parse().ok()).collect();
            assert!((1..=3).contains(&v.len()), "isos takes 1-3 sizes");
            let rr = |x: f64| ((deuce_game::config::ISO_3BET_MULT * x / 0.5).round() * 0.5).min(depth as f64);
            let mut s = o.sizes.unwrap();
            s.iso_to = v[0];
            s.iso_3bet_to = rr(v[0]);
            s.extra_isos = [(0.0, 0.0); 2];
            for (i, &x) in v.iter().skip(1).enumerate() {
                s.extra_isos[i] = (x, rr(x));
            }
            o.sizes = Some(s);
        }
        o
    } else {
        HumcOptions {
            sizes: None,
            open_to: getf("open"),
            three_bet_to: getf("three"),
            allow_limp: kv.get("limp").is_some_and(|v| v == "1"),
            open_jam_max_depth: getf("jam").unwrap_or(0.0),
            post_betting_min_depth: getf("post").unwrap_or(50.0),
        }
    };
    let seed: u64 = kv.get("seed").and_then(|v| v.parse().ok()).unwrap_or(0xC0FFEE);
    let evn: usize = kv.get("evn").and_then(|v| v.parse().ok()).unwrap_or(2_000_000);
    let brn: usize = kv.get("br").and_then(|v| v.parse().ok()).unwrap_or(0);
    let tdir = kv.get("tables").cloned().unwrap_or_else(|| "ranges".to_string());

    let game = mp_game(slug);
    let blk = BlkKind::of_slug(slug);
    let split = matches!(slug, "badeucy" | "badacey" | "archie");
    let tables = Arc::new(BucketTables::load_or_build(game.as_ref(), slug, &tdir));
    let mut solver =
        Solver::with_options(game.as_ref(), tables, blk, split, spot, seed, opts);
    let (nodes, isets, entries) = solver.size();
    eprintln!(
        "{slug} {} {depth}bb {opts:?}: {nodes} nodes, {isets} info-sets, {entries} entries",
        format.slug()
    );

    // Convergence curve: checkpoints at iters/16, /8, /4, /2, 1.
    let mut curve = Vec::new();
    let t0 = Instant::now();
    let mut done = 0u64;
    for frac in [16u64, 8, 4, 2, 1] {
        let target = iters / frac;
        if target > done {
            solver.run(target - done);
            done = target;
            let rb = solver.regret_bound_mbb();
            let el = t0.elapsed().as_secs_f64();
            eprintln!("  {done:>10} iters  bound {rb:>9.1} mbb  {el:>7.1}s");
            curve.push(serde_json::json!({"iters": done, "regret_bound_mbb": rb, "elapsed_s": el}));
        }
    }
    let solve_s = t0.elapsed().as_secs_f64();

    let t1 = Instant::now();
    let (ev, se) = solver.game_value_se(evn, 0x5151_u64 ^ seed);
    let ev_s = t1.elapsed().as_secs_f64();
    let br = if brn > 0 {
        let t2 = Instant::now();
        let e = exploitability_mbb(&solver, brn, 16, 0x1234);
        Some(serde_json::json!({"mc_br_exploit_mbb": e, "samples": brn, "secs": t2.elapsed().as_secs_f64()}))
    } else {
        None
    };

    let f = export_spot(&solver, format.slug(), depth, iters);
    // population-weighted root frequencies
    let mut root_tot: BTreeMap<String, f64> = BTreeMap::new();
    let wsum: f64 = f.class_weights.values().sum();
    for (cls, row) in &f.ranges.rfi {
        let w = f.class_weights.get(cls).copied().unwrap_or(0.0) / wsum;
        for (act, p) in row {
            *root_tot.entry(act.clone()).or_default() += w * p;
        }
    }
    let report = serde_json::json!({
        "game": slug,
        "format": format.slug(),
        "depth": depth,
        "iters": iters,
        "seed": seed,
        "opts": {
            "open_to": solver.tree().open_to,
            "prod": !opts.is_legacy(),
            "three_bet_to": opts.three_bet_to,
            "limp": opts.allow_limp,
            "jam_max": opts.open_jam_max_depth,
            "post_min": opts.post_betting_min_depth,
            "post_betting": solver.tree().post_betting,
            "root_actions": solver.tree().root_labels,
        },
        "size": {"nodes": nodes, "infosets": isets, "entries": entries},
        "curve": curve,
        "solve_s": solve_s,
        "us_per_iter": solve_s * 1e6 / iters as f64,
        "opener_ev_bb": ev,
        "opener_ev_se_bb": se,
        "ev_samples": evn,
        "ev_s": ev_s,
        "regret_bound_mbb": solver.regret_bound_mbb(),
        "br": br,
        "root_total": root_tot,
        "class_weights": f.class_weights,
        "rfi": f.ranges.rfi,
        "bb_3bet": f.ranges.bb_3bet,
        "sizes": f.sizes,
        "bb_vs_limp": f.ranges.bb_vs_limp,
        "opener_vs_iso": f.ranges.opener_vs_iso,
        "opener_vs_iso_big": f.ranges.opener_vs_iso_big,
        "bb_vs_openjam": f.ranges.bb_vs_openjam,
    });
    let s = serde_json::to_string_pretty(&report).unwrap();
    match kv.get("out") {
        Some(p) => std::fs::write(p, s).unwrap(),
        None => println!("{s}"),
    }
}
