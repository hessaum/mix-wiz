// Review › Hands (SPEC §2.10.1): filters (`f=`), the hands table (default sort EV loss desc), bulk Delete / Export,
// saved filters, density, columns, and the hand sidebar (`#/review/hands/<id>?step=`). Owner: WP6.
import { useMemo, useState } from 'react';
import type { DecisionRecord, HandRecord, Route, SessionRecord } from '@contracts';
import { usePrefs, useRouter, useToast, useHotkeys } from '@app';
import { Banner, Button, Chip, EmptyState, Modal, Popover, Segmented, Select, Skeleton, TextField } from '@ds';
import { FACING_LABEL, FAMILIES, FAMILY_SHORT, GAMES, fmtMinus, gameLabel, handLoss, isLineFilterError, parseLineFilter, seatLabels, statLabel } from '@domain';
import {
  DEFAULT_COLUMNS, HAND_COLUMNS, HandDetail, HandsTable, cardsAtDecision, copyText, downloadJson, fmtDay, rowShort, studyRouteOf, type TableSort,
} from '@kit/review';
import { useBreakpoint } from '@kit/nav';
import { formatHandFilter, formatSort, matchHand, parseHandFilter, parseSort, sizeIndex, sortHands, type HandFilter } from './handFilter.ts';
import { addToMistakesDeck, loadColumns, loadSavedFilters, storeColumns, storeSavedFilters, useSolutionHash, type SavedFilter } from './data.ts';
import s from './review.module.css';

interface Props {
  hands: HandRecord[];
  sessions: SessionRecord[];
  persistent: boolean;
  onStar(id: string, v: boolean): Promise<void>;
  onDelete(ids: string[]): Promise<void>;
}

const ANY = '';
/** Columns dropped while the hand sidebar shares the width (the sort column always stays). */
const SIDE_HIDDEN = ['solution', 'class', 'draws'];
const GRADE_OPTS = [
  { value: ANY, label: 'Any grade' }, { value: 'slip', label: 'Slip or worse' }, { value: 'miss', label: 'Miss or worse' }, { value: 'blunder', label: 'Blunder' },
];

