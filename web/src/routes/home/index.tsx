// Home `#/` (§2.1): Continue cards (last Study line per family, last drill, last Lab run, last reviewed hand), or on
// first run a "Start here" card (game chips, [Study a spot], [Quick drill], [Equity Lab]); game chips (memory.game);
// the four family cards (disabled with a reason when the game lacks the family); coverage at a glance. Owner: WP7.
import { useEffect, useState } from 'react';
import type { Drill, Family, GameSlug, HandRecord, Memory, Route, SessionRecord } from '@contracts';
import { useHistoryStore, useMemory, useRouter } from '@app';
import { listDrills } from '@data';
import { CLASS_CATALOG, FAMILIES, FAMILY_LABEL, GAMES, familySupports, fmtMinus, gameLabel } from '@domain';
import { Chip, Icon } from '@ds';
import { CoverageTable } from '@kit/honest';
import { describeLabHash, describeStudyHash, drillProgress, familySolution, isFirstRun, studyRoute } from './home.ts';
import s from './Home.module.css';

const FAMILY_BLURB: Record<Family, string> = {
  hu: 'Late position vs the big blind: open, limp and open-jam where the file offers them, the draw and post-draw betting.',
  mw: 'Every seat of 6- to 8-max (and short-handed MTT): opens, defends and 3-bets.',
  rc: 'Real cards: card removal, blocker tiers and snow / break rates.',
  td: 'Fixed-limit triple draw heads-up: streets, draws and betting.',
};
const FAMILY_ICON: Record<Family, 'family-hu' | 'family-mw' | 'family-rc' | 'family-td'> = { hu: 'family-hu', mw: 'family-mw', rc: 'family-rc', td: 'family-td' };

function firstOneCardClass(game: GameSlug): string | null {
  return CLASS_CATALOG[game]?.find((c) => c.slug.startsWith('draw1_'))?.slug ?? null;
}

export default function HomeRoute() {
  const { memory, set } = useMemory();
  const { href } = useRouter();
  const game = memory.game;
  const first = isFirstRun(memory);
  return (
    <div className={s.page} data-test="home">
      <header className={s.hero}>
        <h1 className={s.h1}>Mix Wiz</h1>
        <p className={s.lead}>Draw-poker solutions you can study, drill and review: heads-up, multiway, real-card and triple draw.</p>
      </header>

      <section className={s.section} aria-labelledby="home-game">
        <h2 id="home-game" className={s.h2}>Game</h2>
        <div className={s.chips} role="group" aria-label="Choose the game">
          {GAMES.map((g) => <Chip key={g.slug} selected={g.slug === game} onClick={() => set({ game: g.slug })}>{g.label}</Chip>)}
        </div>
      </section>

      {first ? <StartHere game={game} /> : <Continue memory={memory} />}

      <section className={s.section} aria-labelledby="home-families">
        <h2 id="home-families" className={s.h2}>Study {gameLabel(game)}</h2>
        <div className={s.families}>
          {FAMILIES.map((f) => {
            const ok = familySupports(f, game);
            const body = (
              <>
                <span className={s.famHead}><Icon name={FAMILY_ICON[f]} /> <strong>{FAMILY_LABEL[f]}</strong></span>
                <span className={s.famBlurb}>{ok ? FAMILY_BLURB[f] : `${gameLabel(game)} has no ${FAMILY_LABEL[f]} solutions.`}</span>
              </>
            );
            return ok
              ? <a key={f} className={s.famCard} href={href(studyRoute(familySolution(f, game), []))} data-test={`family-${f}`}>{body}</a>
              : <div key={f} className={`${s.famCard} ${s.famOff}`} aria-disabled="true" title={`${gameLabel(game)} has no ${FAMILY_LABEL[f]} solutions`} data-test={`family-${f}`}>{body}</div>;
          })}
        </div>
      </section>

      <section className={s.section} aria-labelledby="home-coverage">
        <div className={s.sectionHead}>
          <h2 id="home-coverage" className={s.h2}>Coverage at a glance</h2>
          <a className={s.more} href={href({ area: 'library', page: 'catalog' })}>Library <Icon name="chevron-right" /></a>
        </div>
        <CoverageTable compact />
      </section>
    </div>
  );
}

function StartHere({ game }: { game: GameSlug }) {
  const { href, navigate } = useRouter();
  const g: GameSlug = game === 'badugi' ? 'deuce' : game;
  const cls = firstOneCardClass(g);
  const study: Route = { ...studyRoute({ family: 'hu', game: g, fmt: 'cash', depth: 100, src: 'full' }, ['r', 'c', 'd2'], cls) };
  const labGame = CLASS_CATALOG[game]?.some((c) => c.slug === 'pat8') && CLASS_CATALOG[game]?.some((c) => c.slug === 'draw1_7') ? game : 'deuce';
  const lab: Route = { area: 'lab', page: 'equity', params: { g: labGame, p1: 'c:pat8', p2: 'c:draw1_7', dr: '1' } };
  const drill: Route = { area: 'practice', page: 'play', drill: 'preset:hu-draw-srp' };
  return (
    <section className={`${s.section} ${s.start}`} aria-labelledby="home-start" data-test="start-here">
      <h2 id="home-start" className={s.h2}>Start here</h2>
      <p className={s.p}>Pick a game above, then try one of these. Everything opens on a real spot from the solutions.</p>
      <div className={s.startGrid}>
        <a
          className={s.startCard}
          href={href(study)}
          data-test="start-study"
          // the router's entry marker starts the Study coach-mark tour (§2.1)
          onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigate(study, { entry: 'start-here' }); } }}
        >
          <span className={s.startStep}>1</span>
          <strong>Study a spot</strong>
          <span className={s.cardSub}>{gameLabel(g)} heads-up, single-raised pot: how a {cls ? CLASS_CATALOG[g].find((c) => c.slug === cls)?.label.toLowerCase() : 'one-card draw'} plays after the big blind draws two.</span>
        </a>
        <a className={s.startCard} href={href(drill)} data-test="start-drill">
          <span className={s.startStep}>2</span>
          <strong>Quick drill</strong>
          <span className={s.cardSub}>Twenty draw decisions in single-raised pots, graded against the solution.</span>
        </a>
        <a className={s.startCard} href={href(lab)} data-test="start-lab">
          <span className={s.startStep}>3</span>
          <strong>Equity Lab</strong>
          <span className={s.cardSub}>Pat 8 vs a one-card draw to 7: who is ahead, and by how much.</span>
        </a>
      </div>
    </section>
  );
}

