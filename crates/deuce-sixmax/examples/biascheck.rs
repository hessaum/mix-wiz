//! Diagnose whether the MC best-response per-seat gap is dominated by max-of-noise
//! bias. If it is, increasing the opponent-sampling reps `r` should sharply shrink
//! the reported per-seat gaps toward the regret bound.
use deuce_sixmax::{exploitability_seq, BucketTable, SixMaxConfig, SixMaxSolver};
use deuce_game::Format;

fn main() {
    let iters: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(2_000_000);
    let seats: usize = std::env::args().nth(2).and_then(|s| s.parse().ok()).unwrap_or(7);
    let cfg = SixMaxConfig::new(Format::Cash, seats, 200);
    let game = deuce_game::SevenLow;
    let table = BucketTable::build_for(&game);
    let mut solver = SixMaxSolver::new(cfg, &game);
    let t = std::time::Instant::now();
    solver.solve(&table, iters, 0x5152_2752 ^ 200u64 ^ ((seats as u64) << 40));
    println!(
        "deuce {seats}max cash 200bb | {iters} iters in {:.1}s | infosets={}",
        t.elapsed().as_secs_f64(),
        solver.num_infosets()
    );
    println!("regret_bound (nash_gap_bb) = {:.4} bb", solver.regret_bound_mbb() / 1000.0);

    let deals = 2000usize;
    for &r in &[1usize, 4, 16, 64] {
        let seed = 0xE9_5152 ^ 200u64 ^ ((seats as u64) << 32);
        let (max, per) = exploitability_seq(&solver, &table, deals, r, seed);
        let mean = per.iter().sum::<f64>() / per.len() as f64;
        println!(
            "  r={:>3}: max_seat_gap={:.4}  mean_seat_gap={:.4}  NashConv/N={:.4}",
            r, max, mean, mean
        );
    }
}
