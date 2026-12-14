// The `hand` route: Hand report `#/hand/<game>/<cards>[?sol=]` (SPEC §2.6). One exact hand through every game (class
// pre-draw, tier if pat, class rank) via single-byte `.bin` lookups, its rows in one solution (classx generators), and
// its draw options. Lazy-loaded by app/routes.tsx. Owner: WP8.
import { Fragment, useEffect, useMemo, useState } from 'react';
import type { ActionFamily, CardModel, GameSlug, Route, SolutionId } from '@contracts';
import { useCatalog, useHotkeys, useOmniboxProvider, useRouter, useToast } from '@app';
import { Banner, Button, EmptyState, FreqBar, Hand, Icon, PlayingCard, Skeleton, TextField, actionFill } from '@ds';
import {
  BIN_GAMES, CLASS_CATALOG, GAMES, POST_LABELS, SHORT, blockerRegion, blockerTier, classifyFirstGuess, colex5, gameLabel, handSize,
  parseCardsDetailed, parseSolutionKey, postTierFirstGuess, preByteToClass, solutionKey, solutionTitle, sortForDisplay, tryCardId,
} from '@domain';
import { createDerive, huPreSpotLine, isAbortError, loadAdapter, loadCardModel, loadSnowReport, loadSpot, makeHuPreAdapter, useResource, type RangeFile, type SnowReportView } from '@data';
import { DrawMakes } from '@kit/draw';
import { EstimateTag } from '@kit/honest';
import { classAcrossRows, type ClassAcrossRow } from '@kit/reports';
import { copyText, drillFor, handProvider, trainRoute } from '@kit/lab';
import { lookup, type LookupMode } from './lookup.ts';
import { handSlots } from './slots.ts';

import s from './Hand.module.css';

const ROW_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];

interface GameRow { game: GameSlug; status: 'guess' | 'loading' | 'ready' | 'error'; classIdx: number | null; classSlug: string | null; tier: number | null; mode?: LookupMode; error?: string }
/** Progress of the full-table fallback (server without Range support): fraction 0–1 per file being downloaded. */
type FullProgress = Record<string, number>;

