import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { SixMaxFile, TreeNode, TreeAction, ClassExamples } from "../lib/ranges";
import { RFI_ACTIONS, RESPONSE_ACTIONS, FOURBET_ACTIONS, KIND_COLOR, ACTION_PALETTE, actionLabel, openPhrase, loadClassExamples, relabelPostClasses } from "../lib/ranges";
import { TableTrainer } from "./TableTrainer";
import { parseHand, classifyGame, LOOKUP_GAMES, sortCardStrDesc } from "../lib/cards";

interface Props {
  file: SixMaxFile;
}

const TOTAL_COMBOS = 2_598_960;
const SHORT: Record<string, string> = {
  pat7: "P7", pat8: "P8", pat9: "P9", pat10: "PT",
  draw1_7: "1→7", draw1_8: "1→8", draw1_9: "1→9", draw1_10: "1→T",
  draw2_strong: "2s", draw2_weak: "2w", draw3_plus: "junk",
  pat6: "P6", draw1_6: "1→6", draw1_rough: "1→T",
  quads_fh: "QFH", pat_flush_straight: "ST+", trips: "3oak", two_pair: "2pr",
  high_pair: "Hpr", low_pair: "Lpr", flush_draw: "FD", oesd: "OE", gutshot: "GS",
  two_broadway: "2BW", trash: "junk",
};
// Action colors come from the shared lib constants (ACTION_PALETTE / KIND_COLOR)
// so every surface paints raise/call/fold and the draw counts identically.
type ActSpec = { key: string; label: string; color: string };

// Tinted-fill helper: elements carry their action color as a `--act` custom
// property; multiway.css derives fills/borders with color-mix() over it.
const actVar = (color: string) => ({ "--act": color }) as CSSProperties;

function actSpec(kind: "rfi" | "vs" | "vs3"): ActSpec[] {
  if (kind === "rfi") return RFI_ACTIONS.map((a) => ({ key: a.key, label: a.label, color: a.color }));
  if (kind === "vs3") return FOURBET_ACTIONS.map((a) => ({ key: a.key, label: a.label, color: a.color }));
  return RESPONSE_ACTIONS.map((a) => ({ key: a.key, label: a.label, color: a.color }));
}

/** Aggregate a class-table into range-level action fractions (weighted by class population). */
function rangeMix(
  table: Record<string, Record<string, number>>,
  weights: Record<string, number>,
  acts: ActSpec[]
): Record<string, number> {
  const out: Record<string, number> = {};
  let wsum = 0;
  for (const slug in weights) wsum += weights[slug];
  for (const a of acts) {
    let acc = 0;
    for (const slug in table) acc += (weights[slug] ?? 0) * (table[slug][a.key] ?? 0);
    out[a.key] = wsum > 0 ? acc / wsum : 0;
  }
  return out;
}

