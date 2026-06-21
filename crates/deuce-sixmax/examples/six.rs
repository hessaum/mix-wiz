//! Sanity-solve 6-max preflop and print RFI raise frequency per position/class.
//! Usage: cargo run -p deuce-sixmax --release --example six [iters]

use deuce_game::{Format, PreBucket};
use deuce_sixmax::{rfi_history, BucketTable, SixMaxConfig, SixMaxSolver, POSITIONS};

fn main() {
    let iters: u64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(300_000);

    let cfg = SixMaxConfig::new(Format::Cash, 6, 100);
    let game = deuce_game::SevenLow;
    let table = BucketTable::build_for(&game);
    let mut solver = SixMaxSolver::new(cfg, &game);
    let t = std::time::Instant::now();
    solver.solve(&table, iters, 12345);
    println!(
        "6-max cash 100bb | {iters} MCCFR iters in {:.1}s | infosets={}\n",
        t.elapsed().as_secs_f64(),
        solver.num_infosets()
    );

    // Print RFI raise frequency per position (UTG..SB) for a few classes.
    let show = [
        PreBucket::Pat7,
        PreBucket::Pat9Smooth,
        PreBucket::Draw1To7,
        PreBucket::Draw1To9,
        PreBucket::Draw2Strong,
        PreBucket::Draw2Weak,
        PreBucket::Draw3Plus,
    ];
    print!("{:<18}", "class \\ pos");
    for seat in 0..5 {
        print!("{:>7}", POSITIONS[seat]);
    }
    println!();
    for b in show {
        print!("{:<18}", b.label());
        for seat in 0..5 {
            let h = rfi_history(seat);
            let raise = solver
                .avg_strategy(h, b.index() as u8)
                .map(|s| *s.last().unwrap()) // last action = raise
                .unwrap_or(0.0);
            print!("{:>6.0}%", raise * 100.0);
        }
        println!();
    }
}
