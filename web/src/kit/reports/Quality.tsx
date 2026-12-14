// Solution quality (`quality`, §2.7): every catalog entry with source, iterations and certificates. Iterations come
// from the manifests where they ship (full-hand tree, real-card, each game's preflop + draw solve) and from the file
// itself once loaded (multiway, Triple Draw); the certificate column shows the headline certificate of a loaded file
// and an "expand to load" button otherwise. Every header sorts. Default sort: family, game, format, depth descending.
// `focusFile` (Library › Quality `?file=`, from the Study status bar) scrolls to that row and highlights it. Owner: WP7.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CatalogEntry, Certificate, Family, GameSlug } from '@contracts';
import { useCatalog } from '@app';
import { ensureFamily, loadAdapter, loadFamilyManifest, loadGameManifest, tdEquivalentKeys, useResource } from '@data';
import { FAMILY_LABEL, FAMILY_SHORT, FMT_LABEL, GAME_ORDER, gameLabel } from '@domain';
import { CertificateBadge } from '@kit/honest';
import { useReportParams } from './links.tsx';
import { equivalenceNote, focusRowKey } from './lib/quality.ts';
import { toCsv, type TableRowBase } from './lib/table.ts';
import { ReportFrame } from './ReportFrame.tsx';
import { SolGate } from './ReportStates.tsx';
import { ReportTable, type ReportColumn } from './ReportTable.tsx';
import { useSolData } from './useSolData.ts';
import { textCol, numCol } from './columns.tsx';
import s from './Report.module.css';

export interface QualityReportProps {
  params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void;
  /** File name (or catalog key) of the row to scroll to and highlight (Library › Quality `?file=`). */
  focusFile?: string | null;
}

const FAMS: Family[] = ['hu', 'mw', 'rc', 'td'];
interface Row extends TableRowBase { e: CatalogEntry; fam: number; game: number; iters: number | null; itersFrom: 'manifest' | 'file' | null; cert: Certificate | null; loaded: boolean }

export function sourceOf(e: CatalogEntry): string {
  switch (e.sol.family) {
    case 'hu': return e.sol.src === 'full' ? 'Full-hand CFR+ tree' : 'Preflop + draw CFR+';
    case 'mw': return 'Preflop MCCFR tree';
    case 'rc': return 'Real-card MCCFR';
    case 'td': return 'Triple Draw CFR';
  }
}

interface Iters { full: number | null; rc: number | null; pre: Partial<Record<GameSlug, number>> }
const numOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Iterations known without loading the solution file (manifests). */
export function manifestIterations(e: CatalogEntry, it: Iters | null): number | null {
  if (!it) return null;
  if (e.sol.family === 'hu') return e.sol.src === 'full' ? it.full : it.pre[e.sol.game] ?? null;
  if (e.sol.family === 'rc') return it.rc;
  return null;
}

/** The certificate shown in the table: the exploitability-type value first, else the first non-iteration one. */
export function headlineCert(certs: readonly Certificate[]): Certificate | null {
  const solution = certs.filter((c) => c.scope === 'solution' && c.id !== 'iterations' && c.value);
  return solution.find((c) => /exploit|nash|best-response|gap/i.test(`${c.id} ${c.label}`)) ?? solution[0] ?? null;
}

const fmtIters = (v: number | null) => (v == null ? '' : v >= 1e6 ? `${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })}M` : v >= 1e3 ? `${(v / 1e3).toLocaleString('en-US', { maximumFractionDigits: 1 })}k` : String(v));

