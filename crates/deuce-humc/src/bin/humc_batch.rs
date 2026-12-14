//! Batch solver: all 6 games × all Cash/MTT depths, real-card MCCFR, exported as
//! `humc_<game>_<fmt>_<depth>bb.json` for the web trainer (plus a manifest).
//!
//! Usage: humc_batch [iters] [game-filter] [out-dir] [cash|mtt|all]
//!   iters       per-spot MCCFR iterations (default 15_000_000)
//!   game-filter csv of game slugs (default all)
//!   out-dir     output directory (default web/public/ranges)
//!
//! Tree: the ADR-0020 production tree ([`HumcOptions::production`], the mirror
//! of the vector engine's `TreeConfig::recommended_for`) unless
//! `HUMC_TREE=legacy`, which rebuilds the pre-study tree and honours the study
//! overrides below.
//!
//! Environment:
//!   HUMC_TREE=legacy     legacy tree (+ HUMC_LIMP / HUMC_OPEN_TO / HUMC_3BET_TO /
//!                        HUMC_JAM_MAX / HUMC_POST_MIN overrides)
//!   HUMC_TABLES=<dir>    bucket-table cache dir (default `ranges`)
//!   HUMC_THREADS=<n>     concurrent spots (default RAYON_NUM_THREADS, else all cores)
//!   HUMC_SEED_SALT=<u64> xor'ed into every spot seed (independent replicates)
//!   HUMC_SKIP_EXISTING=1 keep spot files already present in out-dir (resume)

use deuce_game::config::{Format, Spot, CASH_DEPTHS, MTT_DEPTHS};
use deuce_game::game::Game;
use deuce_humc::{export_spot, BlkKind, BucketTables, HumcOptions, Solver};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

