// Drill builder `#/practice/drills/new` and `#/practice/drills/<id>/edit` (SPEC §2.9.2): a modal on desktop and a full
// page at xs, tabs Game · Situation · Hands · Modes · Display. A live counter under the tabs reads "Matches: 1,836
// eligible nodes · ≈ 12.4% of dealt hands" and blocks Save / Play with the reason when nothing is eligible; the
// grading badge updates live; options that cannot apply are disabled with a reason.
import { useEffect, useMemo, useState } from 'react';
import type { Drill, Family, Fmt, GameSlug, Route, Street } from '@contracts';
import { useCatalog, useMemory, useRouter, useToast } from '@app';
import { decodeDrill, getDrill, mistakesSpots, newDrillId, normalizeDrill, saveDrill, validateDrill } from '@data';
import { countHandDsl, FULL_DEPTHS, GAMES, familySupports, gameLabel, parseHandDsl, seatLabels } from '@domain';
import { Banner, Button, Chip, FreqBar, Modal, Segmented, Tabs, TextField, Toggle } from '@ds';
import { useSavedRanges } from '@kit/lab';
import { presetDrill } from './presets.ts';
import { loadEngineEnv } from './engine/services.ts';
import { estimateAcceptance, linePath, lineUnreachableReason, scanEligible, type ScanResult } from './engine/sim.ts';
import { solOf } from './engine/session.ts';
import { SAVED_RANGE_PREFIX } from './engine/hand.ts';
import type { EngineEnv } from './engine/types.ts';
import { gradingBadge, streetText } from './shared.ts';
import s from './practice.module.css';

type Tab = 'game' | 'situation' | 'hands' | 'modes' | 'display';
const TABS: { value: Tab; label: string }[] = [
  { value: 'game', label: 'Game' }, { value: 'situation', label: 'Situation' }, { value: 'hands', label: 'Hands' }, { value: 'modes', label: 'Modes' }, { value: 'display', label: 'Display' },
];
const FAMILIES: { value: Family; label: string }[] = [{ value: 'hu', label: 'HU NL' }, { value: 'mw', label: 'Multiway' }, { value: 'rc', label: 'Real-card' }, { value: 'td', label: 'Triple Draw' }];
const STREETS: Record<Family, Street[]> = { hu: ['pre', 'draw1', 'bet1'], rc: ['pre', 'draw1'], mw: ['pre'], td: ['pre', 'draw1', 'bet1', 'bet2', 'bet3'] };
const HANDS_PER: (number | null)[] = [10, 25, 50, 100, null];

