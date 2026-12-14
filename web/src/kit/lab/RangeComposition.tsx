// Range composition panel (SPEC §2.8, props frozen in contracts/ui.ts): one row per pre class (or post tier at draws
// remaining 0) of the focused player's parsed range: swatch, ≈ combos, % of range, cumulative "≤ this", and an equity bar
// filled from the classTable answer after Run. Click appends #slug; Alt-click appends !#slug; Tab toggles % / combos.
import type { KeyboardEvent, MouseEvent } from 'react';
import type { RangeCompositionProps } from '@contracts';
import { Segmented } from '@ds';
import { fmtCombos, fmtPct } from './util.ts';
import s from './lab.module.css';

export function RangeComposition({ game, rows, unit, cumulative, onToggleUnit, onCumulative, onAdd, dealt: dealtProp, showEquity = true }: RangeCompositionProps) {
  const dealt = dealtProp && dealtProp > 0 ? dealtProp : game === 'badugi' ? 270725 : 2598960;
  const cums = rows.reduce<number[]>((acc, r) => { acc.push((acc[acc.length - 1] ?? 0) + r.share); return acc; }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.target === e.currentTarget) {
      e.preventDefault();
      onToggleUnit();
    }
  };
  const click = (e: MouseEvent, key: string) => onAdd(key, e.altKey);
  return (
    <div className={s.comp}>
      <div className={s.compHead} aria-hidden data-cum={cumulative ? '' : undefined} data-noeq={showEquity ? undefined : ''}>
        <span className={s.micro}>{rows.length && /^m\d+$/.test(rows[0].key) ? 'Tier' : 'Class'}</span>
        <span className={`${s.micro} ${s.num}`}>{unit === 'pct' ? '% dealt' : 'Combos'}</span>
        <span className={`${s.micro} ${s.num}`}>% range</span>
        <span className={`${s.micro} ${s.num}`}>{cumulative ? 'Cum ≤' : ''}</span>
        {showEquity && <span className={s.micro}>Equity (after Run)</span>}
      </div>
      <div
        className={s.compList}
        role="list"
        tabIndex={0}
        aria-label={`Range composition. Tab toggles ${unit === 'pct' ? 'combos' : 'percent'}; click a row to add the class, Alt-click to exclude it.`}
        onKeyDown={onKey}
      >
        {rows.map((r, idx) => {
          const cum = cums[idx];
          const zero = r.combos <= 0;
          return (
            <button
              key={r.key}
              type="button"
              role="listitem"
              className={s.compRow}
              data-zero={zero ? '' : undefined}
              data-noeq={showEquity ? undefined : ''}
              title={`Click: add #${r.key} · Alt-click: exclude !#${r.key}`}
              onClick={(e) => click(e, r.key)}
            >
              <span className={s.compLabel}><span className={s.swatch} style={{ background: r.swatch }} aria-hidden /><span>{r.label}</span></span>
              <span className={s.num}>{unit === 'pct' ? fmtPct(r.combos / dealt, 2) : fmtCombos(r.combos)}</span>
              <span className={s.num}>{fmtPct(r.share, 1)}</span>
              <span className={`${s.num} ${s.dim}`}>{cumulative ? fmtPct(Math.min(1, cum), 1) : ''}</span>
              {showEquity && (
                <span className={s.compBarCell}>
                  <span className={s.compBar} aria-hidden>
                    {r.equity != null && <span className={s.compBarFill} style={{ width: `${Math.max(0, Math.min(1, r.equity)) * 100}%`, ['--bar' as string]: r.swatch }} />}
                  </span>
                  <span className={s.compEq}>{r.equity != null ? fmtPct(r.equity, 1) : '—'}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className={s.compFoot}>
        <span className={s.faint} style={{ fontSize: 'var(--fs-xs)' }}>Click: add #class · Alt-click: !#class · Tab: % / combos</span>
        <span className={s.row}>
          <Segmented size="sm" ariaLabel="Units" value={unit} options={[{ value: 'pct', label: '%' }, { value: 'combos', label: 'combos' }]} onChange={(v) => { if (v !== unit) onToggleUnit(); }} />
          <Segmented size="sm" ariaLabel="Absolute or cumulative" value={cumulative ? 'cum' : 'abs'} options={[{ value: 'abs', label: 'Abs' }, { value: 'cum', label: 'Cum' }]} onChange={(v) => onCumulative(v === 'cum')} />
        </span>
      </div>
    </div>
  );
}
