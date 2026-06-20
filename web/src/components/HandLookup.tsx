import { useState } from "react";
import { classify, parseHand, recommendedDraw, cardLabel } from "../lib/cards";
import type { RangeFile, SpotKey } from "../lib/ranges";
import { SPOT_ACTIONS, SPOT_LABELS } from "../lib/ranges";

interface Props {
  range: RangeFile;
  spot: SpotKey;
}

const EXAMPLES = ["7s 5d 4c 3h 2s", "9s 8d 6c 4h 2s", "Ah 5c 4d 3s 2h", "Kd Jc 9h 6s 3d"];

export function HandLookup({ range, spot }: Props) {
  const [input, setInput] = useState("7s 5d 4c 3h 2s");
  const hand = parseHand(input);
  const slug = hand ? classify(hand) : null;
  const classInfo = slug ? range.classes.find((c) => c.slug === slug) : null;
  const freqs = slug ? range.ranges[spot]?.[slug] : undefined;
  const draw = hand ? recommendedDraw(hand) : null;
  const actions = SPOT_ACTIONS[spot];

  return (
    <div className="lookup">
      <h3>Hand lookup</h3>
      <input
        className="hand-input"
        value={input}
        spellCheck={false}
        onChange={(e) => setInput(e.target.value)}
        placeholder="e.g. 7s 5d 4c 3h 2s"
      />
      <div className="examples">
        {EXAMPLES.map((ex) => (
          <button key={ex} className="chip ghost" onClick={() => setInput(ex)}>
            {ex}
          </button>
        ))}
      </div>

      {!hand && <div className="warn">Enter 5 distinct cards (ranks 2-9,T,J,Q,K,A; suits c,d,h,s).</div>}

      {hand && classInfo && (
        <div className="lookup-result">
          <div className="kv">
            <span>Class</span>
            <strong>{classInfo.label}</strong>
          </div>
          {draw && (
            <div className="kv">
              <span>Optimal draw</span>
              <strong>
                {draw.numDraw === 0
                  ? "stand pat"
                  : `draw ${draw.numDraw} (pitch ${draw.discards.map(cardLabel).join(" ")})`}
              </strong>
            </div>
          )}
          <div className="kv col">
            <span>{SPOT_LABELS[spot]} strategy</span>
            {freqs ? (
              <div className="mini-bar">
                {actions.map((a) => {
                  const f = (freqs[a.key] ?? 0) * 100;
                  if (f <= 0.05) return null;
                  return (
                    <div
                      key={a.key}
                      className="seg"
                      style={{ width: `${f}%`, background: a.color }}
                      title={`${a.label} ${f.toFixed(1)}%`}
                    >
                      {f >= 14 ? `${a.label} ${Math.round(f)}%` : ""}
                    </div>
                  );
                })}
              </div>
            ) : (
              <em>not available at this depth</em>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