function useXs(): boolean {
  const q = '(max-width: 599px)';
  const [xs, setXs] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setXs(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return xs;
}

interface Live { status: 'idle' | 'loading' | 'ok' | 'error'; scan?: ScanResult; acc?: number; potTypes?: string[]; error?: string; env?: EngineEnv; unreachable?: string | null }

export default function Builder() {
  const { route, navigate } = useRouter();
  const { memory } = useMemory();
  const toast = useToast();
  const r = route as Extract<Route, { area: 'practice' }>;
  const editing = r.page === 'drill-edit' ? getDrill(r.drillId ?? '') : null;
  const [draft, setDraft] = useState<Drill>(() => {
    if (editing) return editing;
    const fromUrl = r.drill ? decodeDrill(r.drill) : null;
    const base = (fromUrl && normalizeDrill(fromUrl)) ?? presetDrill('hu-draw-srp', memory.game);
    const now = Date.now();
    return { ...(base as Drill), id: newDrillId('drill'), name: fromUrl ? (base as Drill).name : 'New drill', builtIn: undefined, tags: [], createdAt: now, updatedAt: now };
  });
  const [tab, setTab] = useState<Tab>('game');
  const [liveSt, setLive] = useState<(Live & { key: string }) | null>(null);
  const xs = useXs();
  const catalog = useCatalog(['hu', 'mw', 'rc', 'td']);
  const fam = draft.sol.family;
  const game = draft.sol.game;
  // Hands › range filter: `$saved:<id>` names a Lab library range (resolved live, like the engine does at deal time)
  const savedRanges = useSavedRanges();
  const rangeSrc = useMemo((): { text: string | null; name: string | null; error: string | null } => {
    const raw = draft.hands.range?.trim();
    if (!raw) return { text: null, name: null, error: null };
    if (!raw.startsWith(SAVED_RANGE_PREFIX)) return { text: raw, name: null, error: null };
    const id = raw.slice(SAVED_RANGE_PREFIX.length).trim();
    const r = savedRanges.find((x) => x.id === id);
    if (!r) return { text: null, name: null, error: `No saved Lab range "${id}" in the library: pick it again in Lab or paste the range text` };
    if (r.game !== game) return { text: null, name: r.name, error: `Saved range "${r.name}" is a ${gameLabel(r.game)} range; this drill plays ${gameLabel(game)}` };
    const text = r.text.trim();
    if (!text || text.startsWith(SAVED_RANGE_PREFIX)) return { text: null, name: r.name, error: `Saved range "${r.name}" has no range text` };
    return { text, name: r.name, error: null };
  }, [draft.hands.range, savedRanges, game]);

  const upd = (p: Partial<Drill>) => setDraft((d) => ({ ...d, ...p }));
  const updSol = (p: Partial<Drill['sol']>) => setDraft((d) => ({ ...d, sol: { ...d.sol, ...p } }));
  const updMode = (p: Partial<Drill['mode']>) => setDraft((d) => ({ ...d, mode: { ...d.mode, ...p } }));
  const updHands = (p: Partial<Drill['hands']>) => setDraft((d) => ({ ...d, hands: { ...d.hands, ...p } }));
  const updDisplay = (p: Partial<Drill['display']>) => setDraft((d) => ({ ...d, display: { ...d.display, ...p } }));

  // catalog-derived options
  const fmts: Fmt[] = catalog.loaded(fam) ? catalog.fmts(fam, game, draft.sol.seats) : ['cash', 'mtt'];
  const depthOpts = useMemo(() => {
    if (catalog.loaded(fam)) {
      const ds = catalog.depths(fam, game, draft.sol.fmt, draft.sol.seats);
      if (fam === 'hu' && draft.sol.src === 'full') return ds.filter((d) => catalog.has({ family: 'hu', game, fmt: draft.sol.fmt, depth: d, src: 'full' }));
      return ds;
    }
    return fam === 'hu' && draft.sol.src === 'full' ? [...FULL_DEPTHS[draft.sol.fmt]] : [100];
  }, [catalog, fam, game, draft.sol.fmt, draft.sol.seats, draft.sol.src]);
  const seatOpts = fam === 'mw' ? (catalog.loaded('mw') ? catalog.seats(game) : [6]) : [];
  const heroLabels = seatLabels({ family: fam, seats: draft.sol.seats });

  // live counter (debounced)
  const key = JSON.stringify({ sol: draft.sol, start: draft.start, hero: draft.hero, hands: draft.hands, vf: draft.villainFilter });
  useEffect(() => {
    if (draft.start.kind === 'spots') return;
    let alive = true;
    const t = window.setTimeout(() => {
      loadEngineEnv(solOf(draft, draft.sol.depths[0] ?? 100)).then((env) => {
        if (!alive) return;
        const scan = scanEligible(env, draft);
        const noPt = draft.start.kind === 'street' ? { ...draft, start: { kind: 'street' as const, street: draft.start.street } } : draft;
        const potTypes = scanEligible(env, noPt).potTypes.sort();
        const acc = scan.eligible > 0 ? estimateAcceptance(env, draft, 600, 7) : 0;
        // a line start behind an action played at 0% (or off-path) never deals: say so instead of a silent empty drill
        const path = draft.start.kind === 'line' ? linePath(env, draft.start.tokens) : null;
        const unreachable = path ? lineUnreachableReason(env, path) : null;
        setLive({ key, status: 'ok', scan, acc, potTypes, env, unreachable });
      }, (e: unknown) => { if (alive) setLive({ key, status: 'error', error: e instanceof Error ? e.message : String(e) }); });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const live: Live = draft.start.kind === 'spots' ? { status: 'ok', env: liveSt?.env } : liveSt?.key === key ? liveSt : { status: 'loading', env: liveSt?.env, potTypes: liveSt?.potTypes };

  // validation
  const reasons = validateDrill(draft, catalog);
  let blockReason: string | null = reasons[0] ?? null;
  if (!blockReason && draft.start.kind === 'line' && live.status === 'ok' && live.unreachable) {
    blockReason = draft.sol.depths.length > 1 ? `At ${draft.sol.depths[0]}bb: ${live.unreachable}` : live.unreachable;
  }
  if (!blockReason && live.status === 'ok' && live.scan && live.scan.eligible === 0) {
    const st = draft.start.kind === 'street' ? `${streetText(fam, draft.start.street)} ` : '';
    const pots = draft.start.kind === 'street' && draft.start.potTypes?.length ? ` in ${draft.start.potTypes.join(', ')}` : '';
    blockReason = live.scan.offPathSkipped > 0
      ? `No eligible nodes: every ${draft.hero.seats.join('/') || 'hero'} ${st}node${pots} is off-path`
      : `No eligible nodes: no ${draft.hero.seats.join('/') || 'hero'} ${st}decision${pots} matches`;
  }
  if (!blockReason && draft.start.kind === 'spots' && draft.start.spots.length === 0) blockReason = 'The spot list is empty';
  if (!blockReason && rangeSrc.error) blockReason = rangeSrc.error;
  if (!blockReason && draft.start.kind === 'line' && live.env && !linePath(live.env, draft.start.tokens)) blockReason = 'The line does not resolve in this solution';
  const badge = gradingBadge(draft);
  // hero seats the start condition never reaches (the engine skips them at deal time; say so here)
  const deadSeats = live.status === 'ok' && live.scan && draft.start.kind === 'street' && live.scan.eligible > 0
    ? draft.hero.seats.filter((l) => (live.scan?.bySeat[l] ?? 0) === 0) : [];

  const save = (play: boolean) => {
    if (blockReason) return;
    const d = { ...draft, updatedAt: Date.now() };
    saveDrill(d);
    toast.show({ kind: 'success', title: `Saved ${d.name}` });
    navigate(play ? { area: 'practice', page: 'play', drill: d.id } : { area: 'practice', page: 'drill', drillId: d.id });
  };
  const close = () => navigate(editing ? { area: 'practice', page: 'drill', drillId: editing.id } : { area: 'practice', page: 'home' });

  // ── family / game changes keep the drill consistent ──
  const setFamily = (f: Family) => {
    const g = familySupports(f, game) ? game : 'deuce';
    const labels = seatLabels({ family: f, seats: f === 'mw' ? 6 : undefined });
    setDraft((d) => ({
      ...d,
      sol: { family: f, game: g, fmt: 'cash', depths: [100], ...(f === 'hu' ? { src: 'full' as const } : {}), ...(f === 'mw' ? { seats: 6 } : {}) },
      start: d.start.kind === 'street' && !STREETS[f].includes(d.start.street) ? { kind: 'street', street: STREETS[f][0] } : d.start.kind === 'street' ? { kind: 'street', street: d.start.street } : d.start,
      hero: { seats: f === 'mw' ? labels.slice(0, -1) : labels, alternate: f === 'hu' || f === 'td' },
    }));
  };

  const situation = (
    <div className={s.form}>
      <Field label="Start">
        <Segmented ariaLabel="Start" value={draft.start.kind} onChange={(k) => {
          if (k === 'root') upd({ start: { kind: 'root' } });
          else if (k === 'line') upd({ start: { kind: 'line', tokens: [] } });
          else if (k === 'street') upd({ start: { kind: 'street', street: STREETS[fam][0] } });
          else upd({ start: { kind: 'spots', spots: mistakesSpots() } });
        }} options={[{ value: 'root', label: 'Hand start' }, { value: 'line', label: 'Specific line' }, { value: 'street', label: 'Street' }, { value: 'spots', label: 'Spot list' }]} />
      </Field>
      {draft.start.kind === 'line' && (
        <Field label="Line" hint="Tokens as in Study (e.g. r2.5 c d1)">
          <TextField ariaLabel="Line tokens" mono value={draft.start.tokens.join(' ')} onChange={(v) => upd({ start: { kind: 'line', tokens: v.split(/\s+/).filter(Boolean) } })}
            error={live.env && draft.start.tokens.length && !linePath(live.env, draft.start.tokens) ? 'Does not resolve in this solution' : undefined} />
        </Field>
      )}
      {draft.start.kind === 'street' && (() => {
        const st = draft.start;
        const pts = live.potTypes ?? [];
        const postDraw = st.street !== 'pre' && st.street !== 'draw1';
        return (
          <>
            <Field label="Street">
              <Segmented ariaLabel="Street" value={st.street} onChange={(v) => upd({ start: { ...st, street: v as Street, oppDraw: v === 'pre' || v === 'draw1' ? undefined : st.oppDraw } })}
                options={STREETS[fam].map((x) => ({ value: x, label: streetText(fam, x) }))} />
            </Field>
            <Field label="Pot types" hint={pts.length ? 'From the solution scan; none selected = all' : st.street === 'pre' && fam !== 'mw' ? 'Pot types start after the first betting round' : 'Scanning…'}>
              <div className={s.chips}>{pts.map((p) => (
                <Chip key={p} selected={st.potTypes?.includes(p)} onClick={() => {
                  const cur = st.potTypes ?? [];
                  const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
                  upd({ start: { ...st, potTypes: next.length ? next : undefined } });
                }}>{p}</Chip>
              ))}</div>
            </Field>
            {(fam === 'hu' || fam === 'td' || fam === 'rc') && (
              <Field label="Opponent draw">
                <div className={s.chips}>{([0, 1, 2, 3] as const).map((k) => (
                  <Chip key={k} disabled={!postDraw} disabledReason="Only after the opponent has drawn (post-draw streets)" selected={st.oppDraw?.includes(k)} onClick={() => {
                    const cur = st.oppDraw ?? [];
                    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
                    upd({ start: { ...st, oppDraw: next.length ? next : undefined } });
                  }}>{k === 0 ? 'Stood pat' : `Drew ${k}`}</Chip>
                ))}</div>
              </Field>
            )}
          </>
        );
      })()}
      {draft.start.kind === 'spots' && (
        <Field label="Spots" hint="Mistakes deck spots, or spots added with + Drill this">
          <div className={s.chips}>
            <span className={s.mono}>{draft.start.spots.length}</span> spots
            <Button size="sm" onClick={() => upd({ start: { kind: 'spots', spots: mistakesSpots() } })}>Use the Mistakes deck</Button>
            <Button size="sm" onClick={() => upd({ start: { kind: 'spots', spots: [] } })}>Clear</Button>
          </div>
        </Field>
      )}
      {(fam === 'hu' || fam === 'td') && (
        <Field label="Villain deal filter" hint={live.acc != null && draft.villainFilter?.drawCounts?.length ? `Expected acceptance ${(live.acc * 100).toFixed(1)}%` : 'Opponent draw counts allowed before your decision'}>
          <div className={s.chips}>{([0, 1, 2, 3] as const).map((k) => (
            <Chip key={k} selected={draft.villainFilter?.drawCounts?.includes(k)} onClick={() => {
              const cur = draft.villainFilter?.drawCounts ?? [];
              const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
              upd({ villainFilter: next.length ? { drawCounts: next } : undefined });
            }}>{k === 0 ? 'Opponent stands pat' : `Opponent draws ${k}`}</Chip>
          ))}</div>
        </Field>
      )}
    </div>
  );

  // hands tab
  const liveEnv = live.env;
  const preRows = useMemo(() => liveEnv?.adapter.rowsFor('pre') ?? [], [liveEnv]);
  const priors = useMemo(() => liveEnv?.adapter.priors() ?? null, [liveEnv]);
  const priorSum = priors ? priors.reduce((a, b) => a + b, 0) : 0;
  const dsl = useMemo(() => {
    if (rangeSrc.error) return { ok: false as const, error: rangeSrc.error, at: undefined };
    const text = rangeSrc.text;
    if (!text) return null;
    const from = rangeSrc.name != null ? `Saved range "${rangeSrc.name}" · ` : '';
    const p = parseHandDsl(text, game, { classes: preRows.map((x) => ({ slug: x.key, label: x.label, short: x.short })) });
    // a saved range's error offset points into the saved text, not into the field: no caret then
    if (!p.ok) return { ok: false as const, error: `${from}${p.error}`, at: rangeSrc.name != null ? undefined : p.at };
    try {
      const c = countHandDsl(p.ast, game, { classShares: priors && priorSum ? priors.map((x) => x / priorSum) : undefined });
      return { ok: true as const, text: `${from}${Math.round(c.combos).toLocaleString('en')} combos · ${(c.share * 100).toFixed(1)}% of hands${c.exact ? '' : ' (approx.)'}` };
    } catch { return { ok: true as const, text: `${from}parsed` }; }
  }, [rangeSrc, game, preRows, priors, priorSum]);

  const hands = (
    <div className={s.form}>
      <Field label="Classes" hint="None selected = all classes">
        <div className={s.classChips}>
          {preRows.length === 0 && <span className={s.dim}>{live.status === 'error' ? 'Solution not loaded' : 'Loading classes…'}</span>}
          {preRows.map((row, i) => {
            const on = draft.hands.classes.includes(row.key);
            const share = priors && priorSum ? priors[i] / priorSum : null;
            return (
              <button key={row.key} type="button" className={s.classChip} aria-pressed={on} onClick={() => updHands({ classes: on ? draft.hands.classes.filter((k) => k !== row.key) : [...draft.hands.classes, row.key] })}>
                <span>{row.label}</span>
                {share != null && <span className={s.priorBar} aria-hidden><span style={{ width: `${Math.min(100, share * 400)}%` }} /></span>}
                {share != null && <span className={s.dim}>{(share * 100).toFixed(1)}%</span>}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="Range filter" hint={dsl ? (dsl.ok ? dsl.text : undefined) : 'Hand DSL, e.g. #pat8,#draw1_7'}>
        <TextField ariaLabel="Range filter" mono value={draft.hands.range ?? ''} onChange={(v) => updHands({ range: v || undefined })} placeholder="#pat8, 8-6-x" error={dsl && !dsl.ok ? dsl.error : undefined} errorAt={dsl && !dsl.ok ? dsl.at : undefined} />
      </Field>
      <Field label="Only close" hint={badge.kind === 'freq' ? 'Frequency families: max σ < 90%' : `EV gap < ${draft.hands.closeBb} bb`}>
        <div className={s.chips}>
          <Toggle label="Only close decisions" checked={draft.hands.closeOnly} onChange={(v) => updHands({ closeOnly: v })} />
          <Segmented ariaLabel="Close threshold" size="sm" value={String(draft.hands.closeBb)} onChange={(v) => updHands({ closeBb: Number(v) })}
            options={['0.02', '0.05', '0.1', '0.25'].map((x) => ({ value: x, label: `${x} bb`, disabled: !draft.hands.closeOnly || badge.kind === 'freq', reason: badge.kind === 'freq' ? 'No EV in frequency-graded solutions' : 'Turn on Only close' }))} />
        </div>
      </Field>
      <Field label="Only mixed"><Toggle label="Only mixed strategies (two actions ≥ 3.5%)" checked={draft.hands.mixedOnly} onChange={(v) => updHands({ mixedOnly: v })} /></Field>
      <Field label="Trim by class order" hint="Drop the strongest / weakest rows">
        <div className={s.chips}>
          <Segmented ariaLabel="Trim top" size="sm" value={String(draft.hands.trimTop)} onChange={(v) => updHands({ trimTop: Number(v) })} options={['0', '1', '2', '3'].map((x) => ({ value: x, label: `top ${x}` }))} />
          <Segmented ariaLabel="Trim bottom" size="sm" value={String(draft.hands.trimBottom)} onChange={(v) => updHands({ trimBottom: Number(v) })} options={['0', '1', '2', '3'].map((x) => ({ value: x, label: `bottom ${x}` }))} />
        </div>
      </Field>
      <Field label="Show class label"><Toggle label="Show your class on the table" checked={draft.hands.showClassLabel} onChange={(v) => updHands({ showClassLabel: v })} /></Field>
    </div>
  );

  const game_ = (
    <div className={s.form}>
      <Field label="Name"><TextField ariaLabel="Drill name" value={draft.name} onChange={(v) => upd({ name: v })} /></Field>
      <Field label="Tags" hint="Comma-separated"><TextField ariaLabel="Tags" value={draft.tags.join(', ')} onChange={(v) => upd({ tags: v.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>
      <Field label="Family"><Segmented ariaLabel="Family" value={fam} onChange={(v) => setFamily(v as Family)} options={FAMILIES.map((f) => ({ ...f, disabled: !familySupports(f.value, game) && !GAMES.some((g) => familySupports(f.value, g.slug)), reason: 'Not shipped' }))} /></Field>
      <Field label="Game">
        <div className={s.chips}>{GAMES.map((g) => (
          <Chip key={g.slug} selected={game === g.slug} disabled={!familySupports(fam, g.slug)} disabledReason={`${g.label} has no ${FAMILIES.find((f) => f.value === fam)?.label} solution`} onClick={() => updSol({ game: g.slug as GameSlug })}>{g.label}</Chip>
        ))}</div>
      </Field>
      <Field label="Format">
        <Segmented ariaLabel="Format" value={draft.sol.fmt} onChange={(v) => updSol({ fmt: v as Fmt, depths: [v === 'mtt' ? 50 : 100] })}
          options={(['cash', 'mtt'] as Fmt[]).map((f) => ({ value: f, label: f === 'cash' ? 'Cash' : 'MTT', disabled: !fmts.includes(f), reason: `No ${f} solution for ${gameLabel(game)}` }))} />
      </Field>
      <Field label="Depths" hint={[draft.sol.depths.length > 1 ? 'Several depths: one picked at random per hand' : null, fam === 'td' ? 'Cash 25–200bb share one strategy; MTT 20–100bb share one; MTT 10bb differs.' : null].filter(Boolean).join(' · ') || undefined}>
        <div className={s.chips}>{depthOpts.map((dp) => {
          const on = draft.sol.depths.includes(dp);
          return <Chip key={dp} selected={on} onClick={() => updSol({ depths: on ? (draft.sol.depths.length > 1 ? draft.sol.depths.filter((x) => x !== dp) : draft.sol.depths) : [...draft.sol.depths, dp].sort((a, b) => a - b) })}>{dp}bb</Chip>;
        })}{depthOpts.length === 0 && <span className={s.dim}>No depths for this format</span>}</div>
      </Field>
      {fam === 'mw' && (
        <Field label="Seats"><Segmented ariaLabel="Seats" value={String(draft.sol.seats ?? 6)} onChange={(v) => updSol({ seats: Number(v) })} options={(seatOpts.length ? seatOpts : [6]).map((n) => ({ value: String(n), label: `${n}-max` }))} /></Field>
      )}
      {fam === 'hu' && (
        <Field label="Source">
          <Segmented ariaLabel="Source" value={draft.sol.src ?? 'full'} onChange={(v) => updSol({ src: v as 'full' | 'pre' })}
            options={[{ value: 'full', label: 'Full (EV-graded)' }, { value: 'pre', label: 'Pre (frequency-graded)' }]} />
        </Field>
      )}
      <Field label="Hero seats" hint={deadSeats.length ? `${deadSeats.join(', ')}: no eligible ${draft.start.kind === 'street' ? `${streetText(fam, draft.start.street)} ` : ''}decision for this seat, so its hands are dealt to the other seat${heroLabels.length > 2 ? 's' : ''}` : undefined}>
        <div className={s.chips}>{heroLabels.map((l) => {
          const on = draft.hero.seats.includes(l);
          return <Chip key={l} selected={on} onClick={() => upd({ hero: { ...draft.hero, seats: on ? draft.hero.seats.filter((x) => x !== l) : [...draft.hero.seats, l] } })}>{l}</Chip>;
        })}</div>
      </Field>
      <Field label="Alternate seats"><Toggle label="Hero alternates seats each hand" checked={draft.hero.alternate} onChange={(v) => upd({ hero: { ...draft.hero, alternate: v } })} /></Field>
    </div>
  );

  const modes = (
    <div className={s.form}>
      <Field label="Mode"><Segmented ariaLabel="Mode" value={draft.mode.game} onChange={(v) => updMode({ game: v as Drill['mode']['game'] })} options={[{ value: 'spot', label: 'Spot' }, { value: 'street', label: 'Street' }, { value: 'full', label: 'Full hand', disabled: draft.start.kind === 'spots', reason: 'Spot lists play one decision per spot' }]} /></Field>
      <Field label="Difficulty"><Segmented ariaLabel="Difficulty" value={draft.mode.difficulty} onChange={(v) => updMode({ difficulty: v as Drill['mode']['difficulty'], drawInput: v === 'standard' ? 'cards' : 'count' })} options={[{ value: 'simple', label: 'Simple' }, { value: 'grouped', label: 'Grouped' }, { value: 'standard', label: 'Standard' }]} /></Field>
      <Field label="Draw input" hint={draft.mode.drawInput === 'count' ? 'P/0–3 submit at once; kept cards auto-picked' : 'Mark discards with 1–5, confirm with Enter'}>
        <Segmented ariaLabel="Draw input" value={draft.mode.drawInput} onChange={(v) => updMode({ drawInput: v as 'count' | 'cards' })}
          options={[{ value: 'count', label: 'Count' }, { value: 'cards', label: 'Cards', disabled: game === 'badugi' || (fam === 'td' && game !== 'deuce' && game !== 'a5'), reason: 'Class-level dealing: no cards to mark' }]} />
      </Field>
      <Field label="Input"><Segmented ariaLabel="Input" value={draft.mode.input} onChange={(v) => updMode({ input: v as 'actions' | 'frequency' })} options={[{ value: 'actions', label: 'Actions' }, { value: 'frequency', label: 'Frequency' }]} /></Field>
      <Field label="RNG"><Segmented ariaLabel="RNG" value={draft.mode.rng} onChange={(v) => updMode({ rng: v as Drill['mode']['rng'] })} options={[{ value: 'off', label: 'Off' }, { value: 'high', label: 'High' }, { value: 'low', label: 'Low' }].map((o) => ({ ...o, disabled: o.value !== 'off' && draft.mode.input === 'frequency', reason: 'Frequency input grades the whole mix' }))} /></Field>
      <Field label="Stop for feedback"><Segmented ariaLabel="Stop for feedback" value={draft.mode.pauseAfter} onChange={(v) => updMode({ pauseAfter: v as Drill['mode']['pauseAfter'] })} options={[{ value: 'each', label: 'Each' }, { value: 'mistake', label: 'Mistake' }, { value: 'never', label: 'Never' }]} /></Field>
      <Field label="Coach mode"><Toggle label="Info panel open before answering" checked={draft.mode.learning} onChange={(v) => updMode({ learning: v })} /></Field>
      <Field label="Auto-next"><Segmented ariaLabel="Auto-next" value={draft.mode.autoNext} onChange={(v) => updMode({ autoNext: v as Drill['mode']['autoNext'] })} options={[{ value: 'off', label: 'Off' }, { value: 'instant', label: 'Instant' }, { value: '1s', label: '1 s' }, { value: '3s', label: '3 s' }]} /></Field>
      <Field label="Timebank"><Segmented ariaLabel="Timebank" value={String(draft.mode.timebank)} onChange={(v) => updMode({ timebank: Number(v) as 0 | 15 | 30 })} options={[{ value: '0', label: 'Off' }, { value: '15', label: '15 s' }, { value: '30', label: '30 s' }]} /></Field>
      <Field label="Hands per session"><Segmented ariaLabel="Hands per session" value={String(draft.mode.handsPerSession)} onChange={(v) => updMode({ handsPerSession: v === 'null' ? null : Number(v) })} options={HANDS_PER.map((n) => ({ value: String(n), label: n == null ? '∞' : String(n) }))} /></Field>
    </div>
  );

  const display = (
    <div className={s.form}>
      <Field label="Hints" hint="Frequencies on the buttons. Hinted decisions are still graded but marked hinted: Stats leaves them out unless Include hinted is on"><Toggle label="Show hints" checked={draft.display.hints} onChange={(v) => updDisplay({ hints: v })} /></Field>
      <Field label="Instant reveal" hint="Opens the info panel with the solver strategy of each decision right after you answer (still scored)"><Toggle label="Reveal the solution right after each answer" checked={draft.display.resultsImmediately} onChange={(v) => updDisplay({ resultsImmediately: v })} /></Field>
      <Field label="RNG dice" hint={draft.mode.rng === 'off' ? 'RNG mode is off (Modes tab)' : 'The roll shows in the header and on the feedback bar'}><Toggle label="Show the RNG roll" checked={draft.display.showRng} onChange={(v) => updDisplay({ showRng: v })} disabled={draft.mode.rng === 'off'} disabledReason="Turn on RNG mode (Modes tab) to show the roll" /></Field>
      <Field label="Streak"><Toggle label="Show the streak" checked={draft.display.showStreak} onChange={(v) => updDisplay({ showStreak: v })} /></Field>
      <Field label="Villain range"><Toggle label="Show the opponent range in the info panel" checked={draft.display.showVillainRange} onChange={(v) => updDisplay({ showVillainRange: v })} /></Field>
      <Field label="Draw odds"><Toggle label="Show draw odds for your hand" checked={draft.display.showDrawOdds} onChange={(v) => updDisplay({ showDrawOdds: v })} /></Field>
    </div>
  );

  const body: Record<Tab, React.ReactNode> = { game: game_, situation, hands, modes, display };
  const counter = (
    <div className={s.counter} role="status" aria-live="polite">
      {draft.start.kind === 'spots'
        ? <span>Matches: <span className={s.mono}>{draft.start.spots.length}</span> spots</span>
        : live.status === 'loading' || live.status === 'idle' ? <span className={s.dim}>Counting eligible nodes…</span>
        : live.status === 'error' ? <span className={s.dim}>Solution not loaded ({live.error}); the count appears once it loads</span>
        : <span>Matches: <span className={s.mono}>{(live.scan?.eligible ?? 0).toLocaleString('en')}</span> eligible nodes · ≈ <span className={s.mono}>{((live.acc ?? 0) * 100).toFixed(1)}%</span> of dealt hands</span>}
      <span className={s.badge} data-kind={badge.kind}>{badge.text}</span>
    </div>
  );
  const footer = (
    <>
      {blockReason && <span className={s.blockReason} role="alert">{blockReason}</span>}
      <Button onClick={close}>Cancel</Button>
      <Button onClick={() => save(false)} disabled={!!blockReason} disabledReason={blockReason ?? undefined}>Save</Button>
      <Button variant="primary" icon="play" onClick={() => save(true)} disabled={!!blockReason} disabledReason={blockReason ?? undefined}>Save &amp; play</Button>
    </>
  );
  const content = (
    <div className={s.builder}>
      <Tabs value={tab} onChange={(v) => setTab(v as Tab)} tabs={TABS} />
      {counter}
      <div className={s.builderBody}>{body[tab]}</div>
      {reasons.length > 1 && <Banner kind="warn" title="Check the drill" body={reasons.slice(1).join(' · ')} />}
      {live.scan && fam !== 'mw' && draft.start.kind === 'street' && <BySeat scan={live.scan} />}
    </div>
  );
  return (
    <div className={s.page}>
      <Modal open title={editing ? `Edit drill · ${editing.name}` : 'New drill'} size={xs ? 'full' : 'xl'} onClose={close} footer={footer}>{content}</Modal>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className={s.field}>
      <div className={s.fieldLabel}>{label}</div>
      <div className={s.fieldBody}>{children}{hint && <div className={s.hint}>{hint}</div>}</div>
    </div>
  );
}

function BySeat({ scan }: { scan: ScanResult }) {
  const entries = Object.entries(scan.bySeat);
  if (!entries.length) return null;
  return (
    <div className={s.bySeat}>
      <span className={s.dim}>Eligible by seat</span>
      <div className={s.fbBar}>
        <FreqBar height={14} segments={entries.map(([k, v], i) => ({ key: k, value: v, color: i % 2 ? 'var(--seq-6)' : 'var(--seq-3)', ink: 'var(--white)', label: `${k} ${v}` }))} ariaLabel={entries.map(([k, v]) => `${k} ${v}`).join(', ')} />
      </div>
    </div>
  );
}
