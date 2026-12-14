// LineStrip (SPEC §2.4.1 HU / rc, §2.4.3 TD): one column per decision node on the path plus the current node, grouped
// under street headers (PRE-DRAW │ DRAW │ POST-DRAW; TD: Draw 1 … Bet 4). Each column shows the seat, the pot and the
// node's actions with the reach-weighted frequency at that node; the chosen action is filled. Clicking any action in
// any column re-branches the line. Child states: empty (dimmed), pruned (dashed ⌀, not navigable), closed / terminal
// (end glyph). Roving tabindex (`data-roving`): ←/→ columns, ↑/↓ actions, Enter takes. At xs (`compact`) the strip
// becomes a chip scroller with an "Actions" bottom sheet. Owner: WP2.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { ActionView, LineStripProps, NodeView } from '@contracts';
import { Icon, IconButton, Kbd, Sheet, actionFill } from '@ds';
import {
  actionTitle, buildColumns, compactChip, fmtFreq, groupByStreet, stripLabel, terminalText, type StripCol,
} from './model.ts';
import { EstimateTag } from '@kit/honest';
import s from './LineStrip.module.css';

/** Badugi TD ships no class priors: the column % are equal-weight class averages, not node frequencies. */
const UNWEIGHTED = 'Unweighted class average: no class priors ship for this game, so these % are not node frequencies.';


function fillOf(a: ActionView) { return actionFill({ family: a.family, level: a.level, key: a.key }); }

interface RowProps {
  a: ActionView; i: number; col: StripCol; freq: number | undefined; family: 'hu' | 'td' | 'rc' | 'mw';
  focused: boolean; onFocus(): void; onTake(): void; btnRef(el: HTMLButtonElement | null): void;
}

function ActionRow({ a, i, col, freq, family, focused, onFocus, onTake, btnRef }: RowProps) {
  const fill = fillOf(a);
  const chosen = col.chosen === i;
  const st = a.child.state;
  const blocked = st === 'pruned';
  const end = st === 'terminal' || st === 'closed';
  return (
    <button
      ref={btnRef}
      type="button"
      className={s.row}
      data-chosen={chosen ? '' : undefined}
      data-state={st}
      data-action={a.key}
      aria-disabled={blocked || undefined}
      aria-pressed={chosen}
      tabIndex={focused ? 0 : -1}
      title={actionTitle(a, family)}
      style={{ ['--c' as string]: fill.color }}
      onFocus={onFocus}
      onClick={onTake}
    >
      <span className={s.sw} aria-hidden />
      <span className={s.lab}>{stripLabel(a)}</span>
      {blocked && <span className={s.glyph} aria-label="pruned">⌀</span>}
      {end && <span className={s.glyph} aria-label={st === 'closed' ? 'closed' : 'ends the hand'}>∎</span>}
      <span className={s.freq}>{chosen && <span className={s.arrow} aria-hidden>▸</span>}{fmtFreq(freq)}</span>
    </button>
  );
}

