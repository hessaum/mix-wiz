import { useEffect, useMemo, useState } from "react";
import { RangeChart } from "./components/RangeChart";
import { HandLookup } from "./components/HandLookup";
import { Quiz } from "./components/Quiz";
import {
  loadManifest,
  loadSpot,
  SPOT_LABELS,
  type Format,
  type Manifest,
  type RangeFile,
  type SpotKey,
} from "./lib/ranges";
import "./App.css";

const SPOTS: SpotKey[] = ["rfi", "bb_3bet", "opener_vs_3bet"];

export default function App() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [format, setFormat] = useState<Format>("cash");
  const [depth, setDepth] = useState<number>(100);
  const [spot, setSpot] = useState<SpotKey>("rfi");
  const [mode, setMode] = useState<"chart" | "quiz">("chart");
  const [range, setRange] = useState<RangeFile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadManifest().then(setManifest).catch((e) => setError(String(e)));
  }, []);

  const depths = useMemo(() => {
    if (!manifest) return [];
    return format === "cash" ? manifest.cash_depths : manifest.mtt_depths;
  }, [manifest, format]);

  // keep depth valid when switching format
  useEffect(() => {
    if (depths.length && !depths.includes(depth)) {
      setDepth(depths.includes(100) ? 100 : depths[0]);
    }
  }, [depths, depth]);

  useEffect(() => {
    if (!depths.includes(depth)) return;
    setRange(null);
    loadSpot(format, depth)
      .then(setRange)
      .catch((e) => setError(String(e)));
  }, [format, depth, depths]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1>
            Deuce-to-Seven <span>GTO</span>
          </h1>
          <p className="tagline">
            2-7 Single Draw solver · opening, 3-bet &amp; 3-bet-call ranges · CFR+
          </p>
        </div>
        <div className="seg-toggle">
          <button className={mode === "chart" ? "on" : ""} onClick={() => setMode("chart")}>
            Ranges
          </button>
          <button className={mode === "quiz" ? "on" : ""} onClick={() => setMode("quiz")}>
            Trainer
          </button>
        </div>
      </header>

      {error && <div className="error">Could not load ranges: {error}</div>}

      <section className="controls">
        <div className="control">
          <label>Format</label>
          <div className="seg-toggle small">
            {(["cash", "mtt"] as Format[]).map((f) => (
              <button key={f} className={format === f ? "on" : ""} onClick={() => setFormat(f)}>
                {f === "cash" ? "Cash" : "MTT"}
              </button>
            ))}
          </div>
        </div>
        <div className="control grow">
          <label>Effective stack</label>
          <div className="chips">
            {depths.map((d) => (
              <button key={d} className={`chip ${depth === d ? "on" : ""}`} onClick={() => setDepth(d)}>
                {d}bb
              </button>
            ))}
          </div>
        </div>
        <div className="control grow">
          <label>Spot</label>
          <div className="chips">
            {SPOTS.map((s) => (
              <button key={s} className={`chip ${spot === s ? "on" : ""}`} onClick={() => setSpot(s)}>
                {SPOT_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
      </section>

      {range && (
        <section className="badges">
          <Badge
            label="Opener EV"
            value={`${range.opener_ev_bb >= 0 ? "+" : ""}${range.opener_ev_bb.toFixed(3)} bb`}
          />
          <Badge label="Exploitability" value={`${range.exploitability_mbb.toFixed(2)} mbb`} />
          <Badge
            label="Post-draw betting"
            value={range.post_draw_betting ? "modeled" : "check-down (short)"}
          />
          <Badge label="CFR+ iters" value={range.iterations.toLocaleString()} />
        </section>
      )}

      <main className="main">
        {!range && !error && <div className="loading">Loading solved table…</div>}
        {range && mode === "chart" && (
          <div className="content-grid">
            <div className="panel">
              <h2>
                {SPOT_LABELS[spot]} — {format.toUpperCase()} {depth}bb
              </h2>
              <RangeChart range={range} spot={spot} />
            </div>
            <aside className="panel side">
              <HandLookup range={range} spot={spot} />
            </aside>
          </div>
        )}
        {range && mode === "quiz" && (
          <div className="panel quiz-panel">
            <Quiz range={range} spot={spot} />
          </div>
        )}
      </main>

      <footer className="foot">
        <p>
          <strong>Honest scope:</strong> v1 RFI is a <em>late-position vs the big blind</em> opening
          range, not full-ring positional RFI (multiway tightness is a planned extension). Solved with
          real CFR+ over an abstracted game (13 pre-draw buckets, exact draw transitions, equity-table
          showdowns); deep-stack ranges approximate post-draw play with a single betting round.
        </p>
      </footer>
    </div>
  );
}

function Badge({ label, value }: { label: string; value: string }) {
  return (
    <div className="badge">
      <span className="b-label">{label}</span>
      <span className="b-value">{value}</span>
    </div>
  );
}
