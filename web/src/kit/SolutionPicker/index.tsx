// SolutionPicker (SPEC §2.2.1, `O`): modal with family / game / format / seats / source facets, a sortable table of the
// catalog's solutions (Depth, Source, Capabilities, Iter, Certificate, Size; default depth descending) and a preview.
// Rows come only from catalogs; unavailable facet combinations are disabled with a reason. Keyboard: ↑/↓ rows,
// ←/→ family, digits type-ahead depth, Enter opens. Owner: WP2.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Family, Fmt, GameSlug, HuSrc, SolutionId, SolutionPickerProps } from '@contracts';
import { usePrefs } from '@app';
import { certIndexLoaded, ensureCertIndex, indexedCertificates } from '@data';
import { Button, Icon, Kbd, Modal } from '@ds';
import { FAMILIES, FAMILY_GLYPH, FAMILY_LABEL, FMT_LABEL, GAMES, familySupports, gameLabel, huSizesLegend, huSizesOf, solutionKey } from '@domain';
import { CertificateBadge } from '@kit/honest';
import { fmtBytes } from '../StatusBar/index.tsx';
import { nearestDepth } from '../HopBar/hop.ts';
import { pickerRows, sortRows, type PickerFacets, type PickerRow, type SortKey } from './rows.ts';
import s from './SolutionPicker.module.css';

const FAMILY_ORDER: Family[] = ['hu', 'mw', 'rc', 'td'];
const SEATS = [3, 4, 5, 6, 7, 8];

function fmtIter(n: number | null): string {
  if (n == null) return '—';
  if (n >= 1e6) return `${n / 1e6}M`;
  if (n >= 1e3) return `${n / 1e3}k`;
  return String(n);
}

function facetsFrom(sol: SolutionId): PickerFacets {
  return { family: sol.family, game: sol.game, fmt: sol.fmt, seats: sol.seats ?? 6, src: sol.src ?? 'full' };
}

function Preview({ row, f }: { row: PickerRow | null; f: PickerFacets }) {
  if (!row) return <div className={s.preview}><p className={s.pNote}>No solution for this combination.</p></div>;
  const sol = row.sol;
  const fam = sol.family;
  const lines: string[] = [];
  const caps = row.entryCaps ?? {};
  const sizes = huSizesOf(caps.sizes);
  const sizeLine = `${sizes.fromFile ? 'Sizes (from the file)' : 'Sizes'}: ${huSizesLegend(sizes, sol.depth)}`;
  if (fam === 'hu' && sol.src === 'full') {
    lines.push('Full hand tree: pre-draw → draw → post-draw. 200,000 CFR+ iterations.');
    lines.push(`${sizeLine}; post-draw bets 25 / 50 / 75 / 100 / 150% pot.`);
  } else if (fam === 'hu') {
    lines.push('Preflop + draw solve (RangeFile): preflop spots and the single-raised-pot draw. 60,000 CFR+ iterations.');
    lines.push(`${caps.limp ? 'Limp lines included' : 'No limp lines in this file'}${caps.openJam ? '; open-jam offered' : ''}. ${caps.postDraw ? 'A post-draw betting round is modeled.' : 'No post-draw betting in this file: the hand is checked down after the draw.'}`);
    lines.push(`${sizeLine}.`);
  } else if (fam === 'mw') {
    lines.push(caps.postDrawBvb
      ? `Multiway preflop tree, ${sol.seats}-max: every seat, in-band open sizes per seat, capped raise ladder, ≤ 3 players to the draw. Blind-vs-blind pots (limped or raised) continue to a draw and one post-draw betting round; every other pot ends at an all-in draw-equity leaf.`
      : `Multiway preflop tree, ${sol.seats}-max: every seat, capped raise ladder, ≤ 3 players to the draw, then an all-in draw-equity leaf.`);
    if (caps.limp) lines.push('The small blind may complete (limp) when folded to; no other seat limps.');
    if (caps.openJam) lines.push('Every seat may also open-jam when first in.');
    lines.push('External-sampling MCCFR. A strong approximation, not a certified equilibrium.');
  } else if (fam === 'rc') {
    lines.push('Real-card heads-up (snow): MCCFR over real cards with card removal and a blocker-tier abstraction.');
    lines.push(`Preflop and draw strategy plus snow / blocker reports; no per-class EV.${caps.limp ? ' Limp lines included; how often and with which hands the opener limps differs from the class-level file (Library › About).' : ''}${caps.openJam ? ' Open-jam offered.' : ''}`);
  } else {
    lines.push('Fixed-limit heads-up triple draw (cap 3). One modeled draw; later draws are pat-only.');
    lines.push('Cash 25–200bb share one strategy; MTT 20–100bb share one; MTT 10bb differs.');
  }
  lines.push(sol.fmt === 'mtt' ? 'Blinds 0.5/1 · MTT: 1.5bb BB ante (dead).' : 'Blinds 0.5/1.');
  return (
    <div className={s.preview} data-test="picker-preview">
      <div className={s.pTitle}>{gameLabel(sol.game)} {FAMILY_LABEL[fam]}{fam === 'mw' ? ` ${sol.seats}-max` : ''}</div>
      <div className={s.pSub}>{FMT_LABEL[sol.fmt]} {sol.depth}bb{fam === 'hu' ? ` · ${row.source}` : ''}</div>
      {lines.map((l, i) => <p key={i} className={s.pLine}>{l}</p>)}
      {row.cert && <div className={s.pCert}><CertificateBadge cert={row.cert} /></div>}
      {f.family === 'td' && <p className={s.pNote}>Depth barely matters in fixed limit: the equivalence is verified by hash at load.</p>}
      <p className={s.pKey}><span className={s.mono}>{solutionKey(sol)}</span></p>
    </div>
  );
}

