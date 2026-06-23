import type { HumcFile } from "../lib/ranges";
import { BLK_LABELS, VS_DRAW_LABELS } from "../lib/ranges";

// Frequency -> heat color (dark at 0%, hot magenta at 100% = "bluffy / snow").
function heat(f: number): string {
  const t = Math.max(0, Math.min(1, f));
  const lo = [42, 47, 58]; // #2a2f3a
  const hi = [224, 85, 110]; // #e0556e
  const c = lo.map((l, i) => Math.round(l + (hi[i] - l) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
const pct = (f: number) => `${Math.round(f * 100)}`;

function Cell({ f }: { f: number }) {
  return (
    <td
      style={{
        background: heat(f),
        color: f > 0.55 ? "#fff" : "#c9d2e3",
        textAlign: "center",
        padding: "5px 0",
        fontVariantNumeric: "tabular-nums",
        fontSize: 12.5,
        borderRadius: 4,
      }}
    >
      {pct(f)}
    </td>
  );
}

/** A class × columns heatmap (values are frequencies 0..1). */
function Heatmap({
  rows,
  cols,
  matrix,
  rowLabel,
}: {
  rows: { slug: string; label: string }[];
  cols: string[];
  matrix: Record<string, number[]>;
  rowLabel: string;
}) {
  return (
    <table className="snow-heat" style={{ borderCollapse: "separate", borderSpacing: 4, width: "100%" }}>
      <thead>
        <tr>
          <th style={{ textAlign: "left", color: "var(--muted)", fontWeight: 600, fontSize: 12 }}>{rowLabel}</th>
          {cols.map((c) => (
            <th key={c} style={{ color: "var(--muted)", fontWeight: 600, fontSize: 11.5, padding: "0 2px" }}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const v = matrix[r.slug];
          if (!v) return null;
          return (
            <tr key={r.slug}>
              <td style={{ whiteSpace: "nowrap", color: "#c9d2e3", fontSize: 12.5, paddingRight: 8 }}>{r.label}</td>
              {v.map((f, i) => (
                <Cell key={i} f={f} />
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Two-series bar comparison by blocker tier (the credibility differential). */
function BluffBars({ afterPat, afterDraw }: { afterPat: number[]; afterDraw: number[] }) {
  if (!afterPat.length) return <div className="muted">No post-draw betting at this depth (showdown only).</div>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${afterPat.length}, 1fr)`, gap: 10 }}>
      {afterPat.map((p, i) => {
        const d = afterDraw[i] ?? 0;
        return (
          <div key={i} style={{ textAlign: "center" }}>
            <div style={{ display: "flex", gap: 4, alignItems: "flex-end", height: 80, justifyContent: "center" }}>
              <div title={`after pat ${pct(p)}%`} style={{ width: 16, height: `${p * 100}%`, background: "#e0556e", borderRadius: "3px 3px 0 0" }} />
              <div title={`after draw ${pct(d)}%`} style={{ width: 16, height: `${d * 100}%`, background: "#3d8bfd", borderRadius: "3px 3px 0 0" }} />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>{BLK_LABELS[i]}</div>
            <div style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
              <span style={{ color: "#e0556e" }}>{pct(p)}</span> / <span style={{ color: "#3d8bfd" }}>{pct(d)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function HumcView({ file }: { file: HumcFile }) {
  const classes = file.classes;
  const eps = file.abstract_exploit_mbb;
  return (
    <div className="snow-view">
      <p className="muted" style={{ marginTop: 0 }}>
        <strong>Snowing</strong> = standing <em>pat</em> with a hand you would normally draw to, to represent a made hand
        and bluff. This solve uses a <strong>real-card MCCFR engine with a shared deck</strong>, so card removal
        (your low cards blocking villain's outs) and the <strong>public draw count</strong> shape the strategy — effects
        the vector-CFR engine cannot represent. Values are <strong>pat frequencies</strong> (snow rate), in %.
      </p>

      <div className="snow-grid">
        <div className="snow-block">
          <h3>IP snow rate by villain's draw count</h3>
          <p className="muted small">
            How often the in-position opener stands pat on each class, conditioned on how many cards the BB drew (public).
            Snowing peaks against a <em>drawing</em> villain (1-2 cards) and fades vs a pat villain or a 3-card draw.
          </p>
          <Heatmap rows={classes} cols={VS_DRAW_LABELS} matrix={file.snow.ip_pat_by_vs_draw} rowLabel="hand class" />
        </div>

        <div className="snow-block">
          <h3>Blocker dependence</h3>
          <p className="muted small">
            Snow rate by how many low (snow-blocker) cards the holding contains. It concentrates in the
            <em> lowest-draw-equity</em> hands (few useful cards) — "if drawing can't make you a hand, pat and rep."
          </p>
          <Heatmap rows={classes} cols={BLK_LABELS} matrix={file.snow.ip_pat_by_blocker} rowLabel="hand class" />
        </div>
      </div>

      <div className="snow-grid">
        <div className="snow-block">
          <h3>The credibility payoff — post-draw bluff %</h3>
          <p className="muted small">
            Bet frequency on a busted hand by blocker tier: <span style={{ color: "#e0556e" }}>after standing pat (a snow)</span>{" "}
            vs <span style={{ color: "#3d8bfd" }}>after drawing 3</span>. A pat bet is believed, so it bluffs far more often —
            the engine of snowing.
          </p>
          <BluffBars afterPat={file.snow.ip_bluff_after_pat} afterDraw={file.snow.ip_bluff_after_draw} />
        </div>

        <div className="snow-block">
          <h3>OOP snow rate (positional contrast)</h3>
          <p className="muted small">
            Out of position, snowing is far weaker — the in-position player realizes it cheaply and can call or raise — so
            the BB barely snows. Compare to the IP rates above.
          </p>
          <Heatmap rows={classes} cols={BLK_LABELS} matrix={file.snow.oop_pat_by_blocker} rowLabel="hand class" />
        </div>
      </div>

      <div className="snow-cert muted small" style={{ marginTop: 14 }}>
        <strong>Convergence:</strong> abstract-game exploitability ≤ {eps.toFixed(0)} mbb (bias-free average-regret bound,
        → 0 with iterations = converged to the Nash of the card-removal-aware abstracted game). Opener EV{" "}
        {file.opener_ev_bb >= 0 ? "+" : ""}
        {(file.opener_ev_bb * 1000).toFixed(0)} mbb · {file.iterations.toLocaleString()} MCCFR iterations ·{" "}
        {file.post_draw_betting ? "post-draw betting modeled" : "showdown only (short stack)"}.
      </div>
    </div>
  );
}