export function LineStrip({ adapter, path, current, mixAt, onTake, onBack, onForward, onRoot, onRandom, variant, compact }: LineStripProps) {
  const family = adapter.sol.family;
  const cols = useMemo(() => buildColumns(path, current, (id) => adapter.node(id)), [path, current, adapter]);
  const groups = useMemo(() => groupByStreet(cols, family), [cols, family]);
  const mixes = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const c of cols) {
      if (c.node.kind === 'terminal' || m.has(c.node.id)) continue;
      try { m.set(c.node.id, mixAt(c.node.id)); } catch { m.set(c.node.id, []); }
    }
    return m;
  }, [cols, mixAt]);

  // roving focus: always on a column that renders action rows (never the terminal card or a forced marker), so the
  // strip keeps exactly one tabindex=0 entry point; reset to the last such column whenever the line changes.
  const rowCols = useMemo(() => cols.filter((c) => c.node.kind !== 'terminal' && c.node.actions.length > 0 && (c.isCurrent || !c.node.forced)).map((c) => c.idx), [cols]);
  const lastRowCol = rowCols.length ? rowCols[rowCols.length - 1] : -1;
  const [focus, setFocus] = useState<{ col: number; row: number }>({ col: lastRowCol, row: 0 });
  const [focusKey, setFocusKey] = useState(cols.map((c) => c.node.id).join('|'));
  const colsKey = cols.map((c) => c.node.id).join('|');
  if (focusKey !== colsKey) { setFocusKey(colsKey); setFocus({ col: lastRowCol, row: 0 }); }
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [sheet, setSheet] = useState(false);
  const fc = rowCols.includes(focus.col) ? focus.col : lastRowCol;

  // keep the current column in view when the line changes: scroll only as far as needed (the earlier columns and their
  // street headers stay visible when everything fits)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const cur = el.querySelector<HTMLElement>('[data-current]');
    if (!cur) return;
    const box = el.getBoundingClientRect();
    const r = cur.getBoundingClientRect();
    if (r.right > box.right) el.scrollLeft += r.right - box.right + 8;
    else if (r.left < box.left) el.scrollLeft -= box.left - r.left + 8;
  }, [cols.length, current.id]);

  const moveTo = (pos: number, row: number) => {
    const idx = rowCols[Math.max(0, Math.min(rowCols.length - 1, pos))];
    const c = cols.find((x) => x.idx === idx);
    if (!c) return;
    const r = Math.max(0, Math.min(Math.max(0, c.node.actions.length - 1), row));
    setFocus({ col: c.idx, row: r });
    refs.current.get(`${c.idx}:${r}`)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const ci = rowCols.indexOf(fc);
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveTo(ci - 1, focus.row); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveTo(ci + 1, focus.row); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveTo(ci, focus.row - 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveTo(ci, focus.row + 1); }
  };

  const goToColumn = (c: StripCol) => {
    if (c.isCurrent) return;
    if (c.idx === 0) onRoot();
    else onTake(c.idx - 1, path[c.idx - 1].actionIdx);
  };

  const last = cols[cols.length - 1];
  const prev = cols[cols.length - 2];
  const terminal = current.kind === 'terminal';

  if (compact) {
    const acts = terminal ? [] : current.actions;
    const mix = mixes.get(current.id) ?? [];
    return (
      <div className={s.compact} data-test="line-strip" data-variant={variant}>
        <div className={s.chips} ref={scroller}>
          <button type="button" className={s.chip} onClick={onRoot} aria-label="Root">
            <Icon name="chevron-left" size={16} />
          </button>
          {cols.map((c, i) => (
            <span key={c.idx} className={s.chipWrap}>
              {i > 0 && <span className={s.sep} aria-hidden>›</span>}
              <button type="button" className={s.chip} data-current={c.isCurrent ? '' : undefined} onClick={() => goToColumn(c)}>
                {c.isCurrent && terminal ? terminalText(prev, current) : compactChip(c)}
              </button>
            </span>
          ))}
        </div>
        {!terminal && (
          <button type="button" className={s.actionsBtn} onClick={() => setSheet(true)} data-test="strip-actions">
            Actions <Icon name="chevron-up" size={16} />
          </button>
        )}
        <Sheet open={sheet} snap={['half', 'full']} initial="half" title={`${current.actor?.label ?? ''} · pot ${current.potBb != null ? current.potBb.toFixed(1) : '—'}`} onClose={() => setSheet(false)}>
          <div className={s.sheetList}>
            {current.notes.includes('no-priors') && <span className={s.unweighted} data-test="strip-unweighted">% = unweighted class average <EstimateTag kind="est" detail={UNWEIGHTED} /></span>}
            {acts.map((a, i) => {
              const fill = fillOf(a);
              return (
                <button
                  key={a.key}
                  type="button"
                  className={s.sheetBtn}
                  data-state={a.child.state}
                  aria-disabled={a.child.state === 'pruned' || undefined}
                  title={actionTitle(a, family)}
                  style={{ ['--c' as string]: fill.color }}
                  onClick={() => { setSheet(false); onTake(path.length, i); }}
                >
                  <span className={s.sw} aria-hidden />
                  <span className={s.lab}>{a.label}</span>
                  {a.child.state === 'pruned' && <span className={s.glyph}>⌀</span>}
                  <span className={s.freq}>{fmtFreq(mix[i])}%</span>
                </button>
              );
            })}
          </div>
        </Sheet>
      </div>
    );
  }

  return (
    <div className={s.strip} data-test="line-strip" data-variant={variant}>
      <div className={s.scroll} ref={scroller} data-roving="" onKeyDown={onKey} role="group" aria-label="Line: one column per decision">
        {groups.map((g, gi) => {
          const key = `${gi}:${g.street}`;
          const isCollapsed = collapsed.has(key) && !g.cols.some((c) => c.isCurrent);
          return (
            <div key={key} className={s.group} data-street={g.street}>
              <button
                type="button"
                className={s.gHead}
                tabIndex={-1}
                title={variant === 'td' ? 'Shift+click collapses this street' : undefined}
                onClick={(e) => {
                  if (!e.shiftKey) return;
                  setCollapsed((prevSet) => { const n = new Set(prevSet); if (n.has(key)) n.delete(key); else n.add(key); return n; });
                }}
              >
                <span className={s.gLabel}>{g.label}</span>
                {g.drawSummary && <span className={s.gSum}>{g.drawSummary}</span>}
              </button>
              <div className={s.cols}>
                {isCollapsed ? (
                  <div className={s.collapsed}>{g.cols.length} decision{g.cols.length === 1 ? '' : 's'}</div>
                ) : g.cols.map((c) => {
                  if (c.isCurrent && c.node.kind === 'terminal') {
                    return (
                      <div key={c.idx} className={s.final} data-test="terminal-card" data-current="">
                        <span className={s.finalGlyph} aria-hidden>∎</span>
                        <span>{terminalText(prev, c.node)}</span>
                      </div>
                    );
                  }
                  if (c.node.forced && !c.isCurrent) {
                    const a = c.node.actions[0];
                    return (
                      <div key={c.idx} className={s.forced} title="Late draws are pat-only in this abstraction (late_draws = 1)">
                        {c.node.actor?.label} {a ? stripLabel(a) : 'Pat'} <span className={s.forcedNote}>(late draws pat-only)</span>
                      </div>
                    );
                  }
                  const mix = mixes.get(c.node.id) ?? [];
                  return (
                    <div key={c.idx} className={s.col} data-current={c.isCurrent ? '' : undefined} role="group" aria-label={`${c.node.actor?.label ?? ''} at pot ${c.node.potBb ?? ''}`}>
                      <button type="button" className={s.cHead} tabIndex={-1} onClick={() => goToColumn(c)} title={c.isCurrent ? 'Current node' : 'Go to this node'}>
                        <span className={s.seat}>{c.node.actor?.label ?? '—'}</span>
                        <span className={s.potLbl}>{c.node.potBb != null ? c.node.potBb.toFixed(1) : '—'}</span>
                        {c.isCurrent && <span className={s.toAct}>● to act</span>}
                        {variant === 'td' && <span className={s.flCtx} data-test="fl-context">{flContext(c.node)}</span>}
                      </button>
                      <ColumnRows node={c.node} col={c} mix={mix} family={family} focus={focus} fc={fc} refs={refs}
                        setFocus={setFocus} onTake={(i) => onTake(c.idx, i)} />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className={s.tools}>
        <IconButton icon="chevron-left" label="Back one action" kbd="Backspace" size="sm" onClick={onBack} />
        <IconButton icon="chevron-right" label="Forward" kbd="]" size="sm" onClick={onForward} />
        <IconButton icon="undo" label="Root" kbd="Home" size="sm" onClick={onRoot} />
        <IconButton icon="dice" label="Random line" kbd="R" size="sm" onClick={onRandom} />
        <span className={s.hint}><Kbd keys={['Tab']} /> then <Kbd keys={['ArrowLeft']} /><Kbd keys={['ArrowRight']} /></span>
        {current.notes.includes('no-priors') && <span className={s.unweighted} data-test="strip-unweighted">% = unweighted class average <EstimateTag kind="est" detail={UNWEIGHTED} /></span>}
      </div>
      {last && last.isCurrent && !terminal && current.notes.includes('all-actions-pruned') && (
        <span className="visually-hidden">All continuations pruned</span>
      )}
    </div>
  );
}

/** TD column context (§2.4.3): "unit 1bb · 2 raises left" on betting nodes, "unit 2bb · draw" on draw nodes. */
export function flContext(n: NodeView): string {
  const unit = n.betUnitBb != null ? `unit ${n.betUnitBb}bb` : null;
  const tail = n.kind === 'draw' ? 'draw' : n.raisesLeft != null ? (n.raisesLeft === 0 ? 'capped' : `${n.raisesLeft} raise${n.raisesLeft === 1 ? '' : 's'} left`) : null;
  return [unit, tail].filter(Boolean).join(' · ');
}

function ColumnRows({ node, col, mix, family, focus, fc, refs, setFocus, onTake }: {
  node: NodeView; col: StripCol; mix: number[]; family: 'hu' | 'td' | 'rc' | 'mw'; focus: { col: number; row: number }; fc: number;
  refs: RefObject<Map<string, HTMLButtonElement>>; setFocus(f: { col: number; row: number }): void; onTake(i: number): void;
}) {
  return (
    <div className={s.rows}>
      {node.actions.map((a, i) => (
        <ActionRow
          key={`${a.key}:${i}`}
          a={a} i={i} col={col} freq={mix[i]} family={family}
          focused={fc === col.idx && (focus.row === i || (focus.row >= node.actions.length && i === node.actions.length - 1))}
          onFocus={() => setFocus({ col: col.idx, row: i })}
          onTake={() => onTake(i)}
          btnRef={(el) => { const k = `${col.idx}:${i}`; if (el) refs.current.set(k, el); else refs.current.delete(k); }}
        />
      ))}
    </div>
  );
}