export function SixMaxView({ file }: Props) {
  // Default to the interactive in-container walker (GTO-Wizard-style) when a tree
  // is available; fall back to the static per-position browse otherwise.
  const [view, setView] = useState<"strategy" | "walk" | "trainer">(file.tree ? "walk" : "strategy");
  // Example "worst playable" holdings per class (loaded once), shown under in-range classes.
  const [examples, setExamples] = useState<ClassExamples | null>(null);
  useEffect(() => {
    loadClassExamples().then(setExamples).catch(() => {});
  }, []);
  const gameEx = examples?.[file.game ?? ""] ?? {};
  const openers = file.positions.filter((p) => file.rfi[p]); // UTG..SB
  const [pos, setPos] = useState<string>(openers[0] ?? file.positions[0]);
  // line: "rfi" | a vs_open key ("OPENER_v_<pos>") | "<key>_3bet"
  const [line, setLine] = useState<"rfi" | string>("rfi");

  // defend lines available for the selected position (it faces an earlier opener)
  const defendLines = Object.keys(file.vs_open).filter((k) => k.endsWith(`_v_${pos}`));
  const isOpener = !!file.rfi[pos];

  // selecting a position: openers default to RFI, blinds/BB default to first defend
  function selectPos(p: string) {
    setPos(p);
    if (file.rfi[p]) {
      setLine("rfi");
    } else {
      const d = Object.keys(file.vs_open).find((k) => k.endsWith(`_v_${p}`));
      setLine(d ?? "rfi");
    }
  }

  // resolve the active table + action set for the selected position & line
  let acts: ActSpec[];
  let table: Record<string, Record<string, number>> | undefined;
  if (line === "rfi") {
    acts = actSpec("rfi");
    table = file.rfi[pos];
  } else if (line.endsWith("_3bet") && file.vs_3bet) {
    acts = actSpec("vs3");
    table = file.vs_3bet[line.replace("_3bet", "")];
  } else {
    acts = actSpec("vs");
    table = file.vs_open[line];
  }

  const weights = file.class_weights;
  const mix = table ? rangeMix(table, weights, acts) : {};

  if (view === "trainer") {
    return (
      <div>
        <ViewTabs view={view} setView={setView} hasTree={!!file.tree} />
        <TableTrainer file={file} />
      </div>
    );
  }

  if (view === "walk") {
    return (
      <div className="gw">
        <ViewTabs view={view} setView={setView} hasTree={!!file.tree} />
        {file.tree ? <TreeWalk file={file} gameEx={gameEx} /> : <div className="muted">No action-tree data for this spot.</div>}
      </div>
    );
  }

  return (
    <div className="gw">
      <ViewTabs view={view} setView={setView} hasTree={!!file.tree} />

      <MpHandLookup file={file} />

      {/* position strip — each seat's summary, selected highlighted, all clickable */}
      <div className="gw-seats">
        {file.positions.map((p) => {
          const opener = !!file.rfi[p];
          const pm = opener ? rangeMix(file.rfi[p], weights, actSpec("rfi")) : null;
          // for a non-opener (blind), summarize its defense vs the last open (BTN/CO)
          const defKey = !opener
            ? Object.keys(file.vs_open).filter((k) => k.endsWith(`_v_${p}`)).pop()
            : undefined;
          const dm = defKey ? rangeMix(file.vs_open[defKey], weights, actSpec("vs")) : null;
          const sel = p === pos;
          return (
            <button key={p} className={`gw-seat ${sel ? "sel" : ""}`} onClick={() => selectPos(p)}>
              <div className="gw-seat-top">
                <span className="gw-seat-name">{p}</span>
                <span className="gw-seat-stack">
                  {file.depth_bb}
                  <span className="unit">bb</span>
                </span>
              </div>
              {pm ? (
                <div className="gw-seat-acts">
                  {actSpec("rfi").map((a) => (
                    <div key={a.key} className="gw-seat-act">
                      <span className="dot" style={{ background: a.color }} />
                      <span className="lab">{a.label}</span>
                      <span className="pct">{(pm[a.key] * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              ) : dm ? (
                <div className="gw-seat-acts">
                  <div className="gw-seat-sub">defends</div>
                  {actSpec("vs").map((a) => (
                    <div key={a.key} className="gw-seat-act">
                      <span className="dot" style={{ background: a.color }} />
                      <span className="lab">{a.label}</span>
                      <span className="pct">{(dm[a.key] * 100).toFixed(0)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="gw-seat-acts muted small">—</div>
              )}
            </button>
          );
        })}
      </div>

      <div className="gw-body">
        {/* main: range visualization (population strip + per-class bars) */}
        <div className="gw-main">
          <div className="gw-line-tabs">
            {isOpener && (
              <button className={`chip ${line === "rfi" ? "on" : ""}`} onClick={() => setLine("rfi")}>
                {pos} open (RFI)
              </button>
            )}
            {defendLines.map((k) => (
              <button key={k} className={`chip ${line === k ? "on" : ""}`} onClick={() => setLine(k)}>
                vs {k.split("_v_")[0]} open
              </button>
            ))}
            {isOpener &&
              file.vs_3bet?.[`${pos}_v_${file.positions[file.positions.length - 1]}`] && (
                <button
                  className={`chip ${line.endsWith("_3bet") ? "on" : ""}`}
                  onClick={() =>
                    setLine(`${pos}_v_${file.positions[file.positions.length - 1]}_3bet`)
                  }
                >
                  open, vs BB 3-bet
                </button>
              )}
          </div>

          <div className="gw-actionline">{describeLine(line, pos, file)}</div>

          {table ? (
            <>
              <RangeStrip file={file} table={table} acts={acts} />
              <div className="gw-rows">
                {file.classes.map((ci) => {
                  const f = table![ci.slug] ?? {};
                  const inRange = (f["fold"] ?? 0) < 0.99; // plays at least 1% of the time
                  const ex = inRange ? gameEx[ci.slug] ?? [] : [];
                  return (
                    <div className="gw-row" key={ci.slug}>
                      <div className="gw-row-label" title={ci.label}>
                        {ci.label}
                      </div>
                      <div className="gw-row-main">
                        <div className="gw-bar">
                          {acts.map((a) => {
                            const v = (f[a.key] ?? 0) * 100;
                            if (v <= 0.05) return null;
                            return (
                              <div
                                key={a.key}
                                className="gw-seg"
                                style={{ width: `${v}%`, background: a.color }}
                                title={`${a.label} ${v.toFixed(1)}%`}
                              >
                                {v >= 14 ? `${Math.round(v)}` : ""}
                              </div>
                            );
                          })}
                        </div>
                        {ex.length > 0 && (
                          <div className="gw-examples" title="Worst playable hands in this class (examples)">
                            {ex.map((h) => (
                              <Hand key={h} cards={h} />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="muted">No data for this line.</div>
          )}
        </div>

        {/* right rail: Actions (big boxes) */}
        <aside className="gw-rail">
          <div className="gw-rail-head">Actions — {pos}{line === "rfi" ? " RFI" : ` ${line.includes("_3bet") ? "vs 3-bet" : "vs " + line.split("_v_")[0]}`}</div>
          <div className="gw-actions">
            {acts
              .slice()
              .sort((a, b) => (mix[b.key] ?? 0) - (mix[a.key] ?? 0))
              .map((a) => {
                const pct = (mix[a.key] ?? 0) * 100;
                const combos = Math.round((mix[a.key] ?? 0) * TOTAL_COMBOS);
                return (
                  <div className="gw-act-box" key={a.key} style={{ background: a.color }}>
                    <div className="gw-act-label">{a.label}</div>
                    <div className="gw-act-pct">{pct.toFixed(1)}%</div>
                    <div className="gw-act-combos">{combos.toLocaleString()} combos</div>
                  </div>
                );
              })}
          </div>
          <div className="gw-act-bar">
            {acts.map((a) => {
              const v = (mix[a.key] ?? 0) * 100;
              if (v <= 0.05) return null;
              return <div key={a.key} style={{ width: `${v}%`, background: a.color }} title={`${a.label} ${v.toFixed(1)}%`} />;
            })}
          </div>
          {file.nash_gap_bb != null && (
            <div className="gw-rail-note muted small">
              {file.mc_br_bb != null && <>Real-game exploitability ~{file.mc_br_bb.toFixed(2)} bb · </>}
              abstraction regret {(file.nash_gap_bb*1000).toFixed(0)} mbb · ≤{file.max_in ?? 3} in pot ·{" "}
              {(file.preflop_infosets ?? 0).toLocaleString()} infosets
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Exact-hand RAISE/FOLD solver: type a 5-card hand, see the GTO open decision at
 * every seat (and its defense vs the last open). Classifies the hand the same way
 * the solver buckets it. Ported classifiers: 2-7 and A-5. */
const DEFAULT_HAND: Record<string, string> = { deuce: "8s 6d 4c 3h 2s", a5: "7s 5d 4c 3h 2s" };
function MpHandLookup({ file }: { file: SixMaxFile }) {
  const game = file.game ?? "deuce";
  const supported = LOOKUP_GAMES.includes(game);
  const [input, setInput] = useState(DEFAULT_HAND[game] ?? "8s 6d 4c 3h 2s");
  const hand = parseHand(input);
  const slug = hand && supported ? classifyGame(hand, game) : null;
  const ci = slug ? file.classes.find((c) => c.slug === slug) : null;
  const openers = file.positions.filter((p) => file.rfi[p]);

  return (
    <div className="mp-lookup">
      <div className="mp-lookup-head">
        <span>Raise / fold — your exact hand</span>
        {ci && <span className="mp-lookup-class">{ci.label}</span>}
      </div>
      <div className="mp-lookup-row">
        <input
          className="hand-input"
          value={input}
          spellCheck={false}
          onChange={(e) => setInput(e.target.value)}
          placeholder="e.g. 8s 6d 4c 3h 2s"
        />
        {!supported && (
          <span className="muted small">
            exact-hand lookup is available for 2-7 and A-5 — for other variants use the per-class chart below
          </span>
        )}
        {supported && !hand && (
          <span className="muted small">enter 5 distinct cards (ranks 2-9,T,J,Q,K,A · suits c,d,h,s)</span>
        )}
      </div>
      {ci && (
        <div className="mp-verdicts">
          {openers.map((p) => {
            const open = file.rfi[p]?.[slug!]?.["open"] ?? 0;
            const raise = open >= 0.5;
            const mixed = open > 0.005 && open < 0.995;
            return (
              <div
                key={p}
                className={`mp-verdict ${raise ? "raise" : "fold"}`}
                style={actVar(raise ? ACTION_PALETTE.raise : ACTION_PALETTE.fold)}
                title={`${p} RFI`}
              >
                <span className="mp-verdict-pos">{p}</span>
                <span className="mp-verdict-act">{raise ? "RAISE" : "FOLD"}</span>
                <span className="mp-verdict-pct">
                  {(open * 100).toFixed(0)}%{mixed ? " mix" : ""}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Human-readable action line for the selected spot (GTO-Wizard chip-bar analogue). */
function describeLine(line: "rfi" | string, pos: string, file: SixMaxFile): string {
  if (line === "rfi") return `${pos} first to act (everyone before folds) — opening range`;
  if (line.endsWith("_3bet")) {
    const bb = file.positions[file.positions.length - 1];
    return `${pos} ${openPhrase(file, pos)} · folds to ${bb} · ${bb} 3-bets · ${pos} to act`;
  }
  const opener = line.split("_v_")[0];
  return `${opener} ${openPhrase(file, opener)} · folds to ${pos} · ${pos} to act`;
}

function ViewTabs({
  view,
  setView,
  hasTree,
}: {
  view: string;
  setView: (v: "strategy" | "walk" | "trainer") => void;
  hasTree: boolean;
}) {
  return (
    <div className="seg-toggle small" style={{ marginBottom: 14 }}>
      <button className={view === "walk" ? "on" : ""} onClick={() => setView("walk")} disabled={!hasTree}>
        Walk the action ▸
      </button>
      <button className={view === "strategy" ? "on" : ""} onClick={() => setView("strategy")}>
        Browse positions
      </button>
      <button className={view === "trainer" ? "on" : ""} onClick={() => setView("trainer")}>
        Trainer
      </button>
    </div>
  );
}

const kindColor = (k: string) => KIND_COLOR[k] ?? "#5a6b86";

/** Population-weighted action mix for a node (per-action fraction over its range).
 * Post-draw nodes are keyed by made-hand tier with no population weights, so they
 * use a uniform average over the tier rows. */
function nodeMix(file: SixMaxFile, node: TreeNode): number[] {
  if (node.post) {
    const rows = node.strategy.length || 1;
    return node.actions.map((_, ai) => node.strategy.reduce((s, r) => s + (r[ai] ?? 0), 0) / rows);
  }
  const w = file.classes.map((c) => file.class_weights[c.slug] ?? 0);
  const wsum = w.reduce((a, b) => a + b, 0) || 1;
  return node.actions.map((_, ai) => {
    let acc = 0;
    file.classes.forEach((_, ci) => (acc += w[ci] * (node.strategy[ci]?.[ai] ?? 0)));
    return acc / wsum;
  });
}
/** The class list (rows) for a node: made-hand tiers for post-draw, else pre classes.
 * Post tiers get real made-hand labels ("7-low", "smooth 8", ...) per game. */
function nodeClasses(file: SixMaxFile, node: TreeNode): { slug: string; label: string }[] {
  return node.post ? relabelPostClasses(file.game, file.post_classes ?? []) : file.classes;
}

/**
 * Interactive action-rotation walker, GTO-Wizard style: each seat's action menu
 * lives **inside its position container**. Click an action in a seat's container
 * to set its line; the rotation advances to the next live seat and the grid below
 * shows that seat's GTO solution, conditioned on the exact line so far. Clicking a
 * different action on an already-acted seat re-roots the line from there.
 */
function TreeWalk({ file, gameEx }: { file: SixMaxFile; gameEx: Record<string, string[]> }) {
  const tree = file.tree!;
  const root = file.tree_root!;
  const [path, setPath] = useState<string[]>([root]);

  const lastH = path[path.length - 1];
  const curNode: TreeNode | undefined = tree[lastH];
  const curSeat = curNode?.seat ?? -1;

  // For each seat, the most-recent node on the current line where it acts, the
  // action it chose there (or -1 if it is the seat currently to act), and its mix.
  type SeatInfo = { h: string; node: TreeNode; chosenIdx: number; toAct: boolean };
  const seatInfo = useMemo(() => {
    const m: Record<number, SeatInfo> = {};
    for (let i = 0; i < path.length; i++) {
      const node = tree[path[i]];
      if (!node) break;
      const next = path[i + 1];
      const chosenIdx = next ? node.actions.findIndex((a) => a.to === next) : -1;
      m[node.seat] = { h: path[i], node, chosenIdx, toAct: chosenIdx === -1 };
    }
    return m;
  }, [path, tree]);

  // Choose action `ai` at node `h`: truncate the line to h, then take that action.
  function chooseAt(h: string, ai: number) {
    const node = tree[h];
    if (!node) return;
    const idx = path.indexOf(h);
    setPath([...path.slice(0, idx + 1), node.actions[ai].to]);
  }

  const lineText = path
    .slice(0, -1)
    .map((h, i) => {
      const from = tree[h];
      const a = from?.actions.find((x) => x.to === path[i + 1]);
      return from && a ? `${file.positions[from.seat]} ${actionLabel(a).toLowerCase()}` : "";
    })
    .filter(Boolean)
    .join("  ·  ");

  // Seats reachable from the current spot by folding everyone in between — this is
  // the set a click can "jump" to (GTO-Wizard: click CO and UTG/HJ are assumed to
  // fold so the line starts on CO). Built by walking the all-fold line forward.
  const foldReachable = useMemo(() => {
    const set = new Set<number>();
    let node: TreeNode | undefined = curNode;
    let guard = 0;
    while (node && guard++ < file.positions.length + 1) {
      set.add(node.seat); // node.seat is to-act if we stop folding here
      const fold: TreeAction | undefined = node.actions.find((a) => a.kind === "fold");
      if (!fold) break;
      node = tree[fold.to];
    }
    return set;
  }, [curNode, tree, file.positions.length]);

  // Jump the line so `targetSeat` is to act, folding everyone currently in between.
  function jumpTo(targetSeat: number) {
    const newPath = [...path];
    let node: TreeNode | undefined = curNode;
    let guard = 0;
    while (node && node.seat !== targetSeat && guard++ < file.positions.length + 1) {
      const fold: TreeAction | undefined = node.actions.find((a) => a.kind === "fold");
      if (!fold) return;
      newPath.push(fold.to);
      node = tree[fold.to];
    }
    if (node && node.seat === targetSeat) setPath(newPath);
  }

  return (
    <div>
      {/* position strip — each seat's ACTION MENU lives in its container (GTO-Wizard) */}
      <div className="gw-seats walk">
        {file.positions.map((p, i) => {
          const info = seatInfo[i];
          const folded = info && info.chosenIdx >= 0 && info.node.actions[info.chosenIdx].kind === "fold";
          const mix = info ? nodeMix(file, info.node) : [];
          return (
            <div key={p} className={`gw-seat ${info?.toAct ? "sel" : ""} ${folded ? "folded" : ""}`}>
              <div className="gw-seat-top">
                <span className="gw-seat-name">{p}</span>
                <span className="gw-seat-stack">{file.depth_bb}</span>
              </div>
              {info ? (
                <div className="gw-seat-menu">
                  {info.node.actions.map((a, ai) => {
                    const chosen = ai === info.chosenIdx;
                    const pct = Math.round((mix[ai] ?? 0) * 100);
                    return (
                      <button
                        key={ai}
                        className={`gw-seat-actrow ${chosen ? "chosen" : ""}`}
                        onClick={() => chooseAt(info.h, ai)}
                        title={info.toAct ? "pick this action" : "change the line from here"}
                      >
                        <span className="lab" style={{ color: kindColor(a.kind) }}>
                          {actionLabel(a)}
                        </span>
                        <span className="pct">{pct}%</span>
                      </button>
                    );
                  })}
                </div>
              ) : foldReachable.has(i) ? (
                <button
                  className="gw-seat-jump"
                  onClick={() => jumpTo(i)}
                  title={`Start the line on ${p} (everyone before folds)`}
                >
                  Start here ▸
                </button>
              ) : (
                <div className="gw-seat-acts muted small">yet to act</div>
              )}
            </div>
          );
        })}
      </div>

      {/* controls + line breadcrumb */}
      <div className="gw-walk-bar">
        <button className="gw-walk-btn" disabled={path.length <= 1} onClick={() => setPath(path.slice(0, -1))}>
          ‹ Back
        </button>
        <button className="gw-walk-btn" disabled={path.length <= 1} onClick={() => setPath([root])}>
          ⟲ Reset
        </button>
        <div className="gw-actionline" style={{ flex: 1 }}>
          {lineText || "Preflop — UTG first to act"}
        </div>
      </div>

      {curNode ? (
        <div className="gw-body">
          <div className="gw-main">
            <div className="gw-actionline">
              <b>{file.positions[curSeat]}</b> to act{curNode.post ? " post-draw" : ""} — its GTO solution given the line
              above.{" "}
              {curNode.post
                ? "Rows are made-hand tiers (best → worst). "
                : ""}
              Pick its action in the <b>{file.positions[curSeat]}</b> box to advance.
            </div>
            {!curNode.post && <CompactStrip file={file} node={curNode} />}
            <div className="gw-rows">
              {nodeClasses(file, curNode).map((ci, idx) => {
                const row = curNode.strategy[idx] ?? [];
                const ex = gameEx[ci.slug] ?? []; // example holdings for this hand category
                return (
                  <div className="gw-row" key={ci.slug}>
                    <div className="gw-row-label" title={ci.label}>
                      {ci.label}
                    </div>
                    <div className="gw-row-main">
                      <div className="gw-bar">
                        {curNode.actions.map((a, ai) => {
                          const v = (row[ai] ?? 0) * 100;
                          if (v <= 0.05) return null;
                          return (
                            <div
                              key={ai}
                              className="gw-seg"
                              style={{ width: `${v}%`, background: kindColor(a.kind) }}
                              title={`${actionLabel(a)} ${v.toFixed(1)}%`}
                            >
                              {v >= 14 ? `${Math.round(v)}` : ""}
                            </div>
                          );
                        })}
                      </div>
                      {ex.length > 0 && (
                        <div className="gw-examples" title="Example hands in this category">
                          {ex.map((h) => (
                            <Hand key={h} cards={h} />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* right rail: read-only Actions summary for the acting seat */}
          <aside className="gw-rail">
            <div className="gw-rail-head">Actions — {file.positions[curSeat]}</div>
            <div className="gw-actions">
              {curNode.actions
                .map((a, ai) => ({ a, ai, pct: nodeMix(file, curNode)[ai] ?? 0 }))
                .sort((x, y) => y.pct - x.pct)
                .map(({ a, ai, pct }) => {
                  const child = tree[a.to];
                  const combos = Math.round(pct * TOTAL_COMBOS);
                  return (
                    <div className="gw-act-box" key={ai} style={{ background: kindColor(a.kind) }}>
                      <div className="gw-act-label">{actionLabel(a)}</div>
                      <div className="gw-act-pct">{(pct * 100).toFixed(1)}%</div>
                      <div className="gw-act-combos">
                        {child ? `${combos.toLocaleString()} combos` : "hand ends"}
                      </div>
                    </div>
                  );
                })}
            </div>
            <div className="gw-act-bar">
              {curNode.actions.map((a, ai) => {
                const v = (nodeMix(file, curNode)[ai] ?? 0) * 100;
                if (v <= 0.05) return null;
                return <div key={ai} style={{ width: `${v}%`, background: kindColor(a.kind) }} />;
              })}
            </div>
            {file.nash_gap_bb != null && (
              <div className="gw-rail-note muted small">
                {file.mc_br_bb != null && <>real-game exploitability ~{file.mc_br_bb.toFixed(2)} bb · </>}
                abstraction regret {(file.nash_gap_bb*1000).toFixed(0)} mbb · ≤{file.max_in ?? 3} in pot
              </div>
            )}
          </aside>
        </div>
      ) : (
        <div className="panel" style={{ marginTop: 12 }}>
          <h3 style={{ marginTop: 0 }}>Line ends here</h3>
          <p className="muted">
            Either the hand is over (everyone folded to a raise, or betting closed and it goes to the draw), or this is a
            very rarely-played branch that was pruned from the solved tree. Click a different action in any seat above, or
            use <b>Back</b>.
          </p>
        </div>
      )}
    </div>
  );
}

// Render a space-separated card string ("8s 7h 6d 3c 2s") as compact colored cards.
const SUIT_GLYPH: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
// CSS vars → respond to the 2-/4-color deck toggle on the app root.
const SUIT_COLOR: Record<string, string> = {
  c: "var(--suit-c)", d: "var(--suit-d)", h: "var(--suit-h)", s: "var(--suit-s)",
};
function Hand({ cards }: { cards: string }) {
  return (
    <span className="gw-hand">
      {sortCardStrDesc(cards.split(/\s+/)).map((c, i) => {
        const r = c[0];
        const s = c[1];
        return (
          <span key={i} className="gw-hand-card" style={{ color: SUIT_COLOR[s] ?? "#e8edf5" }}>
            {r}
            {SUIT_GLYPH[s] ?? s}
          </span>
        );
      })}
    </span>
  );
}

/** Population-weighted range strip for a tree node (compact strategy arrays). */
function CompactStrip({ file, node }: { file: SixMaxFile; node: TreeNode }) {
  return (
    <div className="gw-strip">
      {file.classes.map((ci, idx) => {
        const w = (file.class_weights[ci.slug] ?? 0) * 100;
        if (w <= 0) return null;
        const row = node.strategy[idx] ?? [];
        return (
          <div className="gw-strip-col" key={ci.slug} style={{ flex: 1 }} title={`${ci.label} — ${w.toFixed(1)}% of range`}>
            <div className="gw-strip-stack">
              {node.actions.map((a, ai) => {
                const h = (row[ai] ?? 0) * 100;
                if (h <= 0.05) return null;
                return <div key={ai} style={{ height: `${h}%`, background: kindColor(a.kind) }} />;
              })}
            </div>
            <div className="gw-strip-label">
              {SHORT[ci.slug] ?? ci.slug}
              <span className="gw-strip-wt">{w.toFixed(0)}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Population-weighted range strip (column width = class frequency, fill = action mix). */
function RangeStrip({
  file,
  table,
  acts,
}: {
  file: SixMaxFile;
  table: Record<string, Record<string, number>>;
  acts: ActSpec[];
}) {
  return (
    <div className="gw-strip">
      {file.classes.map((ci) => {
        const w = (file.class_weights[ci.slug] ?? 0) * 100;
        if (w <= 0) return null;
        const f = table[ci.slug] ?? {};
        return (
          <div className="gw-strip-col" key={ci.slug} style={{ flex: 1 }} title={`${ci.label} — ${w.toFixed(1)}% of range`}>
            <div className="gw-strip-stack">
              {acts.map((a) => {
                const h = (f[a.key] ?? 0) * 100;
                if (h <= 0.05) return null;
                return <div key={a.key} style={{ height: `${h}%`, background: a.color }} />;
              })}
            </div>
            <div className="gw-strip-label">
              {SHORT[ci.slug] ?? ci.slug}
              <span className="gw-strip-wt">{w.toFixed(0)}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