fn mp_game(slug: &str) -> Box<dyn Game> {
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

fn seed_for(slug: &str, fmt: Format, depth: u32) -> u64 {
    let mut h = 0xC0FFEE_u64;
    for b in slug.bytes() {
        h = h.wrapping_mul(31).wrapping_add(b as u64);
    }
    h ^= (fmt as u64) << 32;
    h ^= (depth as u64).wrapping_mul(0x9E3779B97F4A7C15);
    h
}

/// Relative per-iteration cost of a game's production tree (us/iter timing
/// probes), used only to schedule the longest spots first.
fn game_cost(slug: &str) -> f64 {
    match slug {
        "badeucy" | "badacey" => 8.0,
        "archie" => 6.5,
        "a5" => 5.0,
        "deuce" => 4.8,
        _ => 4.2,
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let iters: u64 = a.get(1).and_then(|s| s.parse().ok()).unwrap_or(15_000_000);
    let all_games = ["deuce", "a5", "high", "badeucy", "badacey", "archie"];
    let games: Vec<&str> = match a.get(2) {
        Some(f) if f != "all" => f.split(',').filter(|s| all_games.contains(s)).collect(),
        _ => all_games.to_vec(),
    };
    let out_dir = a.get(3).cloned().unwrap_or_else(|| "web/public/ranges".to_string());
    std::fs::create_dir_all(&out_dir).ok();

    // Optional format filter (arg 4): cash|mtt|all.
    let fmt_filter = a.get(4).map(|s| s.as_str());
    let want_cash = !matches!(fmt_filter, Some("mtt"));
    let want_mtt = !matches!(fmt_filter, Some("cash"));
    let spots: Vec<(Format, u32)> = CASH_DEPTHS
        .iter()
        .filter(|_| want_cash)
        .map(|&d| (Format::Cash, d))
        .chain(MTT_DEPTHS.iter().filter(|_| want_mtt).map(|&d| (Format::Mtt, d)))
        .collect();

    let legacy = std::env::var("HUMC_TREE").is_ok_and(|v| v == "legacy");
    let envf = |k: &str| std::env::var(k).ok().and_then(|v| v.parse::<f64>().ok());
    let legacy_opts = HumcOptions {
        sizes: None,
        open_to: envf("HUMC_OPEN_TO"),
        three_bet_to: envf("HUMC_3BET_TO"),
        allow_limp: std::env::var("HUMC_LIMP").is_ok_and(|v| v == "1"),
        open_jam_max_depth: envf("HUMC_JAM_MAX").unwrap_or(0.0),
        post_betting_min_depth: envf("HUMC_POST_MIN").unwrap_or(50.0),
    };
    if legacy {
        eprintln!("tree: legacy {legacy_opts:?}");
    } else {
        eprintln!("tree: production (ADR-0020, HumcOptions::production)");
    }
    let tdir = std::env::var("HUMC_TABLES").unwrap_or_else(|_| "ranges".to_string());
    let salt: u64 = std::env::var("HUMC_SEED_SALT").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let skip_existing = std::env::var("HUMC_SKIP_EXISTING").is_ok_and(|v| v == "1");
    let threads: usize = std::env::var("HUMC_THREADS")
        .or_else(|_| std::env::var("RAYON_NUM_THREADS"))
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or_else(|| std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4))
        .max(1);

    // One game object + bucket table per game, shared by its spots.
    let mut loaded: Vec<(&str, Box<dyn Game>, Arc<BucketTables>)> = Vec::new();
    for &slug in &games {
        let game = mp_game(slug);
        eprintln!("[{slug}] loading bucket tables from {tdir} ...");
        let tables = Arc::new(BucketTables::load_or_build(game.as_ref(), slug, &tdir));
        loaded.push((slug, game, tables));
    }

    // Jobs, longest first (game cost, then deeper first).
    let mut jobs: Vec<(usize, Format, u32)> = Vec::new();
    for gi in 0..loaded.len() {
        for &(fmt, d) in &spots {
            jobs.push((gi, fmt, d));
        }
    }
    jobs.sort_by(|x, y| {
        let cx = game_cost(loaded[x.0].0) * (1.0 + x.2 as f64 / 400.0);
        let cy = game_cost(loaded[y.0].0) * (1.0 + y.2 as f64 / 400.0);
        cy.partial_cmp(&cx).unwrap()
    });
    eprintln!("solving {} spots × {iters} iters on {threads} threads ...", jobs.len());

    let next = AtomicUsize::new(0);
    let keys: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let t_all = Instant::now();
    std::thread::scope(|sc| {
        for _ in 0..threads.min(jobs.len()) {
            sc.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                if i >= jobs.len() {
                    break;
                }
                let (gi, fmt, depth) = jobs[i];
                let (slug, game, tables) = &loaded[gi];
                let key = format!("humc_{slug}_{}_{}bb", fmt.slug(), depth);
                let path = format!("{out_dir}/{key}.json");
                if skip_existing && std::path::Path::new(&path).exists() {
                    eprintln!("  [{slug}] {} {depth}bb: exists, skipped", fmt.slug());
                    keys.lock().unwrap().push(key);
                    continue;
                }
                let spot = Spot::new(fmt, depth);
                let opts = if legacy { legacy_opts } else { HumcOptions::production(slug, spot) };
                let split = matches!(*slug, "badeucy" | "badacey" | "archie");
                let t0 = Instant::now();
                let mut solver = Solver::with_options(
                    game.as_ref(),
                    tables.clone(),
                    BlkKind::of_slug(slug),
                    split,
                    spot,
                    seed_for(slug, fmt, depth) ^ salt,
                    opts,
                );
                solver.run(iters);
                let solve_s = t0.elapsed().as_secs_f64();
                let f = export_spot(&solver, fmt.slug(), depth, iters);
                std::fs::write(&path, serde_json::to_string_pretty(&f).unwrap()).unwrap();
                let (nodes, isets, _) = solver.size();
                eprintln!(
                    "  [{slug}] {} {depth}bb: abstract-ε ≤ {:.1} mbb, EV {:+.1} mbb, {nodes} nodes / {isets} isets, {:.0}s ({:.2} us/iter) [t={:.0}s]",
                    fmt.slug(),
                    f.abstract_exploit_mbb,
                    f.opener_ev_bb * 1000.0,
                    solve_s,
                    solve_s * 1e6 / iters as f64,
                    t_all.elapsed().as_secs_f64()
                );
                keys.lock().unwrap().push(key);
            });
        }
    });
    let mut manifest = keys.into_inner().unwrap();

    // On a partial (game- or format-filtered) re-solve, union the newly-solved
    // keys into the existing manifest so the other spots are preserved.
    let filtered = matches!(a.get(2), Some(f) if f != "all") || fmt_filter.is_some_and(|f| f != "all");
    if filtered {
        if let Ok(prev) = std::fs::read_to_string(format!("{out_dir}/humc_manifest.json")) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&prev) {
                if let Some(arr) = v.get("spots").and_then(|s| s.as_array()) {
                    for s in arr {
                        if let Some(k) = s.as_str() {
                            manifest.push(k.to_string());
                        }
                    }
                }
            }
        }
    }
    manifest.sort();
    manifest.dedup();
    std::fs::write(
        format!("{out_dir}/humc_manifest.json"),
        serde_json::to_string_pretty(&serde_json::json!({
            "engine": "mccfr-realcard",
            "iterations": iters,
            "spots": manifest,
        }))
        .unwrap(),
    )
    .unwrap();
    eprintln!("\nwrote {} spots + humc_manifest.json to {out_dir}", manifest.len());
}