export default function HandRoute() {
  const { route, navigate, href } = useRouter();
  const toast = useToast();
  useOmniboxProvider(handProvider);
  const r = route.area === 'hand' ? route : null;
  const game: GameSlug = r?.game ?? 'deuce';
  const raw = r?.cards ?? '';
  const parsed = useMemo(() => parseCardsDetailed(raw), [raw]);
  const badugi = game === 'badugi';
  const n = handSize(badugi ? 'deuce' : game);
  const valid = !badugi && !parsed.error && parsed.cards.length === n && parsed.dupIndex == null;
  const cards = valid ? parsed.cards : null;
  const dupCard = parsed.dupIndex != null ? parsed.cards[parsed.dupIndex] : null;
  // header slots: every typed card (duplicates marked), sized by the game's hand size (4 for Badugi)
  const slots = useMemo(() => handSlots(raw, handSize(game)), [raw, game]);

  const [draft, setDraft] = useState(raw);
  const [lastRaw, setLastRaw] = useState(raw);
  if (lastRaw !== raw) { setLastRaw(raw); setDraft(raw); }
  const draftParsed = parseCardsDetailed(draft);
  const draftErr = draft.trim() === '' || badugi ? undefined
    : draftParsed.error ? draftParsed.error
      : draftParsed.dupIndex != null ? `${draftParsed.cards[draftParsed.dupIndex]} is there twice`
        : draftParsed.cards.length !== 5 ? `A hand has 5 cards (${draftParsed.cards.length} typed)` : undefined;
  const commit = (t: string) => {
    setDraft(t);
    const p = parseCardsDetailed(t);
    if (!p.error && p.dupIndex == null && p.cards.length === 5) navigate({ area: 'hand', game: game === 'badugi' ? 'deuce' : game, cards: p.cards.join(''), ...(r?.sol ? { sol: r.sol } : {}) }, { replace: true });
  };
  const self: Route = { area: 'hand', game, cards: cards?.join('') ?? raw, ...(r?.sol ? { sol: r.sol } : {}) };
  const copyLink = () => {
    const url = new URL(href(self), document.baseURI).toString();
    void copyText(url).then((ok) => toast.show({ kind: ok ? 'success' : 'warn', title: ok ? 'Link copied' : 'Copy failed', body: ok ? undefined : url }));
  };
  useHotkeys('lab', [{ id: 'hand.link', keys: 'Y', label: 'Copy link to this hand', group: 'Hand report', run: copyLink }], [raw, game, r?.sol]);

  const { rows, full } = useGameRows(cards);
  const thisRow = rows.find((x) => x.game === game) ?? null;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div className={s.headMain}>
          {cards ? <Hand cards={sortForDisplay(game, cards)} size="lg" />
            : (
              <div className={s.placeholder} data-test={dupCard ? 'dup-hand' : 'hand-slots'} role={slots.some((x) => x.card) ? 'group' : undefined}
                aria-hidden={slots.some((x) => x.card) ? undefined : true} aria-label={dupCard ? `${dupCard} appears twice` : 'Typed cards'}>
                {slots.map((x, i) => (x.card ? (
                  <span key={i} className={s.cardSlot} data-dup={x.dup ?? undefined} title={x.dup ? `${x.card} is typed twice` : undefined}>
                    <PlayingCard card={x.card} size="lg" />
                    {x.dup === 'repeat' && <span className={s.dupIcon} aria-hidden><Icon name="warn" size={16} /></span>}
                  </span>
                ) : <span key={i} className={s.slot} />))}
              </div>
            )}
          <div className={s.headText}>
            <h1 className={s.title}>Hand report</h1>
            <div className={s.controls}>
              <span className={s.cardsField}><TextField value={draft} onChange={commit} mono placeholder="8s7d4h3s2c" ariaLabel="Cards" error={draftErr} /></span>
              <label className={s.field}>Game
                <select className={s.select} aria-label="Game for the solution rows" value={game} onChange={(e) => navigate({ area: 'hand', game: e.target.value as GameSlug, cards: cards?.join('') ?? raw }, { replace: true })}>
                  {GAMES.filter((g) => g.slug !== 'badugi').map((g) => <option key={g.slug} value={g.slug}>{g.label}</option>)}
                  {badugi && <option value="badugi" disabled>{gameLabel('badugi')} (not available)</option>}
                </select>
              </label>
            </div>
          </div>
        </div>
        <div className={s.actions}>
          <Button size="sm" variant="ghost" icon="link" kbd="Y" onClick={copyLink} disabled={!cards} disabledReason="Type a valid 5-card hand first">Copy link</Button>
          <Button size="sm" variant="secondary" icon="chart" disabled={!cards} disabledReason="Type a valid 5-card hand first" onClick={() => cards && navigate({ area: 'lab', page: 'equity', params: { g: game, p1: `h:${cards.join('')}`, p2: 'r:100%', dr: '1', seed: '1' } })}>Open in Lab</Button>
          <Button size="sm" variant="secondary" icon="play" disabled={!cards} disabledReason="Type a valid 5-card hand first" onClick={() => cards && navigate(trainRoute(drillFor(game, cards.join(''), `Hand ${cards.join(' ')}`)))}>Practice</Button>
        </div>
      </header>

      {badugi ? (
        <section className={s.section} data-test="hand-badugi">
          <EmptyState icon="cards" title={`${gameLabel('badugi')} hand report not available`}
            body="Badugi is a 4-card game and no hand classifier or hand table ships for it. The report covers the six 5-card games." />
          {!parsed.error && parsed.dupIndex == null && parsed.cards.length === 5 && (
            <div className={s.emptyAction}><Button size="sm" variant="secondary" onClick={() => navigate({ area: 'hand', game: 'deuce', cards: parsed.cards.join('') }, { replace: true })}>Open {parsed.cards.join(' ')} as {gameLabel('deuce')}</Button></div>
          )}
        </section>
      ) : !cards ? (
        <section className={s.section}>
          <EmptyState icon="cards" title={!raw ? 'Type a hand' : dupCard ? 'Duplicate card' : parsed.error ? 'Those are not cards' : 'That is not a 5-card hand'}
            body={raw ? (parsed.error ?? (dupCard ? `${dupCard} appears twice; a hand has 5 different cards.` : `A hand has 5 cards; this has ${parsed.cards.length}.`)) : 'Five cards like 8s7d4h3s2c (10, suit glyphs and commas are fine).'} />
        </section>
      ) : (
        <>
          {Object.keys(full).length > 0 && <FullTableProgress full={full} />}
          <EveryGame rows={rows} game={game} onGame={(g) => navigate({ area: 'hand', game: g, cards: cards.join('') }, { replace: true })} />
          <InThisSolution game={game} cards={cards} row={thisRow} solKey={r?.sol ?? null} onSol={(k) => navigate({ area: 'hand', game, cards: cards.join(''), sol: k }, { replace: true })} />
          <DrawOptions game={game} cards={cards} row={thisRow} />
        </>
      )}
    </div>
  );
}

