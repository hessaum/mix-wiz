// Draw toolkit fixtures (`#/?gallery=1&kit=draw[&only=<id>]`; localStorage `wp4.fixture.only` also selects one, SPEC §7.3; WP4). Real data: the deuce hu/full cash-100
// tree (WP0b adapter) with a fixture DeriveApi, the card model, class_examples_draws and the `.bin` hand tables read on
// the main thread (createFixtureDrawSource) until the worker handlers land. `only=<id>` renders one fixture.
import { useMemo, useState, type ReactNode } from 'react';
import type { NodeInfo, StudyCtx } from '@contracts';
import { Banner, Skeleton } from '@ds';
import { CatchMap } from '../CatchMap.tsx';
import { DrawLabDrawer } from '../DrawLabDrawer.tsx';
import { DrawMakes } from '../DrawMakes.tsx';
import { DrawMatchupGrid } from '../DrawMatchupGrid.tsx';
import { DrawToolkit } from '../DrawToolkit.tsx';
import { KeptCores } from '../KeptCores.tsx';
import { OppDrawSelector } from '../OppDrawSelector.tsx';
import { OppSensitivity } from '../OppSensitivity.tsx';
import { PublicDrawBanner } from '../PublicDrawBanner.tsx';
import { StudyCatchMap } from '../StudyCatchMap.tsx';
import { createFixtureDrawSource } from '../fixtureSource.ts';
import { buildCatchCells } from '../logic/catchMap.ts';
import { cardId, parseHand } from '../logic/cards.ts';
import { DrawSourceProvider, useAsync, useDrawSource } from '../source.tsx';
import { useFixtureStudy } from './study.ts';
import s from './fixtures.module.css';

const SOL = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' } as const;
const HAND = parseHand('8s5d4c3hKs') ?? [];

function only(): string | null {
  const q = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(q).get('only') ?? window.localStorage.getItem('wp4.fixture.only');
}