export function QualityReport({ params, embedded, onParams, focusFile }: QualityReportProps) {
  const { p, set } = useReportParams(params, onParams);
  const cat = useCatalog(FAMS);
  const famFilter = (p.filter.family ?? []).filter((f) => (FAMS as string[]).includes(f));
  const games = useMemo(() => (cat.loaded('hu') ? cat.games('hu') : []), [cat]);
  const itRes = useResource<Iters>(games.length ? `quality:iters:${games.join(',')}` : null, async (signal) => {
    const [fh, rc, ...pre] = await Promise.all([
      loadFamilyManifest('fullhand_manifest.json', { signal }).then((l) => numOf(l.data.iterations), () => null),
      loadFamilyManifest('humc_manifest.json', { signal }).then((l) => numOf(l.data.iterations), () => null),
      ...games.map((g) => loadGameManifest(g, { signal }).then((l) => numOf(l.data.iterations), () => null)),
    ]);
    const out: Iters = { full: fh, rc, pre: {} };
    games.forEach((g, i) => { const v = pre[i]; if (v != null) out.pre[g] = v; });
    return out;
  });
  const iters = itRes.data ?? itRes.prev;
  const [certs, setCerts] = useState<Record<string, Certificate[]>>({});
  const onLoaded = useCallback((key: string, list: Certificate[]) => setCerts((c) => (c[key] === list ? c : { ...c, [key]: list })), []);
  // Load ▸ starts the certificate load itself (not the expanded row's mount), so a row that collapses again because
  // another row was opened still records its certificate when the file arrives. The loaders share in-flight fetches,
  // so the expanded row's own load does not download the file twice.
  const [pending, setPending] = useState<Record<string, true>>({});
  const loadCerts = useCallback((e: CatalogEntry) => {
    setPending((x) => ({ ...x, [e.key]: true }));
    const done = () => setPending((x) => { const { [e.key]: _, ...rest } = x; void _; return rest; });
    loadAdapter(e.sol).then((ad) => { onLoaded(e.key, ad.certificates); done(); }, done);
  }, [onLoaded]);
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const f of FAMS) {
      if (!cat.loaded(f)) continue;
      for (const e of cat.list(f)) {
        const loaded = certs[e.key];
        const fromFile = loaded ? numOf(Number(loaded.find((c) => c.id === 'iterations')?.value.replace(/[^\d]/g, ''))) : null;
        const fromManifest = manifestIterations(e, iters);
        const it = fromManifest ?? fromFile;
        out.push({
          key: e.key, e, fam: FAMS.indexOf(f), game: GAME_ORDER.indexOf(e.sol.game), iters: it, itersFrom: fromManifest != null ? 'manifest' : fromFile != null ? 'file' : null,
          cert: loaded ? headlineCert(loaded) : null, loaded: !!loaded,
        });
      }
    }
    return out.sort((a, b) => a.fam - b.fam || a.game - b.game || a.e.sol.fmt.localeCompare(b.e.sol.fmt) || (a.e.sol.seats ?? 0) - (b.e.sol.seats ?? 0) || b.e.sol.depth - a.e.sol.depth);
  }, [cat, iters, certs]);
  const items = famFilter.length ? rows.filter((r) => famFilter.includes(r.e.sol.family)) : rows;
  const expanded = p.expanded;
  // ?file= row: highlighted (selected) until another row is opened, scrolled into view once per file. The scroll waits
  // until every family's catalog has settled (loaded or failed): rows of a family that loads later sort above the
  // focused one (HU first) and would push it out of view after an earlier scroll.
  const focusKey = useMemo(() => focusRowKey(items.map((r) => r.e), focusFile), [items, focusFile]);
  const selectedKey = expanded && expanded !== 'none' ? expanded : focusKey;
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef<string | null>(null);
  const [catalogsSettled, setCatalogsSettled] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.allSettled(FAMS.map((f) => ensureFamily(f))).then(() => { if (live) setCatalogsSettled(true); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!focusKey || !catalogsSettled || scrolledRef.current === focusKey) return;
    const el = [...(wrapRef.current?.querySelectorAll<HTMLElement>('[data-rowkey]') ?? [])].find((x) => x.dataset.rowkey === focusKey);
    if (!el) return;
    scrolledRef.current = focusKey;
    const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  });
  const columns: ReportColumn<Row>[] = [
    { ...textCol<Row>('family', 'Family', (r) => FAMILY_SHORT[r.e.sol.family]), num: (r) => r.fam, firstDir: 'asc' },
    { ...textCol<Row>('game', 'Game', (r) => gameLabel(r.e.sol.game)), num: (r) => r.game, firstDir: 'asc' },
    textCol<Row>('fmt', 'Format', (r) => `${FMT_LABEL[r.e.sol.fmt]}${r.e.sol.seats ? ` · ${r.e.sol.seats}-max` : ''}`),
    numCol<Row>('depth', 'Depth', (r) => r.e.sol.depth, (v) => (v == null ? '' : `${v}bb`)),
    textCol<Row>('src', 'Source', (r) => sourceOf(r.e), undefined, { hideXs: true }),
    numCol<Row>('iters', 'Iterations', (r) => r.iters, fmtIters, {
      render: (r) => (r.iters != null
        ? <span className={s.num} title={`${r.iters.toLocaleString('en-US')} iterations (${r.itersFrom === 'manifest' ? 'from the manifest' : 'from the file'})`}>{fmtIters(r.iters)}</span>
        : <span className={s.dimText} title="Stored in the solution file: expand the row to load it">in file</span>),
    }),
    {
      key: 'cert', title: 'Certificate', header: 'Certificate', align: 'left',
      text: (r) => (r.cert ? `${r.cert.label} ${r.cert.value}` : ''),
      render: (r) => (r.cert ? <CertificateBadge cert={r.cert} compact />
        : r.loaded ? <span className={s.dimText}>none</span>
          : pending[r.key] ? <span className={s.dimText} role="status">Loading…</span>
            : <button type="button" className={s.linkBtn} onClick={(e) => { e.stopPropagation(); loadCerts(r.e); set({ expanded: r.key }); }} aria-label={`Load the certificates of ${r.e.file}`}>Load ▸</button>),
    },
    textCol<Row>('caps', 'Notes', (r) => [r.e.caps.postDraw ? 'post-draw modeled' : '', r.e.caps.limp ? 'limps' : '', r.e.sol.family === 'td' ? equivalenceNote(r.e, tdEquivalentKeys(r.key)) : ''].filter(Boolean).join(' · '), undefined, { hideXs: true }),
    numCol<Row>('size', 'Size', (r) => r.e.bytesHint, (v) => (v == null ? '—' : v > 1e6 ? `${(v / 1e6).toFixed(1)} MB` : `${Math.round(v / 1e3)} KB`), { hideXs: true }),
  ];
  return (
    <ReportFrame
      kind="quality" embedded={embedded} subtitle={`${rows.length} solutions in the catalog`}
      metric="s" metricsEnabled={{ s: true, ev: true, eq: true }} players="hero" actions="all" groupBy="family" groupOptions={[{ value: 'family', label: 'Family' }]}
      highlight="none" view="table" sort={p.sort ?? undefined} hide={{ metric: true, players: true, actions: true, groupBy: true, highlight: true, view: true }}
      onChange={(c) => set({ sort: c.sort })}
      filters={{ dims: [{ key: 'family', label: 'Family', options: FAMS.map((f) => ({ value: f, label: FAMILY_LABEL[f] })) }], value: { ...p.filter, family: famFilter }, onChange: (f) => set({ filter: f }) }}
      allRow={null}
      csv={() => toCsv(columns, items)} csvName="mixwiz-solution-quality"
      captions={<>
        <p>Iterations come from the manifests (full-hand trees, real-card solves, each game’s preflop + draw solve); multiway and Triple Draw files carry their own count, shown once the row is loaded.</p>
        <p>Certificates are read from the file when you expand its row or press Load (downloaded once, then cached). Exploitability is what a best response would gain, per hand, against the stored strategy; the expanded row lists every certificate with its explanation.</p>
      </>}
      testId="report-quality"
    >
      <div ref={wrapRef} className={s.focusWrap} data-focus={focusKey ?? undefined}>
        <ReportTable<Row> testId="quality-table" caption="Solution quality" columns={columns} rows={items} sort={p.sort} onSort={(x) => set({ sort: x })} highlight="none"
          selectedKey={selectedKey} onSelect={(r) => set({ expanded: expanded === r.key ? 'none' : r.key })} expanded={expanded}
          renderExpanded={(r) => <Certs entry={r.e} onLoaded={onLoaded} />} empty="Loading the catalogs…" />
      </div>
    </ReportFrame>
  );
}

function Certs({ entry, onLoaded }: { entry: CatalogEntry; onLoaded(key: string, certs: Certificate[]): void }) {
  const res = useSolData(entry.sol);
  const list = res.data?.adapter.certificates ?? null;
  // report the loaded certificates to the table (iterations / headline columns)
  useEffect(() => { if (list) onLoaded(entry.key, list); }, [list, entry.key, onLoaded]);
  return (
    <SolGate res={res} file={entry.file}>
      {(d) => (
        <div className={s.inlineRow}>
          {d.adapter.certificates.length ? d.adapter.certificates.map((c) => <CertificateBadge key={c.id} cert={c} />) : <span className={s.muted}>This file carries no certificate values.</span>}
          <span className={s.muted}>{entry.file}</span>
        </div>
      )}
    </SolGate>
  );
}
