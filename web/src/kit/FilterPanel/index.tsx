// Filters (SPEC §2.3.7 Detail › Filters; WP3): Classes (click includes, Alt-click excludes), Kind, Action, Mixed only,
// Close EV (< x bb, EV families), Hide off-path (default on when > 50 % of rows are off), Show fallback rows (multiway),
// Key cards (worker `keyRanks`), Pattern (hand DSL with an error caret; Include / Exclude), bar scaling (Share of range /
// Within class), saved filters (`mixwiz.filters.v1`) and a "Passing filters" footer. `F` focuses the panel's first
// control, `P` clears (Study hotkeys; see `focusFilters` / `clearFilters`).
import { useId, useState } from 'react';
import type { FilterPanelProps, GameSlug } from '@contracts';
import { parseHandDsl } from '@domain';
import { Button, Chip, Segmented, Slider, TextField, Toggle } from '@ds';
import { EstimateTag } from '@kit/honest';
import { effectiveHideOff, hideOffDefault, isNarrowing, rankChar, type ReadFilter } from '../read/lib/filters.ts';
import { fmtCombos, fmtPct, fmtPctSmart } from '../read/lib/model.ts';
import { usePassing } from '../read/lib/usePassing.ts';
import { gameRankOrder, rankLabel } from '../read/lib/cardGroups.ts';
import { isPendingImpl } from '../read/lib/sources.tsx';
import { useFills } from '../read/ui/fills.ts';
import s from './FilterPanel.module.css';

export interface FilterPanelExtraProps {
  /** True when per-class EV exists (enables Close EV). */
  hasEv?: boolean;
  compact?: boolean;
  /** Multiway: always offer "Show fallback rows" (impossible classes stay hidden either way). */
  fallbackToggle?: boolean;
}

