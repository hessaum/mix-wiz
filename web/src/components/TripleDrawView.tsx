import type { TdSummary, TdStreet } from "../lib/ranges";
import { KIND_COLOR, postTierLabel } from "../lib/ranges";

interface Props {
  summary: TdSummary;
}

export const actColor = (a: string): string =>
  KIND_COLOR[a] ?? (a === "bet" || a === "open" ? "#E9967A" : "#8595ad");

export const ACT_LABEL: Record<string, string> = {
  fold: "Fold", call: "Call", raise: "Raise", check: "Check", bet: "Bet",
  pat: "Pat", draw1: "Draw 1", draw2: "Draw 2", draw3: "Draw 3",
};

// Friendly title per street key. Big bets kick in after draws 2 & 3.
export const STREET_LABEL: Record<string, string> = {
  preflop: "Preflop — SB opens (complete / raise)",
  preflop_bb: "Preflop — BB, after SB completes",
  bet0_vs: "Preflop — facing a raise",
  draw1_oop: "Draw 1 — BB (out of position)",
  draw1_ip: "Draw 1 — SB (in position)",
  bet1_oop: "After draw 1 (small bet) — BB acts",
  bet1_ip: "After draw 1 (small bet) — SB, after BB checks",
  bet1_vs: "After draw 1 — facing a bet",
  bet2_oop: "After draw 2 (BIG bet) — BB acts",
  bet2_ip: "After draw 2 (BIG bet) — SB, after BB checks",
  bet2_vs: "After draw 2 (BIG bet) — facing a bet",
  bet3_oop: "After draw 3 (BIG bet) — BB acts",
  bet3_ip: "After draw 3 (BIG bet) — SB, after BB checks",
  bet3_vs: "After draw 3 (BIG bet) — facing a bet",
};

function rowLabel(street: TdStreet, slug: string, s: TdSummary): string {
  if (street.space === "pre") return s.pre_classes.find((c) => c.slug === slug)?.label ?? slug;
  const i = parseInt(slug.replace(/^m/, ""), 10);
  return Number.isNaN(i) ? slug : postTierLabel(s.game, i, slug);
}

function StreetBlock({ street, summary }: { street: TdStreet; summary: TdSummary }) {
  const slugs = Object.keys(street.rows);
  if (!slugs.length) return null;
  return (
    <div className="td-street">
      <h3 className="td-street-title">{STREET_LABEL[street.key] ?? street.key}</h3>
      <div className="legend td-legend">
        {street.actions.map((a) => (
          <span className="legend-item" key={a}>
            <span className="swatch" style={{ background: actColor(a) }} />
            {ACT_LABEL[a] ?? a}
          </span>
        ))}
      </div>
      <div className="rows">
        {slugs.map((slug) => {
          const row = street.rows[slug];
          return (
            <div className="range-row" key={slug}>
              <div className="row-label" title={rowLabel(street, slug, summary)}>
                {rowLabel(street, slug, summary)}
              </div>
              <div className="bar">
                {street.actions.map((a) => {
                  const f = (row[a] ?? 0) * 100;
                  if (f <= 0.05) return null;
                  return (
                    <div
                      key={a}
                      className="seg"
                      style={{ width: `${f}%`, background: actColor(a) }}
                      title={`${ACT_LABEL[a] ?? a} ${f.toFixed(1)}%`}
                    >
                      {f >= 14 ? `${Math.round(f)}%` : ""}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TripleDrawView({ summary }: Props) {
  return (
    <div className="td-view">
      <p className="muted small">
        Fixed-limit triple draw, heads-up, {summary.format.toUpperCase()} {summary.depth_bb}bb.
        Small bets pre-draw &amp; after draw 1; <strong>big bets after draws 2 &amp; 3</strong>;
        capped at {summary.cap} raises/street. Solved to {summary.exploitability_mbb} mbb
        (opener EV {summary.opener_ev_bb >= 0 ? "+" : ""}{summary.opener_ev_bb} bb).
        {summary.late_draws < 2 && (
          <> Abstraction note: later draws (2 &amp; 3) are pat-only here, so those draw
          decisions aren't shown — the betting streets after them are full.</>
        )}
      </p>
      {summary.streets.map((s) => (
        <StreetBlock key={s.key} street={s} summary={summary} />
      ))}
    </div>
  );
}