function Fx({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  const o = only();
  if (o && o !== id) return null;
  return (
    <section className={s.fx} id={`fx-${id}`} data-fixture={id}>
      <div className={s.fxHead}><h2 className={s.fxTitle}>{title}</h2>{note && <span className={s.fxNote}>{note}</span>}</div>
      <div className={s.frame}>{children}</div>
    </section>
  );
}

function WithCtx({ line, pinnedRow, children }: { line: string[]; pinnedRow?: string; children: (ctx: StudyCtx, line: string[]) => ReactNode }) {
  const st = useFixtureStudy(SOL, line, pinnedRow);
  if (st.status === 'error') return <Banner kind="error" title="Fixture tree unavailable" body={st.error} />;
  if (!st.ctx) return <Skeleton shape="line" rows={6} />;
  return <>{children(st.ctx, st.line)}</>;
}

function Line({ line }: { line: string[] }) {
  return <span className={s.readout} data-test="fixture-line">line: <b>{line.join('-') || '(root)'}</b></span>;
}


/** Static banner states (no tree): the three wordings, prob-0 chip, the rc partial selector and the hu/pre note. */
function StaticBanners() {
  const base = (actor: { seat: number; label: string }, kind: 'draw' | 'bet', position: 'IP' | 'OOP', history: NodeInfo['drawHistory']): NodeInfo => ({
    node: {
      id: 'x', street: kind === 'draw' ? 'draw1' : 'bet1', kind, actor, potBb: 5.5, toCallBb: 0, rows: [], strategy: [], ev: null, rowStatus: [], notes: [],
      actions: kind === 'draw'
        ? [0, 1, 2, 3].map((k) => ({ key: k ? `d${k}` : 'pat', token: k ? `d${k}` : 'p', label: k ? `Draw ${k}` : 'Pat', short: k ? `D${k}` : 'Pat', family: 'draw' as const, level: k, sizeBb: null, potPct: null, srcIdx: k, child: { state: 'node' as const, id: null } }))
        : [{ key: 'check', token: 'x', label: 'Check', short: 'X', family: 'passive' as const, level: 0, sizeBb: null, potPct: null, srcIdx: 0, child: { state: 'node' as const, id: null } }],
    },
    offPath: 'on', actorLabel: actor.label, position, potBb: 5.5, toCallBb: 0, potOdds: null, effStackBb: 100, drawHistory: history, reachBySeat: [], anteNote: false,
  });
  const bb = { seat: 1, label: 'BB' };
  const lp = { seat: 0, label: 'LP' };
  const [k, setK] = useState<0 | 1 | 2 | 3>(2);
  return (
    <>
      <PublicDrawBanner info={base(bb, 'draw', 'OOP', [])} selectors={[]} />
      <PublicDrawBanner info={base(lp, 'draw', 'IP', [{ seat: 1, label: 'BB', draws: [k] }])}
        selectors={[{ seat: 1, probs: [0, 0, 0.399, 0.601], current: k, onSelect: setK }]} />
      <PublicDrawBanner info={base(bb, 'bet', 'OOP', [{ seat: 1, label: 'BB', draws: [2] }, { seat: 0, label: 'LP', draws: [0] }])} selectors={[]} />
      <PublicDrawBanner info={base(lp, 'draw', 'IP', [{ seat: 1, label: 'BB', draws: [k] }])}
        selectors={[{ seat: 1, probs: [0.31, 0.22, 0.29, 0.18], current: k, partial: true, onSelect: setK }]}
        partialPat={{ pat: [0.62, 0.41, 0.27, 0.19][k], who: 'LP', vsLabel: `vs ${k === 0 ? 'Pat' : `D${k}`}` }} />
      <PublicDrawBanner info={base(lp, 'draw', 'IP', [])} selectors={[]} note="Single-raised pot only. LP's draw is averaged over BB's draw count." />
    </>
  );
}

/** 52-cell Catch map (suits matter) for High, from the real hand tables; no solver mix (no tree in this fixture). */
function HighCatch() {
  const source = useDrawSource();
  const hand = useMemo(() => parseHand('AhKhQhJh2c') ?? [], []);
  const keep = hand.slice(0, 4);
  const res = useAsync('high-catch', async () => {
    const used = new Set(hand.map(cardId));
    const live = Array.from({ length: 52 }, (_, i) => i).filter((i) => !used.has(i));
    const tiers = await source.postTiers('high', live.map((c) => [...keep.map(cardId), c]));
    return new Map(live.map((c, i) => [c, tiers[i]]));
  });
  if (!res.data) return <Skeleton shape="line" rows={4} />;
  const cells = buildCatchCells({ game: 'high', hand, dead: [], tierOf: (id) => res.data!.get(id) ?? null, mixOf: () => null, equityOf: () => null });
  return <CatchMap game="high" hand={hand} keep={keep} dead={[]} cells={cells} actions={null} equityBefore={null} tag="exact outcome · model equity" title="Catch map · High (52 cells)" />;
}

function LabButton({ ctx }: { ctx: StudyCtx }) {
  const [open, setOpen] = useState(only() === 'lab');
  return (
    <>
      <button type="button" className={s.readout} onClick={() => setOpen(true)} data-test="open-draw-lab">Open Draw Lab for 8s5d4c3hKs</button>
      <DrawLabDrawer game="deuce" hand={HAND} ctx={ctx} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Fixtures() {
  const [cum, setCum] = useState(false);
  const [opened, setOpened] = useState<string>('');
  return (
    <div className={s.page} data-test="draw-fixtures">
      <h1 className={s.h1}>Draw toolkit</h1>
      <p className={s.lead}>Deuce heads-up full tree, cash 100bb. Line r-c is the BB draw; r-c-d2 the LP draw after BB drew 2. Exact hand 8s5d4c3hKs (1-card draw to 8).</p>

      <Fx id="banner" title="PublicDrawBanner" note="OOP · IP (prob-0 chips) · post-draw · rc partial · hu/pre note">
        <StaticBanners />
      </Fx>

      <Fx id="selector" title="OppDrawSelector (live)" note="Shift+↑/↓ rewrites BB's draw token">
        <WithCtx line={['r', 'c', 'd2']}>{(ctx, line) => (<><Line line={line} /><OppDrawSelector ctx={ctx} /></>)}</WithCtx>
      </Fx>

      <Fx id="selector-post" title="OppDrawSelector at a post-draw node" note="Shift+↑/↓ opponent · Shift+←/→ own draw">
        <WithCtx line={['r', 'c', 'd2', 'd1']}>{(ctx, line) => (<><Line line={line} /><OppDrawSelector ctx={ctx} /></>)}</WithCtx>
      </Fx>

      <Fx id="matchup" title="DrawMatchupGrid" note="roving keys + Enter">
        <WithCtx line={['r', 'c']}>{(ctx) => (
          <>
            <DrawMatchupGrid adapter={ctx.adapter} derive={ctx.derive} oopDrawNodeId={ctx.node.id} onOpen={(t) => setOpened(t.join('-'))} />
            <span className={s.readout} data-test="matchup-opened">opened: <b>{opened || '—'}</b></span>
          </>
        )}</WithCtx>
      </Fx>

      <Fx id="sensitivity" title="OppSensitivity" note="class Pat 10 at the LP draw">
        <WithCtx line={['r', 'c', 'd2']}>{(ctx) => <OppSensitivity adapter={ctx.adapter} path={ctx.path} rowKey="pat10" derive={ctx.derive} />}</WithCtx>
      </Fx>

      <Fx id="makes" title="What this draw makes" note="model (class) and exact (hand)">
        <WithCtx line={['r', 'c', 'd2']}>{(ctx) => (
          <div className={s.row}>
            <DrawMakes game="deuce" rowKey="draw1_8" cardModel={ctx.adapter.cardModel!} cumulative={cum} onCumulative={setCum} classes={ctx.adapter.rowsFor('pre').map((r) => r.key)} activeK={1} />
            <DrawMakes game="deuce" rowKey="draw1_8" cardModel={ctx.adapter.cardModel!} hand={HAND} cumulative={cum} onCumulative={setCum} classes={ctx.adapter.rowsFor('pre').map((r) => r.key)} activeK={1} />
          </div>
        )}</WithCtx>
      </Fx>

      <Fx id="catch" title="Catch map (Study)" note="8s5d4c3hKs at the LP draw · 1-card cores">
        <WithCtx line={['r', 'c', 'd2']} pinnedRow="draw1_8">{(ctx) => <StudyCatchMap ctx={ctx} hand={HAND} />}</WithCtx>
      </Fx>

      <Fx id="catch-high" title="Catch map · suits split">
        <HighCatch />
      </Fx>

      <Fx id="cores" title="KeptCores" note="draw1_8 · and Badugi (none)">
        <KeptCores game="deuce" rowKey="draw1_8" k={1} label="1-card draw to 8" />
        <KeptCores game="badugi" rowKey="b4_7" k={0} />
      </Fx>

      <Fx id="toolkit" title="DrawToolkit (Detail › Hand composite)" note="Draw Lab opens from its button (D is Study's)">
        <WithCtx line={['r', 'c', 'd2']} pinnedRow="draw1_8">{(ctx) => <DrawToolkit ctx={ctx} rowKey="draw1_8" hand={HAND} />}</WithCtx>
      </Fx>

      <Fx id="lab" title="Draw Lab drawer">
        <WithCtx line={['r', 'c', 'd2']} pinnedRow="draw1_8">{(ctx) => <LabButton ctx={ctx} />}</WithCtx>
      </Fx>

      <Fx id="states" title="Loading and error states">
        <DrawSourceProvider source={createFixtureDrawSource({ delayMs: 600_000 })}>
          <KeptCores game="deuce" rowKey="pat8" k={0} label="Pat 8 (loading)" />
        </DrawSourceProvider>
        <DrawSourceProvider source={createFixtureDrawSource({ fail: { classExampleDraws: 'File not available: class_examples_draws.json' } })}>
          <KeptCores game="deuce" rowKey="pat8" k={0} label="Pat 8 (error)" />
        </DrawSourceProvider>
      </Fx>
    </div>
  );
}

export default function DrawFixtures() {
  const source = useMemo(() => createFixtureDrawSource(), []);
  return (
    <DrawSourceProvider source={source}>
      <Fixtures />
    </DrawSourceProvider>
  );
}
