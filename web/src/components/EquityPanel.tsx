import { useState } from "react";
import type { EquityResearch } from "../lib/ranges";
import { oppDrawLabels } from "../lib/ranges";
import { classify, parseHand } from "../lib/cards";

interface Props {
  research: EquityResearch;
  classes: { slug: string; label: string }[];
  // The typed-hand lookup uses the 2-7 classifier; only enable it for 2-7.
  handLookup?: boolean;
  // Game slug — selects per-game opponent-draw column labels (High differs).
  game?: string;
}

const OPP_DRAWS = ["pat", "draw1", "draw2", "draw3"];

function eqColor(v: number): string {
  // red (low) -> amber -> green (high)
  const hue = Math.max(0, Math.min(120, v * 120));
  return `hsl(${hue} 65% 45%)`;
}

export function EquityPanel({ research, classes, handLookup = false, game = "" }: Props) {
  const [sel, setSel] = useState<string>(classes[0]?.slug ?? "pat7");
  const [hand, setHand] = useState("");
  const oppLabels = oppDrawLabels(game);

  // hand lookup (2-7 only) overrides the class selector
  const parsed = handLookup ? parseHand(hand) : null;
  const effectiveSlug = parsed ? classify(parsed) : sel;
  const row = research.table[effectiveSlug];
  const selLabel = classes.find((c) => c.slug === effectiveSlug)?.label ?? effectiveSlug;

  return (
    <div className="equity-panel">
      <p className="muted small">
        Theoretical equity (pot share) of a hand class versus K opponents who are each on a given
        number of draws. K=1 is heads-up; K=3 is a 4-handed pot. Hero draws optimally.
      </p>
      {game === "high" && (
        <p className="muted small">
          In High, an opponent's draw count signals their hand type, so columns are labeled by what
          they hold. By strength: made (pat) &gt; <strong>trips</strong> (a 2-card draw) &gt; two-pair /
          flush-or-straight draws (1-card) &gt; one pair / junk (3-card). That is why "vs trips" can be
          far lower than the columns on either side.
        </p>
      )}

      <div className="eq-controls">
        <div className="control">
          <label>Hand class</label>
          <select className="select" value={sel} onChange={(e) => { setSel(e.target.value); setHand(""); }}>
            {classes.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        {handLookup && (
          <div className="control grow">
            <label>Or type a hand</label>
            <input
              className="hand-input"
              placeholder="e.g. 8s 6d 5c 4h 2s"
              value={hand}
              spellCheck={false}
              onChange={(e) => setHand(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="eq-head">
        <div className="eq-title">
          Equity of <strong>{selLabel}</strong>
          {parsed && <span className="muted"> (from your hand)</span>}
        </div>
        <div className="eq-scale" aria-hidden="true">
          <span>0%</span>
          <span
            className="eq-scale-grad"
            style={{
              background: `linear-gradient(90deg, ${eqColor(0)}, ${eqColor(0.25)}, ${eqColor(0.5)}, ${eqColor(0.75)}, ${eqColor(1)})`,
            }}
          />
          <span>100%</span>
        </div>
      </div>

      {row ? (
        <table className="eq-table">
          <thead>
            <tr>
              <th></th>
              {OPP_DRAWS.map((d) => (
                <th key={d}>{oppLabels[d]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {["1", "2", "3"].map((k) => (
              <tr key={k}>
                <td className="kcol">{k} opp{k === "1" ? "" : "s"}</td>
                {OPP_DRAWS.map((d) => {
                  const v = row[k]?.[d] ?? 0;
                  return (
                    <td key={d}>
                      <div
                        className="eq-cell"
                        style={{ background: eqColor(v) }}
                        title={`${selLabel} vs ${k} × ${oppLabels[d]} — ${(v * 100).toFixed(1)}% equity`}
                      >
                        {(v * 100).toFixed(0)}%
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="muted">No data for this class.</div>
      )}
    </div>
  );
}