function Continue({ memory }: { memory: Memory }) {
  const { href } = useRouter();
  const store = useHistoryStore();
  const [hand, setHand] = useState<HandRecord | null>(null);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!(await store.available())) return;
        const [[h], ss] = await Promise.all([store.listHands({ limit: 1 }), store.listSessions(200)]);
        if (!alive) return;
        if (h) setHand(h);
        setSessions([...ss].sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt)));
      } catch { /* history unavailable */ }
    })();
    return () => { alive = false; };
  }, [store]);
  const drills = listDrills().sort((a, b) => b.updatedAt - a.updatedAt);
  // the last drill: the most recently played one, else the most recently saved one
  const lastPlayed: Drill | null = sessions[0]?.drill ?? null;
  const lastDrill: Drill | null = (lastPlayed && (drills.find((d) => d.id === lastPlayed.id) ?? lastPlayed)) ?? drills[0] ?? null;
  const progress = lastDrill ? drillProgress(sessions.filter((x) => x.drill.id === lastDrill.id)) : null;
  const saved = !!lastDrill && drills.some((d) => d.id === lastDrill.id);
  const drillHref = !lastDrill ? href({ area: 'practice', page: 'home' })
    : saved ? href({ area: 'practice', page: 'drill', drillId: lastDrill.id })
      : lastDrill.id.startsWith('preset:') ? href({ area: 'practice', page: 'play', drill: lastDrill.id }) : href({ area: 'practice', page: 'sessions' });
  const drillSub = !lastDrill ? 'Quick starts and drill packs'
    : progress ? `${progress.sessions} session${progress.sessions === 1 ? '' : 's'} · ${progress.hands} hands${progress.lastScore != null ? ` · last score ${fmtMinus(progress.lastScore)}` : ''}`
      : `Not played yet · ${lastDrill.mode.handsPerSession} hands per session`;
  const lab = memory.lastLab ? describeLabHash(memory.lastLab) : null;
  const studies = FAMILIES.filter((f) => memory.lastByFamily[f]).map((f) => ({ f, hash: memory.lastByFamily[f] as string }));
  return (
    <section className={s.section} aria-labelledby="home-continue" data-test="continue">
      <h2 id="home-continue" className={s.h2}>Continue</h2>
      <div className={s.cards}>
        {studies.length === 0 && (
          <a className={s.card} href={href(studyRoute(familySolution('hu', memory.game), []))}>
            <span className={s.cardKind}>Study</span><strong>Open {gameLabel(memory.game)} heads-up</strong><span className={s.cardSub}>Cash 100bb</span>
          </a>
        )}
        {studies.map(({ f, hash }) => {
          const d = describeStudyHash(hash);
          return (
            <a key={f} className={s.card} href={hash.startsWith('#') ? hash : `#${hash}`} data-test={`continue-study-${f}`}>
              <span className={s.cardKind}>Study · {FAMILY_LABEL[f]}</span>
              <strong>{d.title}</strong>
              <span className={s.cardSub} title={`Line ${d.line}`}>{d.lineText}</span>
            </a>
          );
        })}
        <a className={s.card} href={drillHref} data-test="continue-practice">
          <span className={s.cardKind}>Practice{progress ? ' · last drill' : ''}</span>
          <strong>{lastDrill ? lastDrill.name : 'Practice home'}</strong>
          <span className={s.cardSub}>{drillSub}</span>
          {progress && progress.lastHands < progress.planned && <span className={s.cardSub}>Last session: {progress.lastHands} of {progress.planned} hands</span>}
        </a>
        {memory.lastLab && lab && (
          <a className={s.card} href={memory.lastLab.startsWith('#') ? memory.lastLab : `#${memory.lastLab}`} data-test="continue-lab">
            <span className={s.cardKind}>Lab · last run</span><strong>{lab.title}</strong><span className={s.cardSub}>{lab.sub}</span>
          </a>
        )}
        <a className={s.card} href={hand ? href({ area: 'review', page: 'hand', handId: hand.id, params: {} }) : href({ area: 'review', page: 'hands', params: {} })} data-test="continue-review">
          <span className={s.cardKind}>Review</span>
          <strong>{hand ? 'Last reviewed hand' : 'Review hands'}</strong>
          <span className={s.cardSub}>{hand ? `${gameLabel(hand.sol.game)} · ${new Date(hand.at).toLocaleDateString()}` : 'Your practice and pasted hands'}</span>
        </a>
      </div>
    </section>
  );
}
