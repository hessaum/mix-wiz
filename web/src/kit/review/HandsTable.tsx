// Review › Hands table (SPEC §2.10.1). Owner: WP6.
// A grid with sticky header, sortable columns (click or Enter on a header), row checkboxes with select-all, ★ per row,
// density S / M / L (24 / 30 / 44 px), a configurable column set, and a card list below 600 px.
// Keyboard (roving tabindex, `data-roving` so global arrow bindings stay out): ↑ / ↓ move, Home / End jump, Enter opens
// the hand, Space toggles its checkbox, `*` toggles the star.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { HandRecord } from '@contracts';
import { PlayingCard } from '@ds';
import { fmtMinus, handFreqDiff, handLoss, handScore, worstGrade } from '@domain';
import { GradeMark } from './GradeMark.tsx';
import { LineText } from './LineText.tsx';
import { drawsText, finalTier, startCards, fmtDay, fmtTime, pct, rowShort, seatOf, signedBb, solShort } from './format.ts';
import r from './review.module.css';
import s from './HandsTable.module.css';

export interface TableSort { key: string; dir: 'asc' | 'desc' }

export interface HandColumn {
  key: string;
  label: string;
  header?: ReactNode;
  align?: 'left' | 'right' | 'center';
  sortKey?: string;
  /** Hidden by default (offered in the column chooser). */
  optional?: boolean;
  /** Always shown, not in the chooser. */
  fixed?: boolean;
  cell(h: HandRecord): ReactNode;
}

function tone(x: number | null): string {
  if (x == null || Math.abs(x) < 0.005) return r.dim;
  return x > 0 ? r.pos : r.neg;
}

function Cards({ cards }: { cards: string[] | null }) {
  if (!cards || cards.length === 0) return <span className={r.faint}>class-level</span>;
  return <span className={s.cards} aria-label={cards.join(' ')}>{cards.map((c) => <PlayingCard key={c} card={c} size="xs" />)}</span>;
}

export const HAND_COLUMNS: readonly HandColumn[] = [
  { key: 'time', label: 'Time', sortKey: 'time', cell: (h) => <span className={s.time}><span className={r.faint}>{fmtDay(h.at)}</span> {fmtTime(h.at)}</span> },
  { key: 'solution', label: 'Solution', sortKey: 'solution', cell: (h) => <span className={s.sol}>{solShort(h.sol)}</span> },
  { key: 'seat', label: 'Seat', sortKey: 'seat', align: 'center', cell: (h) => <span className={r.badge}>{seatOf(h)}</span> },
  { key: 'hand', label: 'Hand', cell: (h) => <Cards cards={startCards(h)} /> },
  {
    key: 'class', label: 'Class', sortKey: 'class',
    cell: (h) => {
      const t = finalTier(h);
      return <span className={`${r.mono} ${s.cls}`}>{rowShort(h.sol.game, h.heroClassStart)}{t && <><span className={r.faint}> → </span>{rowShort(h.sol.game, t)}</>}</span>;
    },
  },
  { key: 'line', label: 'Line', cell: (h) => <LineText hand={h} /> },
  { key: 'draws', label: 'Draws', cell: (h) => <span className={`${r.mono} ${s.draws}`} title="Your draws / opponent's draws">{drawsText(h)}</span> },
  {
    key: 'result', label: 'Result', align: 'right', sortKey: 'result',
    cell: (h) => <span className={`${r.mono} ${tone(h.end.heroNetBb)}`} title={h.end.text || h.end.kind}>{signedBb(h.end.heroNetBb)}</span>,
  },
  { key: 'worst', label: 'Worst', sortKey: 'worst', cell: (h) => <GradeMark grade={worstGrade(h)} unscored={h.decisions.find((d) => d.unscored)?.unscored} /> },
  {
    key: 'evloss', label: 'EV loss', align: 'right', sortKey: 'evloss',
    cell: (h) => {
      const l = handLoss(h);
      return <span className={`${r.mono} ${l != null && l >= 0.1 ? r.neg : r.dim}`}>{l == null ? '—' : l < 0.005 ? '0.00' : l.toFixed(2)}</span>;
    },
  },
  {
    key: 'score', label: 'Score', align: 'right', sortKey: 'score',
    cell: (h) => {
      const v = handScore(h);
      return <span className={`${r.mono} ${v == null ? r.dim : v >= 50 ? r.pos : v < 0 ? r.neg : ''}`}>{fmtMinus(v, 0, '—')}</span>;
    },
  },
  { key: 'freqdiff', label: 'Freq diff', align: 'right', sortKey: 'freqdiff', optional: true, cell: (h) => <span className={r.mono}>{pct(handFreqDiff(h))}</span> },
  {
    key: 'status', label: 'Status', optional: true,
    cell: (h) => {
      const st = h.status ?? 'analyzed';
      return <span className={r.badge} data-tone={st === 'analyzed' ? 'ok' : st === 'partial' ? 'warn' : 'bad'} title={h.partialReason}>{st === 'partial' ? 'Partial' : st === 'unsupported' ? 'Unsupported' : 'Analyzed'}</span>;
    },
  },
  { key: 'source', label: 'Source', optional: true, cell: (h) => <span className={r.dim}>{h.source}</span> },
];