export function SolutionPicker({ open, initial, catalog, certificatesSeen, onOpen, onClose }: SolutionPickerProps) {
  const { prefs, set } = usePrefs();
  const [f, setF] = useState<PickerFacets>(() => facetsFrom(initial));
  const [sel, setSel] = useState<number>(initial.depth);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'depth', dir: 'desc' });
  const typed = useRef<{ buf: string; at: number }>({ buf: '', at: 0 });
  const tableRef = useRef<HTMLDivElement>(null);

  // reset to the current solution whenever the picker opens
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setF(facetsFrom(initial)); setSel(initial.depth); }
  }

  const famLoaded = catalog.loaded(f.family);
  const fmts: Fmt[] = famLoaded ? catalog.fmts(f.family, f.game, f.family === 'mw' ? f.seats : undefined) : ['cash', 'mtt'];
  const seatsAvail = famLoaded && f.family === 'mw' ? catalog.seats(f.game) : SEATS;
  // certificate index (generated/certs.json): loaded lazily the first time the picker opens
  const [certIdx, setCertIdx] = useState(certIndexLoaded);
  useEffect(() => {
    if (!open || certIdx) return;
    let live = true;
    void ensureCertIndex().then(() => { if (live) setCertIdx(certIndexLoaded()); });
    return () => { live = false; };
  }, [open, certIdx]);
  const rows = useMemo(() => sortRows(pickerRows(catalog, f, certificatesSeen, certIdx ? indexedCertificates : undefined), sort.key, sort.dir), [catalog, f, certificatesSeen, sort, certIdx]);
  const selRow = rows.find((r) => r.depth === sel) ?? null;

  // keep the selection valid when the facets change
  useEffect(() => {
    if (!rows.length) return;
    if (!rows.some((r) => r.depth === sel)) {
      const d = nearestDepth(rows.map((r) => r.depth), sel);
      if (d != null) setSel(d);
    }
  }, [rows, sel]);

  const update = (p: Partial<PickerFacets>) => {
    setF((prev) => {
      const next = { ...prev, ...p };
      if (!familySupports(next.family, next.game)) next.game = 'deuce';
      if (catalog.loaded(next.family)) {
        if (next.family === 'mw') {
          const ss = catalog.seats(next.game);
          if (ss.length && !ss.includes(next.seats)) next.seats = ss.includes(6) ? 6 : ss[ss.length - 1];
        }
        const fm = catalog.fmts(next.family, next.game, next.family === 'mw' ? next.seats : undefined);
        if (fm.length && !fm.includes(next.fmt)) next.fmt = fm[0];
      }
      return next;
    });
  };

  const openRow = (r: PickerRow | null) => { if (r) onOpen(r.sol); };

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox') return;
    const idx = rows.findIndex((r) => r.depth === sel);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = rows[Math.max(0, Math.min(rows.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n) setSel(n.depth);
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(t.closest('[role="radiogroup"]'))) {
      e.preventDefault();
      const i = FAMILY_ORDER.indexOf(f.family);
      update({ family: FAMILY_ORDER[(i + (e.key === 'ArrowRight' ? 1 : -1) + 4) % 4] });
    } else if (e.key === 'Enter' && t.tagName !== 'BUTTON') {
      e.preventDefault();
      openRow(selRow);
    } else if (/^[0-9]$/.test(e.key)) {
      const now = performance.now();
      const buf = (now - typed.current.at < 900 ? typed.current.buf : '') + e.key;
      typed.current = { buf, at: now };
      const hit = rows.find((r) => String(r.depth).startsWith(buf));
      if (hit) setSel(hit.depth);
    }
  };

  const th = (key: SortKey, label: string, cls?: string) => {
    const active = sort.key === key;
    return (
      <th className={cls} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={s.th} onClick={() => setSort((p) => ({ key, dir: p.key === key && p.dir === 'desc' ? 'asc' : 'desc' }))}>
          {label}
          <span className={s.sortGlyph} aria-hidden>{active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
        </button>
      </th>
    );
  };

  const footer = (
    <div className={s.footer}>
      <label className={s.check}>
        <input type="checkbox" checked={prefs.showPickerOnStudy} onChange={(e) => set({ showPickerOnStudy: e.target.checked })} />
        Show when entering Study
      </label>
      <span className={s.keys}><Kbd keys={['ArrowUp']} /><Kbd keys={['ArrowDown']} /> rows · <Kbd keys={['ArrowLeft']} /><Kbd keys={['ArrowRight']} /> family · digits depth</span>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" kbd="Enter" disabled={!selRow} onClick={() => openRow(selRow)}>Open</Button>
    </div>
  );

  return (
    <Modal open={open} title="Choose a solution" size="xl" onClose={onClose} footer={footer} initialFocus="[data-picker-table]">
      <div className={s.body} onKeyDown={onKey} data-test="solution-picker">
        <div className={s.facets}>
          <div className={s.famRow}>
            {(['Single draw', 'Triple draw'] as const).map((grp) => (
              <div key={grp} className={s.famGroup}>
                <span className={s.facetLabel}>{grp}</span>
                <div className={s.famBtns}>
                  {FAMILY_ORDER.filter((x) => (x === 'td') === (grp === 'Triple draw')).map((fam) => (
                    <button key={fam} type="button" className={s.fam} aria-pressed={f.family === fam} data-test={`picker-family-${fam}`} onClick={() => update({ family: fam })}>
                      <span className={s.famGlyph} aria-hidden>{FAMILY_GLYPH[fam]}</span>{FAMILY_LABEL[fam]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className={s.facetRow}>
            <span className={s.facetLabel}>Game</span>
            <div className={s.chips}>
              {GAMES.map((g) => {
                const ok = familySupports(f.family, g.slug) && (!famLoaded || catalog.games(f.family).includes(g.slug));
                const reason = g.slug === 'badugi' ? 'Badugi: Triple Draw only' : `${g.label}: no ${FAMILY_LABEL[f.family]} solutions`;
                return (
                  <button key={g.slug} type="button" className={s.chip} aria-pressed={f.game === g.slug} aria-disabled={!ok || undefined}
                    title={ok ? g.label : reason} onClick={() => { if (ok) update({ game: g.slug as GameSlug }); }}>
                    {g.label}{!ok && <span className={s.na}> ⌀</span>}
                  </button>
                );
              })}
            </div>
            <span className={s.facetLabel}>Format</span>
            <div className={s.chips}>
              {(['cash', 'mtt'] as Fmt[]).map((fm) => {
                const ok = fmts.includes(fm);
                const what = f.family === 'mw' ? `${gameLabel(f.game)} ${f.seats}-max` : gameLabel(f.game);
                return (
                  <button key={fm} type="button" className={s.chip} aria-pressed={f.fmt === fm} aria-disabled={!ok || undefined}
                    title={ok ? FMT_LABEL[fm] : `${what}: ${fm === 'cash' ? 'MTT' : 'Cash'} only`} onClick={() => { if (ok) update({ fmt: fm }); }}>
                    {FMT_LABEL[fm]}
                  </button>
                );
              })}
            </div>
          </div>
          {f.family === 'mw' && (
            <div className={s.facetRow}>
              <span className={s.facetLabel}>Seats</span>
              <div className={s.chips}>
                {SEATS.map((n) => {
                  const ok = seatsAvail.includes(n);
                  const fm = famLoaded && ok ? catalog.fmts('mw', f.game, n) : [];
                  const tag = fm.length === 1 ? (fm[0] === 'mtt' ? 'MTT only' : 'Cash only') : '';
                  return (
                    <button key={n} type="button" className={s.chip} aria-pressed={f.seats === n} aria-disabled={!ok || undefined}
                      title={ok ? `${n}-max${tag ? ` · ${tag}` : ''}` : `No ${gameLabel(f.game)} ${n}-max solutions`} onClick={() => { if (ok) update({ seats: n }); }}>
                      {n}{tag && <span className={s.tagMini}>{tag}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {f.family === 'hu' && (
            <div className={s.facetRow}>
              <span className={s.facetLabel}>Source</span>
              <div className={s.chips}>
                {(['full', 'pre'] as HuSrc[]).map((src) => (
                  <button key={src} type="button" className={s.chip} aria-pressed={f.src === src} onClick={() => update({ src })}
                    title={src === 'full' ? 'Full-hand tree (Cash 50–200, MTT 50–100)' : 'Preflop + draw solve (every depth)'}>
                    {src === 'full' ? 'Full hand' : 'Preflop + draw'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className={s.main}>
          <div className={s.tableWrap} ref={tableRef} tabIndex={0} data-picker-table="" data-roving="" aria-label="Solutions">
            {!famLoaded ? (
              <div className={s.loading}><span className={s.spinner} aria-hidden /> Loading the {FAMILY_LABEL[f.family]} catalog…</div>
            ) : rows.length === 0 ? (
              <div className={s.loading}><Icon name="info" /> No solutions for this combination.</div>
            ) : (
              <table className={s.table}>
                <thead>
                  <tr>
                    {th('depth', 'Depth', s.num)}
                    {th('source', 'Source')}
                    <th>Capabilities</th>
                    {th('iter', 'Iter', `${s.num} ${s.hideXs}`)}
                    {th('cert', 'Certificate', s.hideXs)}
                    {th('size', 'Size', s.num)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} aria-selected={r.depth === sel} data-test={`picker-row-${r.depth}`} onClick={() => setSel(r.depth)} onDoubleClick={() => openRow(r)}>
                      <td className={`${s.num} ${s.depthCell}`}>{r.depth === sel && <span className={s.selMark} aria-hidden>▶</span>}{r.depth}bb</td>
                      <td>{r.source}{r.note && <div className={s.rowNote}>{r.note}</div>}</td>
                      <td>
                        <span className={s.caps}>
                          {r.caps.length ? r.caps.map((c) => <abbr key={c.glyph} title={c.title} className={s.cap}>{c.glyph}</abbr>) : '—'}
                        </span>
                      </td>
                      <td className={`${s.num} ${s.hideXs}`}>{fmtIter(r.iterations)}</td>
                      <td className={`${s.certCell} ${s.hideXs}`}>{r.cert ? <CertificateBadge cert={r.cert} compact /> : <span className={s.dim} title="No certificate in the index for this file: it fills after the file has loaded once">open to load</span>}</td>
                      <td className={s.num}>{r.bytes != null ? fmtBytes(r.bytes) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <Preview row={selRow} f={f} />
        </div>
        {f.family === 'td' && <p className={s.eqNote}>Cash 25–200bb share one strategy; MTT 20–100bb share one; MTT 10bb differs.</p>}
        <p className={s.families} aria-hidden>{FAMILIES.length} families · capability glyphs: F full tree · L limp lines · PD post-draw betting · ≡ triple draw · RC real cards · ε per-seat best response</p>
      </div>
    </Modal>
  );
}