const SAVED_KEY = 'mixwiz.filters.v1';
interface Saved { name: string; game: GameSlug; value: ReadFilter }
function readSaved(): Saved[] {
  try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeSaved(v: Saved[]) { try { localStorage.setItem(SAVED_KEY, JSON.stringify(v)); } catch { /* storage full / private mode */ } }

export const FILTER_PANEL_ID = 'mw-filter-panel';
/** `F`: focus the first control of the Filters panel (when mounted). */
export function focusFilters(): boolean {
  const el = document.getElementById(FILTER_PANEL_ID)?.querySelector<HTMLElement>('button, input, [tabindex="0"]');
  el?.focus();
  return !!el;
}

const KIND_LABEL = { made: 'Made', draw: 'Draws', trash: 'Trash' } as const;

/** Rank order shown for Key cards (game order; T–A for High). */
function keyRankChoices(game: GameSlug): number[] {
  const order = gameRankOrder(game).map((r) => r + 2);
  return game === 'high' ? order.slice().reverse() : order;
}

export { usePassing };

export function FilterPanel({ node, reach, value, onChange, game, hasEv, compact, fallbackToggle }: FilterPanelProps & FilterPanelExtraProps) {
  const f = value as ReadFilter;
  const set = (patch: Partial<ReadFilter>) => onChange({ ...f, ...patch } as ReadFilter);
  const fills = useFills(node.actions);
  const labelId = useId();
  const { passing, pat, keyRes, matchRes, classes, mix: passMix, passReach, active } = usePassing(node, reach, f, game);
  const [draft, setDraft] = useState<{ src: string | undefined; text: string }>({ src: f.pattern, text: f.pattern ?? '' });
  const patText = draft.src === f.pattern ? draft.text : f.pattern ?? '';
  const setPatText = (v: string) => setDraft({ src: f.pattern, text: v });
  const [saved, setSaved] = useState<Saved[]>(() => readSaved().filter((x) => x.game === game));
  const [saveName, setSaveName] = useState('');

  const onRows = node.rows.map((r, i) => ({ r, i })).filter(({ i }) => node.rowStatus[i] === 'on' || node.rowStatus[i] === 'fallback');
  const kinds = (['made', 'draw', 'trash'] as const).filter((k) => node.rows.some((r) => r.kind === k));
  const hasFallback = !!fallbackToggle || node.rowStatus.some((x) => x === 'fallback');
  const hideOff = effectiveHideOff(f, node);
  const space = node.rows[0]?.space ?? 'pre';
  const patLive = patText ? parseHandDsl(patText, game, { classes: node.rows.map((r) => ({ slug: r.key, label: r.label, short: r.short })) }) : null;

  const toggleClass = (key: string, alt: boolean) => {
    const inc = new Set(f.classes ?? []);
    const exc = new Set(f.exclude ?? []);
    if (alt) {
      inc.delete(key);
      if (exc.has(key)) exc.delete(key); else exc.add(key);
    } else {
      exc.delete(key);
      if (inc.has(key)) inc.delete(key); else inc.add(key);
    }
    set({ classes: [...inc], exclude: [...exc] });
  };
  const toggleIn = <T,>(list: T[] | undefined, v: T): T[] => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v]);

  return (
    <div className={s.panel} id={FILTER_PANEL_ID} data-compact={compact ? '' : undefined} data-test="filter-panel" aria-labelledby={labelId}>
      <h3 id={labelId} className={s.srOnly}>Filters</h3>

      <section className={s.sec}>
        <div className={s.head}><span>Classes</span><span className={s.hint}>Alt-click excludes</span></div>
        <div className={s.chips} role="group" aria-label="Classes">
          {onRows.map(({ r }) => {
            const inc = f.classes?.includes(r.key);
            const exc = f.exclude?.includes(r.key);
            return (
              <span key={r.key} className={s.chipWrap} data-exclude={exc ? '' : undefined} onClickCapture={(e) => { if (e.altKey) { e.preventDefault(); e.stopPropagation(); toggleClass(r.key, true); } }}>
                <Chip selected={inc || exc} glyph={exc ? '−' : undefined} onClick={() => toggleClass(r.key, false)}>
                  <span title={r.label}>{r.short || r.label}</span>
                </Chip>
              </span>
            );
          })}
        </div>
      </section>

      {kinds.length > 1 && (
        <section className={s.sec}>
          <div className={s.head}><span>Kind</span></div>
          <div className={s.chips}>
            {kinds.map((k) => <Chip key={k} selected={f.kind?.includes(k)} onClick={() => set({ kind: toggleIn(f.kind, k) })}>{KIND_LABEL[k]}</Chip>)}
          </div>
        </section>
      )}

      <section className={s.sec}>
        <div className={s.head}><span>Action</span><span className={s.hint}>Weights each class by its frequency</span></div>
        <div className={s.chips}>
          {node.actions.map((a, ai) => (
            <Chip key={a.key} swatch={fills[ai].color} selected={f.actions?.includes(a.key)} onClick={() => set({ actions: toggleIn(f.actions, a.key) })}>{a.label}</Chip>
          ))}
        </div>
      </section>

      <section className={s.sec}>
        <div className={s.toggles}>
          <Toggle checked={!!f.mixedOnly} onChange={(v) => set({ mixedOnly: v || undefined })} label="Mixed only (≥ 2 actions ≥ 5%)" />
          <Toggle checked={hideOff} onChange={(v) => set({ hideOff: v === hideOffDefault(node) ? undefined : v })} label="Hide off-path classes" />
          {hasFallback && (
            <span
              data-test="show-fallback"
              className={s.toggleWrap}
              onClick={(e) => { if (e.target === e.currentTarget) set({ showFallback: !f.showFallback || undefined }); }}
            >
              <Toggle checked={!!f.showFallback} onChange={(v) => set({ showFallback: v || undefined })} label="Show fallback rows" />
            </span>
          )}
        </div>
        {hasFallback && <p className={s.note}>Fallback rows have no solver strategy (uniform over legal actions). Impossible classes stay hidden.</p>}
      </section>

      {hasEv && (
        <section className={s.sec}>
          <div className={s.head}>
            <Toggle checked={!!f.closeBb} onChange={(v) => set({ closeBb: v ? 0.1 : null })} label="Only close (top-two EV gap)" />
            <span className={s.val}>{f.closeBb ? `< ${f.closeBb.toFixed(2)} bb` : 'Off'}</span>
          </div>
          {!!f.closeBb && (
            <Slider
              value={f.closeBb}
              min={0.01}
              max={0.5}
              step={0.01}
              marks={[{ value: 0.01, label: '0.01' }, { value: 0.1, label: '0.1' }, { value: 0.25, label: '0.25' }, { value: 0.5, label: '0.5 bb' }]}
              onChange={(v) => set({ closeBb: Math.min(0.5, Math.max(0.01, Math.round(v * 100) / 100)) })}
              ariaLabel="Close EV threshold (top-two action gap, bb)"
            />
          )}
        </section>
      )}

      {game !== 'badugi' && (
        <section className={s.sec}>
          <div className={s.head}><span>Key cards</span>{keyRes.status === 'loading' && <span className={s.hint} role="status">Counting…</span>}</div>
          <div className={s.ranks} role="group" aria-label="Key cards">
            {keyRankChoices(game).map((r) => (
              <button key={r} type="button" className={s.rank} aria-pressed={!!f.keyRanks?.includes(r)} onClick={() => set({ keyRanks: toggleIn(f.keyRanks, r) })}>
                {rankLabel(r - 2)}
              </button>
            ))}
          </div>
          {keyRes.status === 'error' && <p className={s.note}>{isPendingImpl(keyRes.error) ? 'Key cards need the hand table worker (not available in this build yet).' : keyRes.error}</p>}
        </section>
      )}

      {game !== 'badugi' && (
        <section className={s.sec}>
          <div className={s.head}>
            <span>Pattern</span>
            <Segmented
              size="sm"
              ariaLabel="Pattern mode"
              value={f.patternExclude ? 'x' : 'i'}
              onChange={(v) => set({ patternExclude: v === 'x' || undefined })}
              options={[{ value: 'i', label: 'Include' }, { value: 'x', label: 'Exclude' }]}
            />
          </div>
          <TextField
            value={patText}
            onChange={setPatText}
            onEnter={() => set({ pattern: patText.trim() || undefined })}
            placeholder={game === 'high' ? 'e.g. AKx, TT+' : 'e.g. 7532x, 86+'}
            mono
            error={patLive && !patLive.ok ? patLive.error : undefined}
            errorAt={patLive && !patLive.ok ? patLive.at : undefined}
            ariaLabel="Hand pattern"
          />
          <div className={s.row}>
            <span className={s.hint}>Enter applies · {space === 'post' ? 'matches made hands of each tier' : 'share of each class matching'}</span>
            {f.pattern && <button type="button" className={s.link} onClick={() => { setPatText(''); set({ pattern: undefined, patternExclude: undefined }); }}>Clear pattern</button>}
          </div>
          {f.pattern && pat && !pat.ok && <p className={s.note}>Pattern ignored: {pat.error}</p>}
          {matchRes.status === 'error' && <p className={s.note}>{isPendingImpl(matchRes.error) ? 'Pattern matching needs the hand table worker (not available in this build yet).' : matchRes.error}</p>}
        </section>
      )}

      <section className={s.sec}>
        <div className={s.head}><span>Bar scaling</span></div>
        <Segmented
          size="sm"
          ariaLabel="Bar scaling"
          value={f.scaling === 'full' ? 'full' : 'range'}
          onChange={(v) => set({ scaling: v === 'full' ? 'full' : undefined })}
          options={[{ value: 'range', label: 'Share of range' }, { value: 'full', label: 'Within class' }]}
        />
      </section>

      <section className={s.sec}>
        <div className={s.head}><span>Saved filters</span></div>
        {saved.length > 0 && (
          <div className={s.chips}>
            {saved.map((x) => (
              <Chip key={x.name} onClick={() => onChange(x.value)} onRemove={() => { const next = readSaved().filter((y) => !(y.game === game && y.name === x.name)); writeSaved(next); setSaved(next.filter((y) => y.game === game)); }}>{x.name}</Chip>
            ))}
          </div>
        )}
        <div className={s.row}>
          <TextField value={saveName} onChange={setSaveName} placeholder="Name this filter" ariaLabel="Saved filter name" onEnter={() => save()} />
          <Button size="sm" variant="secondary" disabled={!saveName.trim() || !isNarrowing(f)} disabledReason="Set a narrowing filter and a name first" onClick={() => save()}>Save</Button>
        </div>
      </section>

      <footer className={s.foot} data-test="filter-footer">
        <span>Passing filters</span>
        <b>{fmtPct(passing)}</b>
        <span className={s.hint}>of range · {classes} {classes === 1 ? 'class' : 'classes'}{(f.pattern || f.keyRanks?.length) && passReach != null ? ` · ≈ ${fmtCombos(passReach)} combos` : ''}</span>
        {active && passMix && (
          <span className={s.mixLine} data-test="filter-mix">
            mix of passing rows: {node.actions.map((a, i) => ({ a, p: passMix[i] ?? 0 })).filter((x) => x.p >= 0.005).map((x) => `${x.a.short} ${fmtPctSmart(x.p)}`).join(' ')}
          </span>
        )}
        {(f.keyRanks?.length || f.pattern) ? <EstimateTag kind="approx" detail="Card-level shares from the hand table" /> : null}
        <span className={s.grow} />
        <Button size="sm" variant="ghost" kbd="P" disabled={!isNarrowing(f) && f.hideOff == null && !f.showFallback && !f.scaling} onClick={() => onChange({})}>Clear</Button>
      </footer>
    </div>
  );

  function save() {
    const name = saveName.trim();
    if (!name || !isNarrowing(f)) return;
    const next = [...readSaved().filter((y) => !(y.game === game && y.name === name)), { name, game, value: f }];
    writeSaved(next);
    setSaved(next.filter((y) => y.game === game));
    setSaveName('');
  }
}

export { rankChar };