export const DEFAULT_COLUMNS: readonly string[] = HAND_COLUMNS.filter((c) => !c.optional).map((c) => c.key);

export interface HandsTableProps {
  hands: HandRecord[];
  selected?: string;
  onSelect(id: string): void;
  checked?: ReadonlySet<string>;
  onCheck?(ids: string[], on: boolean): void;
  onStar?(id: string, v: boolean): void;
  sort?: TableSort;
  onSort?(s: TableSort): void;
  density?: 'S' | 'M' | 'L';
  columns?: readonly string[];
  /** Card list instead of the grid (xs). */
  cards?: boolean;
  empty?: ReactNode;
  /**
   * ←/→ on a focused row: step the open hand's replayer (the row is a roving widget, so the global ←/→ review hotkeys
   * are suspended while it has focus). Called only when a hand is selected.
   */
  onStep?(d: 1 | -1): void;
}

export function HandsTable({ hands, selected, onSelect, checked, onCheck, onStar, sort, onSort, density = 'M', columns = DEFAULT_COLUMNS, cards, empty, onStep }: HandsTableProps) {
  const cols = HAND_COLUMNS.filter((c) => columns.includes(c.key));
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const selIdx = selected ? hands.findIndex((h) => h.id === selected) : -1;
  const [prevSel, setPrevSel] = useState(selIdx);
  if (prevSel !== selIdx) { setPrevSel(selIdx); if (selIdx >= 0) setActive(selIdx); }
  const cur = Math.min(active, Math.max(0, hands.length - 1));

  // keep the selected row visible when it changes from outside (J / K)
  useLayoutEffect(() => {
    if (selIdx < 0) return;
    rowRefs.current[selIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [selIdx]);

  const allChecked = hands.length > 0 && !!checked && hands.every((h) => checked.has(h.id));
  const someChecked = !!checked && hands.some((h) => checked.has(h.id));
  const headRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (headRef.current) headRef.current.indeterminate = someChecked && !allChecked; }, [someChecked, allChecked]);

  const focusRow = (i: number) => {
    const n = Math.max(0, Math.min(hands.length - 1, i));
    setActive(n);
    rowRefs.current[n]?.focus();
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const h = hands[i];
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); focusRow(i + 1); break;
      case 'ArrowUp': e.preventDefault(); focusRow(i - 1); break;
      case 'Home': e.preventDefault(); focusRow(0); break;
      case 'End': e.preventDefault(); focusRow(hands.length - 1); break;
      case 'PageDown': e.preventDefault(); focusRow(i + 10); break;
      case 'PageUp': e.preventDefault(); focusRow(i - 10); break;
      case 'ArrowRight': case 'ArrowLeft':
        if (!selected || !onStep) return;
        e.preventDefault(); onStep(e.key === 'ArrowRight' ? 1 : -1); break;
      case 'Enter': e.preventDefault(); onSelect(h.id); break;
      case ' ': e.preventDefault(); e.stopPropagation(); onCheck?.([h.id], !checked?.has(h.id)); break;
      case '*': e.preventDefault(); onStar?.(h.id, !h.starred); break;
      default: return;
    }
  };

  const sortBtn = (c: HandColumn) => {
    const isActive = !!sort && !!c.sortKey && sort.key === c.sortKey;
    const dir = isActive ? sort!.dir : undefined;
    const next = (): TableSort => ({ key: c.sortKey!, dir: isActive && dir === 'desc' ? 'asc' : 'desc' });
    return (
      <button type="button" className={s.sortBtn} data-active={isActive ? '' : undefined} onClick={() => onSort?.(next())}
        aria-label={`Sort by ${c.label}${isActive ? (dir === 'desc' ? ', sorted descending' : ', sorted ascending') : ''}`}>
        <span>{c.header ?? c.label}</span>
        <span className={s.sortIcon} aria-hidden>{isActive ? (dir === 'desc' ? '▼' : '▲') : '↕'}</span>
      </button>
    );
  };

  if (hands.length === 0) return <div className={s.empty}>{empty ?? 'No hands match these filters.'}</div>;

  if (cards) {
    return (
      <ul className={s.cardList} data-roving role="listbox" aria-label="Hands" aria-multiselectable={false}>
        {hands.map((h, i) => {
          const l = handLoss(h);
          const sc = handScore(h);
          return (
            <li key={h.id} ref={(el) => { rowRefs.current[i] = el; }} className={s.card} role="option" aria-selected={h.id === selected}
              data-selected={h.id === selected ? '' : undefined} tabIndex={i === cur ? 0 : -1} onKeyDown={(e) => onKey(e, i)} onClick={() => onSelect(h.id)}
              data-test="hand-row">
              <div className={s.cardTop}>
                {onCheck && <input type="checkbox" className={s.check} checked={!!checked?.has(h.id)} aria-label={`Select hand ${h.id}`} onClick={(e) => e.stopPropagation()} onChange={(e) => onCheck([h.id], e.target.checked)} />}
                <StarBtn h={h} onStar={onStar} />
                <span className={s.cardTitle}>{solShort(h.sol)} <span className={r.badge}>{seatOf(h)}</span></span>
                <span className={`${s.cardTime} ${r.faint}`}>{fmtDay(h.at)} {fmtTime(h.at)}</span>
              </div>
              <div className={s.cardMid}>
                <Cards cards={startCards(h)} />
                <span className={`${r.mono} ${r.dim}`}>{rowShort(h.sol.game, h.heroClassStart)}{finalTier(h) ? ` → ${rowShort(h.sol.game, finalTier(h)!)}` : ''}</span>
              </div>
              <div className={s.cardLine}><LineText hand={h} /></div>
              <dl className={s.cardStats}>
                <div><dt>Result</dt><dd className={`${r.mono} ${tone(h.end.heroNetBb)}`}>{signedBb(h.end.heroNetBb)}</dd></div>
                <div><dt>Worst</dt><dd><GradeMark grade={worstGrade(h)} short /></dd></div>
                <div><dt>EV loss</dt><dd className={r.mono}>{l == null ? '—' : l < 0.005 ? '0.00' : l.toFixed(2)}</dd></div>
                <div><dt>Score</dt><dd className={r.mono}>{fmtMinus(sc, 0, '—')}</dd></div>
              </dl>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className={s.wrap} data-density={density}>
      <table className={s.table} role="grid" aria-label="Hands" aria-rowcount={hands.length + 1} data-roving>
        <thead>
          <tr>
            {onCheck && (
              <th className={`${s.th} ${s.colCheck}`} scope="col">
                <input ref={headRef} type="checkbox" className={s.check} checked={allChecked} aria-label="Select all hands"
                  onChange={(e) => onCheck(hands.map((h) => h.id), e.target.checked)} />
              </th>
            )}
            <th className={`${s.th} ${s.colStar}`} scope="col"><span className={r.srOnly}>Starred</span><span aria-hidden>★</span></th>
            {cols.map((c) => (
              <th key={c.key} className={s.th} data-align={c.align} scope="col" aria-sort={sort && c.sortKey && sort.key === c.sortKey ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                {c.sortKey && onSort ? sortBtn(c) : <span className={s.headText}>{c.header ?? c.label}</span>}
              </th>
            ))}
            <th className={`${s.th} ${s.colOpen}`} scope="col"><span className={r.srOnly}>Open</span></th>
          </tr>
        </thead>
        <tbody>
          {hands.map((h, i) => (
            <tr key={h.id} ref={(el) => { rowRefs.current[i] = el; }} className={s.tr} tabIndex={i === cur ? 0 : -1}
              aria-selected={h.id === selected} data-selected={h.id === selected ? '' : undefined} data-checked={checked?.has(h.id) ? '' : undefined}
              onKeyDown={(e) => onKey(e, i)} onClick={() => onSelect(h.id)} onFocus={() => setActive(i)} data-test="hand-row">
              {onCheck && (
                <td className={`${s.td} ${s.colCheck}`}>
                  <input type="checkbox" className={s.check} checked={!!checked?.has(h.id)} tabIndex={-1} aria-label={`Select hand ${h.id}`}
                    onClick={(e) => e.stopPropagation()} onChange={(e) => onCheck([h.id], e.target.checked)} />
                </td>
              )}
              <td className={`${s.td} ${s.colStar}`}><StarBtn h={h} onStar={onStar} /></td>
              {cols.map((c) => <td key={c.key} className={s.td} data-align={c.align} data-col={c.key}>{c.cell(h)}</td>)}
              <td className={`${s.td} ${s.colOpen}`}><span className={s.chev} aria-hidden>▸</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StarBtn({ h, onStar }: { h: HandRecord; onStar?(id: string, v: boolean): void }) {
  return (
    <button type="button" className={s.star} data-on={h.starred ? '' : undefined} aria-pressed={!!h.starred} tabIndex={-1}
      aria-label={h.starred ? 'Unstar hand' : 'Star hand'} onClick={(e) => { e.stopPropagation(); onStar?.(h.id, !h.starred); }}>
      {h.starred ? '★' : '☆'}
    </button>
  );
}
