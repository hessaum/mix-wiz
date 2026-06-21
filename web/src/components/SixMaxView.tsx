import { useState } from "react";
import type { SixMaxFile } from "../lib/ranges";
import { RFI_ACTIONS, RESPONSE_ACTIONS } from "../lib/ranges";
import { TableTrainer } from "./TableTrainer";

interface Props {
  file: SixMaxFile;
}

const SHORT: Record<string, string> = {
  pat7: "P7", pat8: "P8", pat9: "P9", pat10: "PT",
  draw1_7: "1→7", draw1_8: "1→8", draw1_9: "1→9", draw1_10: "1→T",
  draw2_strong: "2s", draw2_weak: "2w", draw3_plus: "junk",
};

function Strip({
  file,
  table,
  actions,
}: {
  file: SixMaxFile;
  table: Record<string, Record<string, number>>;
  actions: { key: string; label: string; color: string }[];
}) {
  return (
    <div className="range-strip">
      {file.classes.map((ci) => {
        const w = (file.class_weights[ci.slug] ?? 0) * 100;
        if (w <= 0) return null;
        const f = table[ci.slug] ?? {};
        return (
          <div
            className="strip-col"
            key={ci.slug}
            style={{ width: `${w}%` }}
            title={`${ci.label} — ${w.toFixed(1)}% of hands`}
          >
            <div className="strip-stack">
              {actions.map((a) => {
                const h = (f[a.key] ?? 0) * 100;
                if (h <= 0.05) return null;
                return <div key={a.key} className="strip-seg" style={{ height: `${h}%`, background: a.color }} />;
              })}
            </div>
            <div className="strip-label">{w > 3 ? SHORT[ci.slug] ?? "" : ""}</div>
          </div>
        );
      })}
    </div>
  );
}

export function SixMaxView({ file }: Props) {
  // order by seat (UTG..SB), excluding BB which has no RFI
  const rfiPositions = file.positions.filter((p) => file.rfi[p]);
  const vsKeys = Object.keys(file.vs_open);
  const [view, setView] = useState<"rfi" | "vs" | "trainer">("rfi");
  const [vsKey, setVsKey] = useState<string>(vsKeys[0] ?? "");

  return (
    <div className="sixmax">
      <div className="seg-toggle small" style={{ marginBottom: 14 }}>
        <button className={view === "rfi" ? "on" : ""} onClick={() => setView("rfi")}>
          Opening (RFI) by position
        </button>
        <button className={view === "vs" ? "on" : ""} onClick={() => setView("vs")}>
          Responses vs open
        </button>
        <button className={view === "trainer" ? "on" : ""} onClick={() => setView("trainer")}>
          Trainer
        </button>
      </div>

      {view === "trainer" && <TableTrainer file={file} />}

      {view !== "trainer" && (
      <>
      <div className="legend">
        {(view === "rfi" ? RFI_ACTIONS : RESPONSE_ACTIONS).map((a) => (
          <span className="legend-item" key={a.key}>
            <span className="swatch" style={{ background: a.color }} />
            {a.label}
          </span>
        ))}
      </div>

      {view === "rfi" && (
        <div className="sixmax-rfi">
          {rfiPositions.map((pos) => (
            <div className="rfi-row" key={pos}>
              <div className="rfi-pos">{pos}</div>
              <div className="rfi-strip">
                <Strip file={file} table={file.rfi[pos]} actions={RFI_ACTIONS} />
              </div>
            </div>
          ))}
          <p className="muted small">
            Each row is a position's opening range as a population-weighted strip (green = open). Later
            positions open wider.
          </p>
        </div>
      )}

      {view === "vs" && (
        <div>
          <select className="select" value={vsKey} onChange={(e) => setVsKey(e.target.value)}>
            {vsKeys.map((k) => (
              <option key={k} value={k}>
                {k.replace("_v_", " opens, ")} responds
              </option>
            ))}
          </select>
          <div style={{ marginTop: 12 }}>
            {vsKey && <Strip file={file} table={file.vs_open[vsKey]} actions={RESPONSE_ACTIONS} />}
          </div>
        </div>
      )}
      </>
      )}

      <p className="muted small foot-note">
        {file.preflop_infosets != null && (
          <>
            Full preflop tree solved: <strong>{file.preflop_infosets.toLocaleString()}</strong> distinct
            preflop infosets (every fold/call/raise sequence for all 6 seats).{" "}
          </>
        )}
        {file.note}
      </p>
    </div>
  );
}
