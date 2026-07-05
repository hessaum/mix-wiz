import { useState } from "react";
import { classifyGame, parseHand, recommendedDraw, cardLabel, sortCardsDesc, LOOKUP_GAMES } from "../lib/cards";
import type { RangeFile, SpotKey } from "../lib/ranges";
import { SPOT_ACTIONS, SPOT_LABELS } from "../lib/ranges";

interface Props {
  range: RangeFile;
  spot: SpotKey;
  game: string;
}

const EXAMPLES = ["7s 5d 4c 3h 2s", "9s 8d 6c 4h 2s", "Ah 5c 4d 3s 2h", "Kd Jc 9h 6s 3d"];

export function HandLookup({ range, spot, game }: Props) {
  const supported = LOOKUP_GAMES.includes(game);
  const [input, setInput] = useState("7s 5d 4c 3h 2s");
  const hand = parseHand(input);
  const slug = hand && supported ? classifyGame(hand, game) : null;
  const classInfo = slug ? range.classes.find((c) => c.slug === slug) : null;
  const freqs = slug ? range.ranges[spot]?.[slug] : undefined;
  const draw = hand && game === "deuce" ? recommendedDraw(hand) : null;
  const actions = SPOT_ACTIONS[spot];
  // headline verdict = the spot's primary (most aggressive) action.
  const aggKey = actions[0].key;
  const aggF = freqs ? (freqs[aggKey] ?? 0) : null;
  // verdict color comes from the spot's own action palette (lib constants)
  const foldColor = actions.find((a) => a.key === "fold")?.color ?? actions[actions.length - 1].color;
  const vColor = aggF !== null && aggF >= 0.5 ? actions[0].color : foldColor;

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

      {!supported && (
        <div className="warn">Exact-hand lookup is available for 2-7 and A-5. (Other variants: use the chart.)</div>
      )}
      {supported && !hand && (
        <div className="warn">Enter 5 distinct cards (ranks 2-9,T,J,Q,K,A; suits c,d,h,s).</div>
      )}

      {hand && classInfo && (
        <div className="lookup-result">
          <div className="kv">
            <span>Class</span>
            <strong>{classInfo.label}</strong>
          </div>
          {aggF !== null && (
            <div
              className="lk-verdict"
              style={{
                borderColor: `color-mix(in srgb, ${vColor} 40%, transparent)`,
                background: `color-mix(in srgb, ${vColor} 10%, transparent)`,
              }}
            >
              <span className="lk-verdict-spot">{SPOT_LABELS[spot]}</span>
              <strong className="lk-verdict-act" style={{ color: vColor }}>
                {aggF >= 0.5 ? "RAISE" : "FOLD"}
                {aggF > 0.005 && aggF < 0.995 ? ` · ${Math.round(aggF * 100)}%` : ""}
              </strong>
            </div>
          )}
          {draw && (
            <div className="kv">
              <span>Optimal draw</span>
              <strong>
                {draw.numDraw === 0
                  ? "stand pat"
                  : `draw ${draw.numDraw} (pitch ${sortCardsDesc(draw.discards).map(cardLabel).join(" ")})`}
              </strong>
            </div>
          )}
          <div className="kv col">
            <span>{SPOT_LABELS[spot]} strategy</span>
            {freqs ? (
              <>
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
                <div className="lk-mix">
                  {actions.map((a) => {
                    const f = (freqs[a.key] ?? 0) * 100;
                    if (f <= 0.05) return null;
                    return (
                      <span className="lk-mix-item" key={a.key}>
                        <span className="swatch" style={{ background: a.color }} />
                        {a.label} <b>{f.toFixed(1)}%</b>
                      </span>
                    );
                  })}
                </div>
              </>
            ) : (
              <em>not available at this depth</em>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