// ───────────── lookups for every game ─────────────
function useGameRows(cards: string[] | null): { rows: GameRow[]; full: FullProgress } {
  const key = cards?.join('') ?? '';
  const guess = useMemo<GameRow[]>(() => ROW_GAMES.map((g) => {
    if (!cards) return { game: g, status: 'loading', classIdx: null, classSlug: null, tier: null };
    const slug = classifyFirstGuess(g, cards);
    const tier = postTierFirstGuess(g, cards);
    const idx = slug ? (CLASS_CATALOG[g] ?? []).findIndex((c) => c.slug === slug) : -1;
    return { game: g, status: slug != null ? 'guess' : 'loading', classIdx: idx >= 0 ? idx : null, classSlug: slug, tier };
  }), [cards]);
  const [found, setFound] = useState<{ key: string; rows: Partial<Record<GameSlug, GameRow>> }>({ key: '', rows: {} });
  const [full, setFull] = useState<{ key: string; p: FullProgress }>({ key: '', p: {} });
  useEffect(() => {
    if (!cards) return;
    const ids = cards.map((c) => tryCardId(c));
    if (ids.some((x) => x == null)) return;
    const idx = colex5([...(ids as number[])].sort((a, b) => a - b));
    const ctrl = new AbortController();
    for (const g of ROW_GAMES) {
      if (!BIN_GAMES.includes(g)) continue;
      // the server ignored Range requests: whole tables download instead, with a progress bar (§2.6)
      const onFull = (kind: 'pre' | 'post') => (f: number) => {
        if (ctrl.signal.aborted) return;
        setFull((cur) => {
          const p = { ...(cur.key === key ? cur.p : {}) };
          if (f >= 1) delete p[`${g}:${kind}`]; else p[`${g}:${kind}`] = f;
          return { key, p };
        });
      };
      Promise.all([lookup(g, 'pre', idx, ctrl.signal, onFull('pre')), lookup(g, 'post', idx, ctrl.signal, onFull('post'))]).then(([pre, post]) => {
        if (ctrl.signal.aborted) return;
        const ci = preByteToClass(g, pre.byte);
        const slug = CLASS_CATALOG[g]?.[ci]?.slug ?? null;
        setFound((f) => ({ key, rows: { ...(f.key === key ? f.rows : {}), [g]: { game: g, status: 'ready', classIdx: ci, classSlug: slug, tier: post.byte, mode: pre.mode } } }));
      }).catch((e: unknown) => {
        if (isAbortError(e) || ctrl.signal.aborted) return;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setFound((f) => ({ key, rows: { ...(f.key === key ? f.rows : {}), [g]: { game: g, status: 'error', classIdx: null, classSlug: null, tier: null, error: offline ? 'Hand tables not available offline' : e instanceof Error ? e.message : String(e) } } }));
      });
    }
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { rows: guess.map((g) => (found.key === key ? found.rows[g.game] ?? g : g)), full: full.key === key ? full.p : {} };
}

function FullTableProgress({ full }: { full: FullProgress }) {
  const vals = Object.values(full);
  const f = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
  return (
    <div className={s.fullLoad} role="status" data-test="full-table-progress">
      <span>This server does not answer single-byte requests: downloading {vals.length} full hand table{vals.length === 1 ? '' : 's'} (2.6 MB each) instead…</span>
      <div className={s.progress} role="progressbar" aria-label="Hand table download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f * 100)}>
        <div className={s.progressFill} style={{ width: `${Math.max(3, f * 100)}%` }} />
      </div>
    </div>
  );
}

function EveryGame({ rows, game, onGame }: { rows: GameRow[]; game: GameSlug; onGame(g: GameSlug): void }) {
  const loading = rows.filter((r) => r.status === 'loading' || r.status === 'guess').length;
  const errors = rows.filter((r) => r.status === 'error');
  return (
    <section className={s.section} aria-labelledby="every-game">
      <div className={s.sectionHead}>
        <span className={s.sectionTitle} id="every-game">In every game <EstimateTag kind="exact" detail="Hand tables (.bin), one byte per game and kind" /></span>
        <span className={s.sub} aria-live="polite">{loading ? `Looking up ${loading} game${loading === 1 ? '' : 's'}…` : 'from the hand tables'}</span>
      </div>
      {errors.length > 0 && errors.length === rows.length && <Banner kind="warn" title={errors[0].error ?? 'Hand tables failed to load'} />}
      <div className={s.tableWrap}>
        <table className={s.table} data-test="every-game">
          <thead><tr><th scope="col">Game</th><th scope="col">Class (pre-draw)</th><th scope="col">Tier if pat</th><th scope="col" className={s.num}>Class rank</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const cls = r.classIdx != null ? CLASS_CATALOG[r.game]?.[r.classIdx] : null;
              const short = r.classIdx != null ? SHORT[r.game]?.[r.classIdx] : null;
              const nCls = CLASS_CATALOG[r.game]?.length ?? 0;
              const tier = r.tier != null ? POST_LABELS[r.game]?.[r.tier] ?? `tier ${r.tier}` : null;
              return (
                <tr key={r.game} data-current={r.game === game ? '' : undefined} data-test={`row-${r.game}`}>
                  <th scope="row"><button type="button" className={s.gameBtn} onClick={() => onGame(r.game)} aria-pressed={r.game === game}>{gameLabel(r.game)}</button></th>
                  <td>
                    {r.status === 'error' ? <span className={s.err}>{r.error}</span>
                      : cls ? <span className={s.cls}><b>{cls.label}</b>{short && <span className={s.short}>{short}</span>}{r.status === 'guess' && <span className={s.guess} title="Instant JS guess; replaced by the hand table">guess</span>}</span>
                        : <Skeleton shape="line" width={120} />}
                  </td>
                  <td>{tier ?? (r.status === 'error' ? '—' : <Skeleton shape="line" width={90} />)}</td>
                  <td className={s.num}>{r.classIdx != null ? `${r.classIdx + 1} of ${nCls}` : '—'}</td>
                </tr>
              );
            })}
            <tr data-muted="" data-test="row-badugi">
              <th scope="row"><span className={s.gameMuted}>{gameLabel('badugi')}</span></th>
              <td colSpan={3} className={s.muted}>not available: 4-card game, no classifier ships</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ───────────── In this solution ─────────────
type SolRow = Pick<ClassAcrossRow, 'key' | 'spot' | 'verdict' | 'mix' | 'ev' | 'reach'> & { study: Route | null; family: ActionFamily[]; note?: string; group: 'class' | 'tier' };

const ACTION_META: Record<string, { label: string; family: ActionFamily; level: number }> = {
  fold: { label: 'Fold', family: 'fold', level: 0 }, check: { label: 'Check', family: 'passive', level: 0 }, call: { label: 'Call', family: 'passive', level: 0 },
  limp: { label: 'Limp', family: 'passive', level: 0 }, open: { label: 'Open', family: 'aggressive', level: 2 }, raise: { label: 'Raise', family: 'aggressive', level: 2 },
  '3bet': { label: '3-bet', family: 'aggressive', level: 3 }, '4bet': { label: '4-bet', family: 'aggressive', level: 4 },
  '3bet_small': { label: 'Small 3-bet', family: 'aggressive', level: 2 }, '3bet_jam': { label: 'All-in', family: 'allin', level: 7 },
  iso: { label: 'Iso-raise', family: 'aggressive', level: 2 }, iso_big: { label: 'Big iso-raise', family: 'aggressive', level: 3 },
  jam: { label: 'All-in', family: 'allin', level: 7 },
  pat: { label: 'Pat', family: 'draw', level: 0 }, draw1: { label: 'Draw 1', family: 'draw', level: 1 }, draw2: { label: 'Draw 2', family: 'draw', level: 2 }, draw3: { label: 'Draw 3', family: 'draw', level: 3 },
};
const meta = (k: string) => ACTION_META[k] ?? {
  label: k,
  family: (/allin|jam/i.test(k) ? 'allin' : /^(d\d|draw|pat)/i.test(k) ? 'draw' : /fold/i.test(k) ? 'fold' : /call|check|limp/i.test(k) ? 'passive' : 'aggressive') as ActionFamily,
  level: /allin|jam/i.test(k) ? 7 : /4bet/i.test(k) ? 4 : /3bet/i.test(k) ? 3 : 2,
};
const FAMILY_ORDER: Record<ActionFamily, number> = { aggressive: 0, allin: 0, passive: 1, fold: 2, draw: 3 };

/** Verdict line in the classx generator's wording (§2.3.7): "Always Fold", "Mostly Pat 93% · Draw 1 7%", "Mix: …". */
function verdictOf(mix: { label: string; freq: number }[]): string {
  const top = [...mix].filter((x) => Number.isFinite(x.freq)).sort((a, b) => b.freq - a.freq);
  if (!top.length || top[0].freq <= 0) return 'not in range';
  if (top[0].freq >= 0.99) return `Always ${top[0].label}`;
  const parts = top.filter((x) => x.freq >= 0.05).map((x) => `${x.label} ${Math.round(x.freq * 100)}%`);
  return top[0].freq >= 0.6 ? `Mostly ${parts.join(' · ')}` : `Mix: ${parts.join(' · ')}`;
}

const SPOTS: { key: keyof RangeFile['ranges'] | 'oop' | 'ip'; spot: string }[] = [
  { key: 'rfi', spot: 'LP first in' },
  { key: 'bb_3bet', spot: 'BB vs open' },
  { key: 'opener_vs_3bet', spot: 'LP vs 3-bet' },
  { key: 'opener_vs_3bet_small', spot: 'LP vs small 3-bet' },
  { key: 'opener_vs_3bet_jam', spot: 'LP vs BB jam' },
  { key: 'bb_vs_limp', spot: 'BB vs limp' },
  { key: 'opener_vs_iso', spot: 'LP vs iso-raise' },
  { key: 'opener_vs_iso_big', spot: 'LP vs big iso-raise' },
  { key: 'bb_vs_openjam', spot: 'BB vs open-jam' },
  { key: 'oop', spot: 'BB draw · SRP' },
  { key: 'ip', spot: 'LP draw · SRP (averaged over BB draw)' },
];

/**
 * hu/pre row generator over the RangeFile (§2.7 classx: rfi, bb_3bet, opener_vs_3bet(_small / _jam), bb_vs_limp,
 * opener_vs_iso(_big), bb_vs_openjam, BB draw, LP draw). Spots whose table is absent or empty, or that the file's tree
 * does not reach, are skipped. The Study lines come from the synthetic tree itself (sized tokens with two raise sizes).
 */
function rangeFileRows(rf: RangeFile, sol: SolutionId, slug: string, cards: string[]): SolRow[] {
  const out: SolRow[] = [];
  const pre = makeHuPreAdapter(rf, { sol: { ...sol, family: 'hu', src: 'pre' }, fullExists: false });
  for (const base of SPOTS) {
    const line = base.key === 'oop' || base.key === 'ip' ? ['r', 'c'] : huPreSpotLine(pre, base.key);
    if (!line) continue;
    const sp = { ...base, line };
    const table = sp.key === 'oop' || sp.key === 'ip' ? rf.draws?.[sp.key] : rf.ranges?.[sp.key];
    const row = table?.[slug];
    if (!row) continue;
    const mix = Object.entries(row).map(([k, f]) => ({ key: k, label: meta(k).label, freq: f }))
      .sort((a, b) => (FAMILY_ORDER[meta(a.key).family] - FAMILY_ORDER[meta(b.key).family]) || (meta(b.key).level - meta(a.key).level) || a.key.localeCompare(b.key));
    if (sp.key === 'oop' || sp.key === 'ip') mix.sort((a, b) => meta(a.key).level - meta(b.key).level);
    out.push({
      key: sp.key, spot: sp.spot, verdict: verdictOf(mix), mix, ev: null, reach: null, family: mix.map((m) => meta(m.key).family), group: 'class',
      study: { area: 'study', sol: { ...sol, src: 'pre' }, q: { line: sp.line, tab: 'strategy', view: 's', mode: null, scale: null, pinnedRow: slug, pinnedHand: cards.join('') } },
    });
  }
  return out;
}

function InThisSolution({ game, cards, row, solKey, onSol }: { game: GameSlug; cards: string[]; row: GameRow | null; solKey: string | null; onSol(k: string): void }) {
  const { navigate } = useRouter();
  const catalog = useCatalog(['hu', 'rc']);
  const options = useMemo(() => {
    const list = [...catalog.list('hu', { game }), ...catalog.list('rc', { game })].map((e) => ({ key: e.key, sol: e.sol }));
    const def = { family: 'hu' as const, game, fmt: 'cash' as const, depth: 100, src: 'full' as const };
    if (!list.some((x) => x.key === solutionKey(def))) list.unshift({ key: solutionKey(def), sol: def });
    return list;
  }, [catalog, game]);
  const parsedSol = solKey ? parseSolutionKey(solKey) : null;
  const defKey = `hu:${game}:cash:100:full`;
  const sol: SolutionId = parsedSol && parsedSol.game === game ? parsedSol : (options.find((o) => o.key === defKey) ?? options[0]).sol;
  const key = solutionKey(sol);
  const slug = row?.classSlug ?? null;
  const tierKey = row?.tier != null ? `m${row.tier}` : null;
  const ready = row?.status === 'ready' || row?.status === 'guess';

  const res = useResource<{ rows: SolRow[]; note: string | null }>(ready && slug ? `handsol:${key}:${slug}:${tierKey}:${cards.join('')}` : null, async (signal) => {
    try {
      const adapter = await loadAdapter(sol, { signal });
      let cm: CardModel | null = null;
      try { cm = (await loadCardModel(game, { signal })).data; } catch { cm = null; }
      const derive = createDerive(adapter, cm);
      // rc: the exact hand's blocker tier and the solver's snow table add the §2.7 "pat rate by blocker tier" rows
      let snow: SnowReportView | null = null;
      if (sol.family === 'rc') { try { snow = await loadSnowReport(sol, { signal }); } catch (e) { if (isAbortError(e)) throw e; snow = null; } }
      const tier = sol.family === 'rc' ? blockerTier(game, cards) : null;
      // the generator sets the LP draw rows' per-matchup pat rate (snow.byVsDraw) and adds the LP / BB blocker-tier rows
      const classRows = classAcrossRows(adapter, derive, slug as string, { sol, snow, blockerTier: tier });
      const tierRows = tierKey ? classAcrossRows(adapter, derive, tierKey, { sol }) : [];
      const toRow = (x: ClassAcrossRow, group: SolRow['group']): SolRow => ({
        key: `${group}:${x.key}`, spot: x.spot, verdict: x.verdict, mix: x.mix, ev: x.ev, reach: x.reach, family: x.mix.map((m) => meta(m.key.split(':')[0]).family), note: x.note, group,
        // every row links to its spot, the root line ('LP first in') included
        study: { area: 'study', sol, q: { line: adapter.tokensOf(x.path), tab: 'strategy', view: 's', mode: null, scale: null, pinnedRow: x.rowKey, pinnedHand: cards.join('') } },
      });
      return { note: null, rows: [...classRows.map((x) => toRow(x, 'class')), ...tierRows.map((x) => toRow(x, 'tier'))] };
    } catch (e) {
      if (isAbortError(e)) throw e;
      // the classx generators need the tree adapter; until it is available use the hu/pre generator over the RangeFile
      const rf = (await loadSpot(game, sol.fmt, sol.depth, { signal })).data;
      return { rows: rangeFileRows(rf, sol, slug as string, cards), note: sol.family === 'hu' && sol.src === 'pre' ? null : 'Preflop and draw spots from the summary RangeFile; post-draw rows need the full tree.' };
    }
  });
  const cls = row?.classIdx != null ? CLASS_CATALOG[game]?.[row.classIdx]?.label : null;
  const tierLabel = row?.tier != null ? POST_LABELS[game]?.[row.tier] ?? `tier ${row.tier}` : null;
  const rc = sol.family === 'rc';

  return (
    <section className={s.section} aria-labelledby="this-sol">
      <div className={s.sectionHead}>
        <span className={s.sectionTitle} id="this-sol">In this solution{cls ? <> · <b>{cls}</b></> : null}
          {rc && <span className={s.short}>blocker tier {blockerTier(game, cards)} ({blockerRegion(game).label})</span>}
        </span>
        <label className={s.field}>Solution
          <select className={s.select} aria-label="Solution" value={key} onChange={(e) => onSol(e.target.value)}>
            {options.map((o) => <option key={o.key} value={o.key}>{solutionTitle(o.sol)}</option>)}
          </select>
        </label>
      </div>
      {!ready ? <Skeleton shape="table" rows={4} cols={4} />
        : res.status === 'error' ? <Banner kind="error" title="Solution rows failed to load" body={res.error} action={{ label: 'Retry', run: res.retry }} />
          : !res.data ? <Skeleton shape="table" rows={6} cols={4} />
            : res.data.rows.length === 0 ? <EmptyState icon="table" title="This class never reaches a decision in this solution" />
              : (
                <>
                  {res.data.note && <span className={s.sub}>{res.data.note}</span>}
                  <div className={s.tableWrap}>
                    <table className={`${s.table} ${s.solTable}`} data-test="solution-rows">
                      <thead><tr><th scope="col">Spot</th><th scope="col">Verdict</th><th scope="col" className={s.mixCol}>Mix</th><th scope="col" className={s.num}>EV</th><th scope="col"><span className={s.srOnly}>Study</span></th></tr></thead>
                      <tbody>
                        {res.data.rows.map((x, i, all) => (
                          <Fragment key={x.key}>
                          {x.group === 'tier' && all[i - 1]?.group !== 'tier' && (
                            <tr className={s.tierHead} data-test="tier-rows-head"><th colSpan={5} scope="colgroup">If pat: {tierLabel ?? 'post-draw tier'} · post-draw spots, by final tier</th></tr>
                          )}
                          <tr>
                            <th scope="row" className={s.spotCell}>{x.group === 'tier' ? <><span className={s.short}>if pat</span> </> : null}{x.spot}{x.note && <span className={s.spotNote}>{x.note}</span>}</th>
                            <td className={s.verdictCell}>{x.verdict}</td>
                            <td className={s.mixCol}>
                              <FreqBar ariaLabel={`${x.spot}: ${x.mix.map((m) => `${m.label} ${Math.round(m.freq * 100)}%`).join(', ')}`} height={14}
                                segments={x.mix.map((m, i) => { const f = actionFill({ family: x.family[i], level: meta(m.key).level, key: m.key }); return { key: m.key, value: m.freq, color: `var(${f.token})`, ink: f.ink, label: m.label }; })} />
                            </td>
                            <td className={`${s.num} ${s.evCell}`}>{x.ev != null ? `${x.ev >= 0 ? '+' : '−'}${Math.abs(x.ev).toFixed(2)}` : '—'}</td>
                            <td className={s.studyCell}>{x.study && <Button size="sm" variant="ghost" icon="chevron-right" onClick={() => x.study && navigate(x.study)}>Study</Button>}</td>
                          </tr>
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
    </section>
  );
}

// ───────────── Draw options ─────────────
function DrawOptions({ game, cards, row }: { game: GameSlug; cards: string[]; row: GameRow | null }) {
  const [cum, setCum] = useState(false);
  const cm = useResource(ROW_GAMES.includes(game) ? `cm:${game}` : null, (signal) => loadCardModel(game, { signal }).then((r) => r.data));
  const rf = useResource(`spot:${game}:cash:100`, (signal) => loadSpot(game, 'cash', 100, { signal }).then((r) => r.data));
  const slug = row?.classSlug ?? null;
  const draws = slug && rf.data ? (['oop', 'ip'] as const).map((side) => ({ side, row: rf.data?.draws?.[side]?.[slug] ?? null })) : [];
  return (
    <section className={s.section} aria-labelledby="draw-opts">
      <div className={s.sectionHead}>
        <span className={s.sectionTitle} id="draw-opts">Draw options <EstimateTag kind="model" detail="Card model: no card removal, no later betting" /></span>
      </div>
      <span className={s.sub}>The solver decides how many cards (per class). Which cards is a card-model ranking: no card removal, no later betting.</span>
      {draws.length > 0 && (
        <div className={s.drawMix}>
          {draws.map(({ side, row: d }) => d && (
            <div key={side} className={s.drawMixRow}>
              <span className={s.drawMixLabel}>{side === 'oop' ? 'BB draw (SRP)' : 'LP draw (SRP, averaged)'} · solver</span>
              <FreqBar ariaLabel={`${side === 'oop' ? 'BB' : 'LP'} draw mix`} height={18}
                segments={(['pat', 'draw1', 'draw2', 'draw3'] as const).map((k, i) => { const f = actionFill({ family: 'draw', level: i }); return { key: k, value: d[k] ?? 0, color: `var(${f.token})`, ink: f.ink, label: ACTION_META[k].label }; })} />
            </div>
          ))}
          <span className={s.caption}>{gameLabel(game)} · HU · Cash 100bb summary (RangeFile draws) · {row?.classIdx != null ? CLASS_CATALOG[game]?.[row.classIdx]?.label : slug}</span>
        </div>
      )}
      {cm.status === 'error' ? <Banner kind="warn" title="No card model for this game" body={cm.error} />
        : !cm.data || !slug ? <Skeleton shape="block" height={140} />
          : <DrawMakes game={game} rowKey={slug} cardModel={cm.data} hand={cards} cumulative={cum} onCumulative={setCum} />}
      {row?.tier != null && <span className={s.caption}>If pat: {POST_LABELS[game]?.[row.tier] ?? `tier ${row.tier}`}</span>}
    </section>
  );
}