export function HandsPage({ hands, sessions, persistent, onStar, onDelete }: Props) {
  const { route, navigate, href } = useRouter();
  const { prefs, set: setPrefs } = usePrefs();
  const toast = useToast();
  const bp = useBreakpoint();
  const xs = bp === 'xs';
  const params = route.area === 'review' ? route.params : {};
  const handId = route.area === 'review' && route.page === 'hand' ? route.handId : undefined;
  const { filter, errors, badLine } = useMemo(() => parseHandFilter(params.f), [params.f]);
  const sort = parseSort(params.sort);
  const step = Math.max(0, Number(params.step ?? 0) || 0);

  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [columns, setColumns] = useState<string[]>(() => loadColumns(DEFAULT_COLUMNS));
  const [saved, setSaved] = useState<SavedFilter[]>(() => loadSavedFilters());
  const [colsAnchor, setColsAnchor] = useState<HTMLButtonElement | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLButtonElement | null>(null);
  const [saveAnchor, setSaveAnchor] = useState<HTMLButtonElement | null>(null);
  const [saveName, setSaveName] = useState('');
  const [pop, setPop] = useState<'more' | 'save' | 'cols' | null>(null);
  // the Line field shows the URL's line term, also when it does not parse (with its error), so it can be fixed
  const urlLine = filter.line ?? badLine ?? '';
  const [lineText, setLineText] = useState(urlLine);
  const [syncedLine, setSyncedLine] = useState(urlLine);
  if (urlLine !== syncedLine) { setSyncedLine(urlLine); setLineText(urlLine); }
  const lineParse = lineText.trim() ? parseLineFilter(lineText) : null;
  const lineErr = lineParse && isLineFilterError(lineParse) ? lineParse : null;

  const sizes = useMemo(() => (filter.line ? sizeIndex(hands) : undefined), [hands, filter.line]);
  const shown = useMemo(() => sortHands(hands.filter((h) => matchHand(h, filter, sizes)), sort), [hands, filter, sort, sizes]);
  const selected = handId ? hands.find((h) => h.id === handId) ?? null : null;
  const selIdx = selected ? shown.findIndex((h) => h.id === selected.id) : -1;
  const currentHash = useSolutionHash(selected?.sol ?? null);
  const stale = !!(selected?.fileHash && currentHash && selected.fileHash !== currentHash);

  const go = (p: Record<string, string | undefined>, opts?: { replace?: boolean; handId?: string | null }) => {
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...params, ...p })) if (v != null && v !== '') next[k] = v;
    const id = opts?.handId === undefined ? handId : opts.handId ?? undefined;
    navigate({ area: 'review', page: id ? 'hand' : 'hands', ...(id ? { handId: id } : {}), params: next }, { replace: opts?.replace ?? true });
  };
  const setFilter = (patch: Partial<HandFilter>) => {
    const f = { ...filter, ...patch };
    if (badLine != null && !('line' in patch)) f.line = badLine;
    for (const k of Object.keys(patch) as (keyof HandFilter)[]) if (patch[k] === undefined || patch[k] === '' || patch[k] === false) delete f[k];
    go({ f: formatHandFilter(f) || undefined });
  };
  const open = (id: string, replace = false) => go({ step: undefined }, { handId: id, replace });
  const close = () => go({ step: undefined }, { handId: null, replace: false });
  const move = (d: 1 | -1) => {
    if (shown.length === 0) return;
    const i = selIdx < 0 ? (d > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, selIdx + d));
    open(shown[i].id, true);
  };
  const copyLink = async () => {
    if (!selected) return;
    const url = `${location.origin}${location.pathname}${href({ area: 'review', page: 'hand', handId: selected.id, params: {} })}`;
    const ok = await copyText(url);
    toast.show(ok ? { kind: 'success', title: 'Link copied', body: `#/review/hands/${selected.id}` } : { kind: 'error', title: 'Copy failed', body: 'The clipboard is not available here.' });
  };
  const curStep = selected ? Math.min(step, Math.max(0, selected.decisions.length - 1)) : 0;
  const stepBy = (d: 1 | -1) => {
    if (!selected) return;
    const n = Math.max(0, Math.min(selected.decisions.length - 1, curStep + d));
    if (n !== curStep) go({ step: n ? String(n) : undefined });
  };
  const study = (h: HandRecord, d: DecisionRecord) => navigate(studyRouteOf(h, d) as Route);
  const drill = (h: HandRecord, d: DecisionRecord) => {
    const added = addToMistakesDeck(h, d, cardsAtDecision(h, d));
    toast.show({ kind: added ? 'success' : 'info', title: added ? 'Added to the Mistakes deck' : 'Already in the Mistakes deck', action: { label: 'Open deck', run: () => navigate({ area: 'practice', page: 'drill', drillId: 'mistakes' }) } });
  };
  const exportHands = (ids: string[] | null) => {
    const list = ids ? hands.filter((h) => ids.includes(h.id)) : shown;
    const ss = new Set(list.map((h) => h.sessionId).filter(Boolean));
    downloadJson(`mixwiz-hands-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ version: 1, exportedAt: Date.now(), sessions: sessions.filter((x) => ss.has(x.id)), hands: list }, null, 1));
    toast.show({ kind: 'success', title: `Exported ${list.length} hand${list.length === 1 ? '' : 's'}` });
  };
  const doDelete = async (ids: string[]) => {
    await onDelete(ids);
    setChecked((c) => { const n = new Set(c); ids.forEach((x) => n.delete(x)); return n; });
    if (handId && ids.includes(handId)) close();
    toast.show({ kind: 'success', title: `Deleted ${ids.length} hand${ids.length === 1 ? '' : 's'}` });
  };

  useHotkeys('review', [
    { id: 'review.next', keys: 'j', label: 'Next hand', group: 'Review', run: () => move(1) },
    { id: 'review.prev', keys: 'k', label: 'Previous hand', group: 'Review', run: () => move(-1) },
    { id: 'review.expand', keys: 'l', label: 'Expand the hand sidebar', group: 'Review', run: () => setExpanded((x) => !x), enabled: () => !!selected },
    { id: 'review.copyLink', keys: 'y', label: 'Copy the hand link', group: 'Review', run: () => { void copyLink(); }, enabled: () => !!selected },
    { id: 'review.close', keys: 'Escape', label: 'Close the hand', group: 'Review', run: () => close(), enabled: () => !!selected },
    { id: 'review.star', keys: 'Shift+8', label: 'Star / unstar the hand (*)', group: 'Review', run: () => { if (selected) void onStar(selected.id, !selected.starred); }, enabled: () => !!selected },
    { id: 'review.stepNext', keys: 'ArrowRight', label: 'Next decision of the hand', group: 'Review', run: () => stepBy(1), enabled: () => !!selected },
    { id: 'review.stepPrev', keys: 'ArrowLeft', label: 'Previous decision of the hand', group: 'Review', run: () => stepBy(-1), enabled: () => !!selected },
    { id: 'review.study', keys: 's', label: 'Study this spot', group: 'Review', run: () => { const d = selected?.decisions[curStep]; if (selected && d) study(selected, d); }, enabled: () => !!selected?.decisions.length },
  ], [selected?.id, shown.length, curStep]);

  // ── option lists
  const sessionOpts = [{ value: ANY, label: 'All sessions' }, ...sessions.map((x) => ({ value: x.id, label: `${fmtDay(x.startedAt)} · ${x.drill.name} (${x.hands})` }))];
  const gamesIn = [...new Set(hands.map((h) => h.sol.game))];
  const gameOpts = [{ value: ANY, label: 'All games' }, ...GAMES.filter((g) => gamesIn.includes(g.slug)).map((g) => ({ value: g.slug as string, label: gameLabel(g.slug) }))];
  const famOpts = [{ value: ANY, label: 'All families' }, ...FAMILIES.filter((f) => hands.some((h) => h.sol.family === f)).map((f) => ({ value: f as string, label: FAMILY_SHORT[f] }))];
  const seatsIn = [...new Set(hands.flatMap((h) => [seatLabels(h.sol)[h.heroSeat]]).filter(Boolean))];
  const seatOpts = [{ value: ANY, label: 'Any seat' }, ...seatsIn.map((x) => ({ value: x, label: x }))];
  const classesIn = [...new Set(hands.map((h) => `${h.sol.game}|${h.heroClassStart}`).filter((x) => !x.endsWith('|')))];
  const classOpts = [{ value: ANY, label: 'Any class' }, ...classesIn.map((x) => { const [g, c] = x.split('|'); return { value: c, label: `${rowShort(g as HandRecord['sol']['game'], c)} · ${gameLabel(g as HandRecord['sol']['game'])}` }; })];
  const activeMore = (['family', 'seat', 'round', 'decision', 'cls', 'opp', 'loss', 'from', 'to', 'status', 'stat'] as (keyof HandFilter)[]).filter((k) => filter[k] != null).length;

  const toolbar = (
    <div className={s.filters} role="search" aria-label="Filter hands">
      {!xs && (
        <>
          <Select ariaLabel="Source" value={filter.source ?? ANY} onChange={(v) => setFilter({ source: (v || undefined) as HandFilter['source'] })}
            options={[{ value: ANY, label: 'All sources' }, { value: 'practice', label: 'Practice' }, { value: 'manual', label: 'Manual' }, { value: 'paste', label: 'Paste' }]} />
          <Select ariaLabel="Session" value={filter.session ?? ANY} onChange={(v) => setFilter({ session: v || undefined })} options={sessionOpts} />
          <Chip selected={!!filter.starred} glyph="★" onClick={() => setFilter({ starred: !filter.starred || undefined })}>Starred</Chip>
          <Select ariaLabel="Game" value={filter.game ?? ANY} onChange={(v) => setFilter({ game: (v || undefined) as HandFilter['game'] })} options={gameOpts} />
          <Select ariaLabel="Worst grade" value={filter.grade ?? ANY} onChange={(v) => setFilter({ grade: (v || undefined) as HandFilter['grade'] })} options={GRADE_OPTS} />
        </>
      )}
      <div className={s.lineField}>
        <TextField mono ariaLabel="Line filter" prefix="Line" value={lineText} placeholder="r2.5 c | d2 *" error={lineErr ? lineErr.error : undefined} errorAt={lineErr?.at}
          onChange={setLineText} onEnter={() => { if (!lineErr) setFilter({ line: lineText.trim() || undefined }); }} />
      </div>
      <button ref={setMoreAnchor} type="button" className={s.toolBtn} aria-expanded={pop === 'more'} onClick={() => setPop((p) => (p === 'more' ? null : 'more'))}>
        {xs ? 'Filters' : 'More'}{(xs ? activeCount(filter) : activeMore) > 0 && <span className={s.count}>{xs ? activeCount(filter) : activeMore}</span>} ▾
      </button>
      <button ref={setSaveAnchor} type="button" className={s.toolBtn} aria-expanded={pop === 'save'} onClick={() => setPop((p) => (p === 'save' ? null : 'save'))}>Saved ▾</button>
      {params.f && <Button size="sm" variant="ghost" icon="close" onClick={() => go({ f: undefined })}>Clear</Button>}
    </div>
  );
  // the active filters that have no field in the toolbar, as removable chips (a leak stat from "Show all n hands" …)
  const ROUND_LABEL: Record<string, string> = { pre: 'Pre-draw', draw1: 'First draw', bet1: 'After first draw', draw2: 'Second draw', bet2: 'After second draw', draw3: 'Third draw', bet3: 'After third draw' };
  const chips: { key: keyof HandFilter | 'range'; label: string; clear: Partial<HandFilter> }[] = [];
  if (filter.stat) {
    const [id, scope = 'all'] = filter.stat.split('/');
    chips.push({ key: 'stat', label: `Leak stat: ${statLabel(id, scope)}${scope !== 'all' ? ` (${FACING_LABEL[scope] ?? scope})` : ''}`, clear: { stat: undefined } });
  }
  if (filter.family) chips.push({ key: 'family', label: `Family: ${FAMILY_SHORT[filter.family]}`, clear: { family: undefined } });
  if (filter.seat) chips.push({ key: 'seat', label: `Seat: ${filter.seat}`, clear: { seat: undefined } });
  if (filter.round) chips.push({ key: 'round', label: ROUND_LABEL[filter.round] ?? filter.round, clear: { round: undefined } });
  if (filter.decision) chips.push({ key: 'decision', label: filter.decision === 'draw' ? 'Draw decisions' : 'Betting decisions', clear: { decision: undefined } });
  if (filter.cls) chips.push({ key: 'cls', label: `Class: ${filter.game ? rowShort(filter.game, filter.cls) : filter.cls}`, clear: { cls: undefined } });
  if (filter.opp != null) chips.push({ key: 'opp', label: filter.opp === 0 ? 'Opp pat' : `Opp D${filter.opp}`, clear: { opp: undefined } });
  if (filter.loss != null) chips.push({ key: 'loss', label: `EV loss ≥ ${filter.loss}bb`, clear: { loss: undefined } });
  if (filter.from || filter.to) chips.push({ key: 'range', label: filter.from && filter.to ? `${filter.from} – ${filter.to}` : filter.from ? `Since ${filter.from}` : `Until ${filter.to}`, clear: { from: undefined, to: undefined } });
  if (filter.status) chips.push({ key: 'status', label: filter.status === 'partial' ? 'Partially analyzed' : filter.status === 'analyzed' ? 'Analyzed' : 'Unsupported', clear: { status: undefined } });
  if (xs) {
    if (filter.source) chips.unshift({ key: 'source', label: `Source: ${filter.source}`, clear: { source: undefined } });
    if (filter.game) chips.unshift({ key: 'game', label: gameLabel(filter.game), clear: { game: undefined } });
    if (filter.grade) chips.unshift({ key: 'grade', label: GRADE_OPTS.find((g) => g.value === filter.grade)?.label ?? filter.grade, clear: { grade: undefined } });
  }
  const chipRow = chips.length > 0 && (
    <div className={s.activeChips} aria-label="Active filters">
      {chips.map((c) => <Chip key={c.key} selected onRemove={() => setFilter(c.clear)}>{c.label}</Chip>)}
    </div>
  );


  const empty = hands.length === 0;
  const tableEl = empty ? (
    <EmptyState icon="cards" title="No practiced hands yet" body="Hands you play in Practice, review in the Wizard or paste appear here with their grades."
      action={{ label: 'Start a quick drill', run: () => navigate({ area: 'practice', page: 'play', drill: 'preset:hu-draw-srp' }) }} />
  ) : (
    <HandsTable hands={shown} selected={handId} onSelect={(id) => open(id)} checked={checked} cards={xs} onStep={stepBy}
      onCheck={(ids, on) => setChecked((c) => { const n = new Set(c); ids.forEach((x) => (on ? n.add(x) : n.delete(x))); return n; })}
      onStar={(id, v) => { void onStar(id, v); }} sort={{ key: sort.key, dir: sort.dir }} onSort={(t: TableSort) => go({ sort: formatSort(parseSort(`${t.key}.${t.dir}`)) === 'evloss.desc' ? undefined : `${t.key}.${t.dir}` })}
      density={prefs.reviewDensity} columns={selected && !expanded && !xs ? columns.filter((k) => !SIDE_HIDDEN.includes(k) || k === sort.key) : columns}
      empty={<span>No hands match these filters. <Button size="sm" variant="ghost" onClick={() => go({ f: undefined })}>Clear filters</Button></span>} />
  );

  const checkedIds = [...checked].filter((id) => hands.some((h) => h.id === id));
  const totalOf = checkedIds.length > 0 ? hands.filter((h) => checked.has(h.id)) : shown;
  const total = totalOf.reduce((a, h) => a + (handLoss(h) ?? 0), 0);
  const detail = selected && (
    <HandDetail hand={selected} step={curStep} onStep={(n) => go({ step: n ? String(n) : undefined })}
      expanded={expanded || xs} stale={stale} position={selIdx >= 0 ? { index: selIdx, total: shown.length } : undefined}
      onExpand={() => setExpanded((x) => !x)} onClose={close} onStar={(v) => { void onStar(selected.id, v); }} onDelete={() => setConfirm([selected.id])}
      onCopyLink={() => { void copyLink(); }} onPrev={selIdx > 0 ? () => move(-1) : undefined} onNext={selIdx >= 0 && selIdx < shown.length - 1 ? () => move(1) : undefined}
      onStudy={(d) => study(selected, d)} onDrill={(d) => drill(selected, d)} />
  );

  return (
    <div className={s.handsPage}>
      {!persistent && <Banner kind="warn" title="History can't be saved in this browser; sessions stay in memory" />}
      {errors.length > 0 && <Banner kind="warn" title="Some filter terms were ignored" body={errors.join(' · ')} action={{ label: 'Clear filters', run: () => go({ f: undefined }) }} />}
      {handId && !selected && <Banner kind="warn" title="This hand is not in your history" body="It may have been deleted, or recorded in another browser." action={{ label: 'Close', run: close }} />}
      {(!xs || !selected) && hands.length > 0 && toolbar}
      {(!xs || !selected) && hands.length > 0 && chipRow}
      {(!xs || !selected) && !empty && (
        <div className={s.bulk}>
          <span className={s.bulkCount} aria-live="polite">
            {checkedIds.length > 0 ? `${checkedIds.length} selected` : `${shown.length} hand${shown.length === 1 ? '' : 's'}`}
            {totalOf.length > 0 && <span className={s.faint}> · EV loss {fmtMinus(total, 2)} bb</span>}
          </span>
          {checkedIds.length > 0 && (
            <>
              <Button size="sm" variant="danger" onClick={() => setConfirm(checkedIds)}>Delete</Button>
              <Button size="sm" variant="secondary" onClick={() => exportHands(checkedIds)}>Export</Button>
              <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>Clear selection</Button>
            </>
          )}
          <span className={s.spacer} />
          {!xs && (
            <>
              <span className={s.lbl}>Density</span>
              <Segmented size="sm" ariaLabel="Row density" value={prefs.reviewDensity} onChange={(v) => setPrefs({ reviewDensity: v })}
                options={[{ value: 'S', label: 'S' }, { value: 'M', label: 'M' }, { value: 'L', label: 'L' }]} />
              <button ref={setColsAnchor} type="button" className={s.toolBtn} aria-expanded={pop === 'cols'} onClick={() => setPop((p) => (p === 'cols' ? null : 'cols'))}>Cols <span className={s.count}>{columns.length}</span> ▾</button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => exportHands(null)}>Export JSON</Button>
        </div>
      )}
      <div className={s.split} data-detail={selected ? (expanded || xs ? 'full' : 'side') : undefined}>
        {(!selected || (!expanded && !xs)) && <div className={s.tableCol}>{tableEl}</div>}
        {detail && <aside className={s.detailCol} aria-label="Hand">{detail}</aside>}
      </div>

      <Popover anchor={moreAnchor} open={pop === 'more'} onClose={() => setPop(null)} placement="bottom-start">
        <div className={s.more}>
          {xs && (
            <>
              <Select ariaLabel="Source" value={filter.source ?? ANY} onChange={(v) => setFilter({ source: (v || undefined) as HandFilter['source'] })}
                options={[{ value: ANY, label: 'All sources' }, { value: 'practice', label: 'Practice' }, { value: 'manual', label: 'Manual' }, { value: 'paste', label: 'Paste' }]} />
              <Select ariaLabel="Session" value={filter.session ?? ANY} onChange={(v) => setFilter({ session: v || undefined })} options={sessionOpts} />
              <Chip selected={!!filter.starred} glyph="★" onClick={() => setFilter({ starred: !filter.starred || undefined })}>Starred</Chip>
              <Select ariaLabel="Game" value={filter.game ?? ANY} onChange={(v) => setFilter({ game: (v || undefined) as HandFilter['game'] })} options={gameOpts} />
              <Select ariaLabel="Worst grade" value={filter.grade ?? ANY} onChange={(v) => setFilter({ grade: (v || undefined) as HandFilter['grade'] })} options={GRADE_OPTS} />
            </>
          )}
          <Select ariaLabel="Family" value={filter.family ?? ANY} onChange={(v) => setFilter({ family: (v || undefined) as HandFilter['family'] })} options={famOpts} />
          <Select ariaLabel="Seat" value={filter.seat ?? ANY} onChange={(v) => setFilter({ seat: v || undefined })} options={seatOpts} />
          <Select ariaLabel="Round" value={filter.round ?? ANY} onChange={(v) => setFilter({ round: (v || undefined) as HandFilter['round'] })}
            options={[{ value: ANY, label: 'Any round' }, { value: 'pre', label: 'Pre-draw' }, { value: 'draw1', label: 'First draw' }, { value: 'bet1', label: 'After first draw' }, { value: 'draw2', label: 'Second draw' }, { value: 'bet2', label: 'After second draw' }, { value: 'draw3', label: 'Third draw' }, { value: 'bet3', label: 'After third draw' }]} />
          <Select ariaLabel="Decision" value={filter.decision ?? ANY} onChange={(v) => setFilter({ decision: (v || undefined) as HandFilter['decision'] })}
            options={[{ value: ANY, label: 'Any decision' }, { value: 'draw', label: 'Draw decisions' }, { value: 'bet', label: 'Betting decisions' }]} />
          <Select ariaLabel="Class" value={filter.cls ?? ANY} onChange={(v) => setFilter({ cls: v || undefined })} options={classOpts} />
          <Select ariaLabel="Opponent draw" value={filter.opp != null ? String(filter.opp) : ANY} onChange={(v) => setFilter({ opp: v === '' ? undefined : (Number(v) as 0 | 1 | 2 | 3) })}
            options={[{ value: ANY, label: 'Any opp draw' }, { value: '0', label: 'Opp pat' }, { value: '1', label: 'Opp D1' }, { value: '2', label: 'Opp D2' }, { value: '3', label: 'Opp D3' }]} />
          <Select ariaLabel="EV loss" value={filter.loss != null ? String(filter.loss) : ANY} onChange={(v) => setFilter({ loss: v === '' ? undefined : Number(v) })}
            options={[{ value: ANY, label: 'Any EV loss' }, { value: '0.1', label: 'EV loss ≥ 0.1bb' }, { value: '0.5', label: 'EV loss ≥ 0.5bb' }, { value: '1', label: 'EV loss ≥ 1bb' }]} />
          <Select ariaLabel="Date" value={filter.from ?? ANY} onChange={(v) => setFilter({ from: v || undefined, to: undefined })}
            options={[{ value: ANY, label: 'Any date' }, ...[...new Set(hands.map((h) => dayKey(h.at)))].sort().reverse().map((d) => ({ value: d, label: `Since ${d}` }))]} />
          <Select ariaLabel="Status" value={filter.status ?? ANY} onChange={(v) => setFilter({ status: (v || undefined) as HandFilter['status'] })}
            options={[{ value: ANY, label: 'Any status' }, { value: 'analyzed', label: 'Analyzed' }, { value: 'partial', label: 'Partially analyzed' }, { value: 'unsupported', label: 'Unsupported' }]} />
          <p className={s.filterText}><span className={s.lbl}>Filter</span> <code>{formatHandFilter(filter) || '—'}</code></p>
        </div>
      </Popover>

      <Popover anchor={saveAnchor} open={pop === 'save'} onClose={() => setPop(null)} placement="bottom-start">
        <div className={s.more}>
          {saved.length === 0 && <p className={s.faint}>No saved filters yet.</p>}
          {saved.map((x) => (
            <div key={x.name} className={s.savedRow}>
              <Button size="sm" variant="ghost" onClick={() => { go({ f: x.f || undefined }); setPop(null); }}>{x.name}</Button>
              <code className={s.savedF}>{x.f || 'all hands'}</code>
              <button type="button" className={s.x} aria-label={`Delete saved filter ${x.name}`} onClick={() => { const n = saved.filter((y) => y.name !== x.name); setSaved(n); storeSavedFilters(n); }}>×</button>
            </div>
          ))}
          <div className={s.saveNew}>
            <TextField ariaLabel="Name of the saved filter" value={saveName} onChange={setSaveName} placeholder="Name this filter"
              onEnter={() => saveCurrent()} />
            <Button size="sm" variant="secondary" disabled={!saveName.trim()} disabledReason="Name the filter first" onClick={() => saveCurrent()}>Save</Button>
          </div>
        </div>
      </Popover>

      <Popover anchor={colsAnchor} open={pop === 'cols'} onClose={() => setPop(null)} placement="bottom">
        <fieldset className={s.cols}>
          <legend className={s.lbl}>Columns</legend>
          {HAND_COLUMNS.map((c) => (
            <label key={c.key} className={s.colOpt}>
              <input type="checkbox" checked={columns.includes(c.key)} onChange={(e) => {
                const n = e.target.checked ? HAND_COLUMNS.map((x) => x.key).filter((k) => k === c.key || columns.includes(k)) : columns.filter((k) => k !== c.key);
                setColumns(n);
                storeColumns(n);
              }} />
              {c.label}
            </label>
          ))}
          <Button size="sm" variant="ghost" onClick={() => { setColumns([...DEFAULT_COLUMNS]); storeColumns(DEFAULT_COLUMNS); }}>Reset</Button>
        </fieldset>
      </Popover>

      <Modal open={!!confirm} title={confirm && confirm.length > 1 ? `Delete ${confirm.length} hands?` : 'Delete this hand?'} size="sm" onClose={() => setConfirm(null)}
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" onClick={() => { const ids = confirm ?? []; setConfirm(null); void doDelete(ids); }}>Delete</Button></>}>
        <p>Deleted hands leave Review, the leak report and the session statistics. This cannot be undone.</p>
      </Modal>
    </div>
  );

  function saveCurrent() {
    const name = saveName.trim();
    if (!name) return;
    const n = [...saved.filter((x) => x.name !== name), { name, f: params.f ?? '' }];
    setSaved(n);
    const ok = storeSavedFilters(n);
    setSaveName('');
    toast.show(ok ? { kind: 'success', title: `Saved filter "${name}"` } : { kind: 'warn', title: 'Saved for this visit only', body: 'This browser does not allow local storage.' });
  }
}

function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function activeCount(f: HandFilter): number {
  return (Object.keys(f) as (keyof HandFilter)[]).filter((k) => k !== 'line' && f[k] != null).length;
}

export function HandsSkeleton() {
  return <div className={s.handsPage}><Skeleton shape="line" width="60%" /><Skeleton shape="table" rows={12} cols={10} /></div>;
}
