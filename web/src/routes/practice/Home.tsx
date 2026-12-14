// Practice home `#/practice` (SPEC §2.9.1): Continue, Quick start, Mix Wiz packs (generated from the catalog; progress,
// never gated), My drills (+ New, Import, search, tags), Recent sessions ([Review] → Review › Hands of the session).
import { useMemo, useState } from 'react';
import type { Drill, Family, GameSlug } from '@contracts';
import { useCatalog, useMemory, useRouter, useToast } from '@app';
import { decodeDrill, mistakesDeck, newDrillId, normalizeDrill, saveDrill } from '@data';
import { GAMES, familySupports, fmtMinus, gameLabel, sessionKpis } from '@domain';
import { Button, Chip, EmptyState, Modal, Select, TextField } from '@ds';
import { DrillRow } from './DrillList.tsx';
import { packsFor, PRESETS, QS_FAMILY, QS_SITUATION, quickPreset, type QsFamily, type QsSituation } from './presets.ts';
import { readLast } from './lastSession.ts';
import { fmtDate, useDrills, useSessions } from './shared.ts';
import s from './practice.module.css';
import { fmtScore } from '@kit/practice';

function Progress({ n }: { n: number }) {
  const filled = Math.min(4, n);
  return <span className={s.progress} aria-label={`${n} session${n === 1 ? '' : 's'} played`}>{'▰'.repeat(filled)}{'▱'.repeat(4 - filled)}</span>;
}

