//! Batch solver: all 5 games × all Cash/MTT depths, real-card MCCFR, exported as
//! `humc_<game>_<fmt>_<depth>bb.json` for the web trainer (plus a manifest).
//!
//! Usage: humc_batch [iters] [game-filter] [out-dir]
//!   iters       per-spot MCCFR iterations (default 15_000_000)
//!   game-filter csv of game slugs (default all)
//!   out-dir     output directory (default web/public/ranges)

use deuce_game::config::{Format, Spot, CASH_DEPTHS, MTT_DEPTHS};
use deuce_game::game::Game;
use deuce_humc::{export_spot, BlkKind, BucketTables, Solver};
use rayon::prelude::*;
use std::sync::Arc;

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

    // Optional format filter (arg 4): cash|mtt|all. Lets a partial re-solve (e.g.
    // MTT-only after the ante change) skip the unchanged cash spots.
    let fmt_filter = a.get(4).map(|s| s.as_str());
    let want_cash = !matches!(fmt_filter, Some("mtt"));
    let want_mtt = !matches!(fmt_filter, Some("cash"));
    let spots: Vec<(Format, u32)> = CASH_DEPTHS
        .iter()
        .filter(|_| want_cash)
        .map(|&d| (Format::Cash, d))
        .chain(MTT_DEPTHS.iter().filter(|_| want_mtt).map(|&d| (Format::Mtt, d)))
        .collect();

    let mut manifest: Vec<String> = Vec::new();

    for slug in &games {
        let game = mp_game(slug);
        let blk = BlkKind::of_slug(slug);
        let split = matches!(*slug, "badeucy" | "badacey" | "archie");
        eprintln!("[{slug}] building/loading bucket tables ...");
        let tables = Arc::new(BucketTables::load_or_build(game.as_ref(), slug, "ranges"));
        eprintln!("[{slug}] solving {} spots × {iters} iters ...", spots.len());

        let gref = game.as_ref();
        let keys: Vec<String> = spots
            .par_iter()
            .map(|&(fmt, depth)| {
                let mut solver = Solver::with_tables(
                    gref,
                    tables.clone(),
                    blk,
                    split,
                    Spot::new(fmt, depth),
                    seed_for(slug, fmt, depth),
                );
                solver.run(iters);
                let f = export_spot(&solver, fmt.slug(), depth, iters);
                let key = format!("humc_{slug}_{}_{}bb", fmt.slug(), depth);
                std::fs::write(
                    format!("{out_dir}/{key}.json"),
                    serde_json::to_string_pretty(&f).unwrap(),
                )
                .unwrap();
                eprintln!(
                    "  [{slug}] {} {depth}bb: abstract-ε ≤ {:.0} mbb, EV {:+.0} mbb",
                    fmt.slug(),
                    f.abstract_exploit_mbb,
                    f.opener_ev_bb * 1000.0
                );
                key
            })
            .collect();
        manifest.extend(keys);
    }

    // On a partial (game-filtered) re-solve, union the newly-solved keys into the
    // existing manifest so the other games' spots are preserved.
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