export default function Home() {
  const { navigate } = useRouter();
  const { memory, set } = useMemory();
  const toast = useToast();
  const catalog = useCatalog(['hu', 'td', 'mw', 'rc']);
  const drills = useDrills();
  const { sessions, loading } = useSessions(200);
  const [qsFamily, setQsFamily] = useState<QsFamily>('hu');
  const [qsSit, setQsSit] = useState<QsSituation>('draw');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const game = memory.game;
  const last = readLast();
  const qs = quickPreset(qsFamily, qsSit, game);

  const has = useMemo(() => ({
    huFull: !catalog.loaded('hu') || catalog.list('hu', { game, src: 'full' }).length > 0,
    huPre: !catalog.loaded('hu') || catalog.list('hu', { game }).length > 0,
    td: !catalog.loaded('td') ? familySupports('td', game) : catalog.list('td', { game }).length > 0,
  }), [catalog, game]);
  const packs = useMemo(() => packsFor(game, has), [game, has]);
  const countFor = (d: Drill | null) => (d ? sessions.filter((x) => x.drill.name === d.name && x.drill.sol.game === d.sol.game).length : 0);

  const deck = mistakesDeck();
  const tags = [...new Set(drills.flatMap((d) => d.tags))].sort();
  const shown = drills.filter((d) => (!query || d.name.toLowerCase().includes(query.toLowerCase())) && (!tag || d.tags.includes(tag)));

  const doImport = () => {
    const d = decodeDrill(importText.trim());
    const n = d ? normalizeDrill(d) : null;
    if (!n) { toast.show({ kind: 'error', title: 'Not a drill', body: 'Paste a base64url drill code or drill JSON.' }); return; }
    const now = Date.now();
    const saved = { ...n, id: newDrillId(n.name), builtIn: undefined, createdAt: now, updatedAt: now };
    saveDrill(saved);
    setImportOpen(false);
    setImportText('');
    toast.show({ kind: 'success', title: `Imported ${saved.name}` });
  };

  return (
    <div className={s.page}>
      <header className={s.homeTop}>
        <h1 className={s.h1}>Practice</h1>
        {last && (
          <Button variant="primary" icon="play" onClick={() => navigate({ area: 'practice', page: 'play', drill: last.drill, seed: last.seed })}>
            Continue “{last.name} · {gameLabel(last.game as GameSlug)}” {last.handNo}{last.total != null ? `/${last.total}` : ''}
          </Button>
        )}
        <div className={s.quick} role="group" aria-label="Quick start">
          <span className={s.dim}>Quick start</span>
          <Select ariaLabel="Game" value={game} options={GAMES.map((g) => ({ value: g.slug, label: g.label }))} onChange={(g) => set({ game: g })} />
          <Select ariaLabel="Format" value={qsFamily} options={QS_FAMILY.map((f) => ({ ...f, disabled: !familySupports(f.value as Family, game), reason: `${gameLabel(game)} has no ${f.label} solution` }))} onChange={(v) => setQsFamily(v as QsFamily)} />
          <Select ariaLabel="Situation" value={qsSit} options={QS_SITUATION} onChange={(v) => setQsSit(v as QsSituation)} />
          <Button variant="primary" disabled={!('id' in qs)} disabledReason={'reason' in qs ? qs.reason : undefined}
            onClick={() => { if ('id' in qs) navigate({ area: 'practice', page: 'play', drill: `preset:${qs.id}@${game}` }); }}>Go</Button>
        </div>
      </header>

      <section className={s.section} aria-labelledby="packs-h">
        <div className={s.sectionHead}><h2 id="packs-h" className={s.h2}>Mix Wiz packs · {gameLabel(game)}</h2><span className={s.dim}>progress, not gated</span></div>
        <div className={s.packs}>
          {packs.hu.map((l) => (
            <button key={l.key} type="button" className={s.pack} disabled={!!l.disabledReason} title={l.disabledReason}
              onClick={() => navigate({ area: 'practice', page: 'play', drill: l.ref })}>
              <span className={s.packLabel}>{l.label}</span>
              <Progress n={countFor(l.drill)} />
              {l.disabledReason && <span className={s.dim}>{l.disabledReason}</span>}
            </button>
          ))}
        </div>
        {packs.td.length > 0 && (
          <div className={s.packs} aria-label="Triple Draw ladder">
            <span className={s.dim}>TD ladder</span>
            {packs.td.map((l) => (
              <button key={l.key} type="button" className={s.packSmall} onClick={() => navigate({ area: 'practice', page: 'play', drill: l.ref })}>
                {l.label} <Progress n={countFor(l.drill)} />
              </button>
            ))}
          </div>
        )}
      </section>

      <section className={s.section} aria-labelledby="drills-h">
        <div className={s.sectionHead}>
          <h2 id="drills-h" className={s.h2}>My drills</h2>
          <Button size="sm" icon="plus" onClick={() => navigate({ area: 'practice', page: 'drill-new' })}>New</Button>
          <Button size="sm" onClick={() => setImportOpen(true)}>Import</Button>
          <div className={s.search}><TextField ariaLabel="Search drills" value={query} onChange={setQuery} placeholder="search…" /></div>
          {tags.map((t) => <Chip key={t} selected={tag === t} onClick={() => setTag(tag === t ? null : t)}>{t}</Chip>)}
          <span className={s.spacer} />
          <Button size="sm" variant="ghost" onClick={() => navigate({ area: 'practice', page: 'drills' })}>All drills ▸</Button>
        </div>
        <ul className={s.drillList}>
          <DrillRow drill={deck} sessions={sessions} refOf="mistakes" />
          {shown.map((d) => <DrillRow key={d.id} drill={d} sessions={sessions} />)}
        </ul>
        {drills.length === 0 && <p className={s.dim}>No drills yet. Start from a preset in <button type="button" className={s.linkBtn} onClick={() => navigate({ area: 'practice', page: 'drills' })}>All drills</button> or build one with New.</p>}
      </section>

      <section className={s.section} aria-labelledby="recent-h">
        <div className={s.sectionHead}>
          <h2 id="recent-h" className={s.h2}>Recent sessions</h2>
          <span className={s.spacer} />
          <Button size="sm" variant="ghost" onClick={() => navigate({ area: 'practice', page: 'sessions' })}>All sessions ▸</Button>
          <Button size="sm" variant="ghost" icon="chart" onClick={() => navigate({ area: 'practice', page: 'stats' })}>Stats</Button>
        </div>
        {!loading && sessions.length === 0 ? (
          <EmptyState icon="play" title="No sessions yet" body="Play a pack level or a drill; finished hands appear here and in Review." />
        ) : (
          <ul className={s.sessionList}>
            {sessions.slice(0, 5).map((x) => {
              const k = sessionKpis(x);
              return (
                <li key={x.id} className={s.sessionRow}>
                  <span className={s.mono}>{fmtDate(x.startedAt)}</span>
                  <span className={s.sessionName}>{x.drill.name}</span>
                  <span><span className={s.mono}>{x.hands}</span> hands</span>
                  <span>Score <span className={s.mono}>{fmtScore(k.score)}</span></span>
                  <span className={s.hideXs}>Freq diff <span className={s.mono}>{k.avgFreqDiff == null ? '–' : `${(k.avgFreqDiff * 100).toFixed(1)}%`}</span></span>
                  <span className={s.hideXs}>EV loss <span className={s.mono}>{fmtMinus(k.evLossPer100, 1)}</span> bb/100 dec</span>
                  <Button size="sm" onClick={() => navigate({ area: 'review', page: 'hands', params: { f: `session:${x.id}` } })}>Review</Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Modal open={importOpen} title="Import a drill" size="md" onClose={() => setImportOpen(false)}
        footer={<><Button onClick={() => setImportOpen(false)}>Cancel</Button><Button variant="primary" onClick={doImport} disabled={!importText.trim()} disabledReason="Paste a drill first">Import</Button></>}>
        <TextField ariaLabel="Drill code" mono value={importText} onChange={setImportText} placeholder="base64url drill code or JSON" onEnter={doImport} />
      </Modal>
      <p className="visually-hidden">{PRESETS.length} built-in presets</p>
    </div>
  );
}
