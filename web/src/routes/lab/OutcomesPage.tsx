// Lab › Draw outcomes (`#/lab/outcomes?g=&c=`; SPEC §2.8 Draw Lab): per pre bucket, stacked `transition.t[b][k]` bars over
// the post tiers for k = 0…3; the `equity.share` heat (tier × tier); High / badeucy / badacey `transition_post` as a
// secondary table. Deuce shows its 13 refined solve buckets nested under the 11 display classes. Owner: WP8.
import { Fragment, useMemo, useState } from 'react';
import type { CardModel, GameSlug } from '@contracts';
import { useMemory, useRouter } from '@app';
import { Banner, EmptyState, HeatCell, Segmented, Skeleton, Toggle } from '@ds';
import { CLASS_CATALOG, DEUCE_PRE_BUCKET_TO_CLASS, GAMES, POST_LABELS, POST_SHORT, gameLabel, isGameSlug } from '@domain';
import { loadCardModel, useResource } from '@data';
import { EstimateTag } from '@kit/honest';
import { classSwatch, fmtPct, isZeroWeightClass, tierInk, tierSwatch } from '@kit/lab';
import s from './Lab.module.css';

const MODEL_GAMES: readonly GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];
/** Deuce refined solve buckets (crates/deuce-game PreBucket order). */
const DEUCE_BUCKETS = ['Pat 7', 'Pat 8 smooth', 'Pat 8 rough', 'Pat 9 smooth', 'Pat 9 rough', 'Pat 10', '1-card to 7', '1-card to 8', '1-card to 9',
  '1-card to 10 (rough)', '2-card strong', '2-card weak', '3+ draw'];
const K_LABEL = ['Pat', 'Draw 1', 'Draw 2', 'Draw 3'];

interface Row { key: string; label: string; swatch: string; t: number[][] /* k → tier dist */; prior: number; child?: boolean; classIdx: number }

/** Class rows (deuce: prior-weighted aggregate of the refined buckets, each bucket nested below its class). */
function buildRows(game: GameSlug, cm: CardModel): Row[] {
  const classes = CLASS_CATALOG[game] ?? [];
  const T = cm.transition.t;
  const prior = cm.pre_prior;
  const out: Row[] = [];
  classes.forEach((c, ci) => {
    if (isZeroWeightClass(game, c.slug)) return;
    const buckets = game === 'deuce' ? DEUCE_PRE_BUCKET_TO_CLASS.map((cls, b) => (cls === ci ? b : -1)).filter((b) => b >= 0) : [ci];
    const w = buckets.map((b) => prior[b] ?? 0);
    const tot = w.reduce((a, b) => a + b, 0);
    const agg = [0, 1, 2, 3].map((k) => {
      const n = T[buckets[0]]?.[k]?.length ?? 0;
      const v = new Array<number>(n).fill(0);
      buckets.forEach((b, j) => { const row = T[b]?.[k] ?? []; for (let t = 0; t < n; t++) v[t] += (row[t] ?? 0) * (tot > 0 ? w[j] / tot : 1 / buckets.length); });
      return v;
    });
    if (!(tot > 0)) return; // a class that is never dealt (prior 0) is hidden, not shown as empty bars
    out.push({ key: c.slug, label: c.label, swatch: classSwatch(game, c.slug, ci, classes.length), t: agg, prior: tot, classIdx: ci });
    if (buckets.length > 1) {
      for (const b of buckets) out.push({ key: `${c.slug}#${b}`, label: DEUCE_BUCKETS[b] ?? `bucket ${b}`, swatch: classSwatch(game, c.slug, ci, classes.length), t: [0, 1, 2, 3].map((k) => T[b]?.[k] ?? []), prior: prior[b] ?? 0, child: true, classIdx: ci });
    }
  });
  return out;
}

function Stack({ dist, labels, big, cum, target }: { dist: number[]; labels: readonly string[]; big?: boolean; cum?: boolean; target?: number }) {
  const tot = dist.reduce((a, b) => a + b, 0) || 1;
  const atMost = target != null ? dist.slice(0, target + 1).reduce((a, b) => a + b, 0) / tot : null;
  return (
    <div title={dist.map((v, i) => `${labels[i] ?? `m${i}`}: ${fmtPct(v / tot)}`).join('\n')}>
      <div className={s.stack} data-big={big ? '' : undefined} role="img" aria-label={dist.map((v, i) => `${labels[i] ?? `m${i}`} ${fmtPct(v / tot)}`).join(', ')}>
        {dist.map((v, i) => {
          if (!(v > 0)) return null;
          const f = v / tot;
          // the share is printed inside segments wide enough to hold it (≥ 8% of the bar; ≥ 12% on the small bars)
          const show = f >= (big ? 0.08 : 0.12);
          return <span key={i} className={s.seg} style={{ width: `${f * 100}%`, background: tierSwatch(i, dist.length), color: tierInk(i, dist.length) }} aria-hidden>{show ? Math.round(f * 100) : ''}</span>;
        })}
      </div>
      {cum && atMost != null && <span className={s.caption}>≤ {labels[target ?? 0]}: <b>{fmtPct(atMost)}</b></span>}
    </div>
  );
}

export function OutcomesPage({ params }: { params: Record<string, string> }) {
  const { navigate } = useRouter();
  const { memory } = useMemory();
  const game: GameSlug = isGameSlug(params.g) ? params.g : memory.game;
  const has = MODEL_GAMES.includes(game);
  const res = useResource(has ? `cm:${game}` : null, (signal) => loadCardModel(game, { signal }).then((r) => r.data));
  const classes = CLASS_CATALOG[game] ?? [];
  const live = classes.filter((c) => !isZeroWeightClass(game, c.slug));
  const sel = live.some((c) => c.slug === params.c) ? params.c : classes.find((c) => /^draw1/.test(c.slug))?.slug ?? classes[0]?.slug ?? '';
  const labels = POST_LABELS[game] ?? [];
  const shorts = POST_SHORT[game] ?? labels;
  const [cum, setCum] = useState(false);
  const [target, setTarget] = useState(() => Math.min(3, Math.max(0, labels.length - 1)));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const set = (p: Record<string, string>) => navigate({ area: 'lab', page: 'outcomes', params: { g: game, c: sel, ...p } }, { replace: true });
  const rows = useMemo(() => (res.data ? buildRows(game, res.data) : []), [res.data, game]);
  const selRows = rows.filter((r) => r.key === sel || r.key.startsWith(`${sel}#`));

  return (
    <div className={s.grid}>
      <section className={s.section} aria-labelledby="out-title">
        <div className={s.sectionHead}>
          <span className={s.sectionTitle} id="out-title">Draw outcomes · <b>{gameLabel(game)}</b>
            <EstimateTag kind="model" detail="card_model.json transition: solver's abstraction model, card-removal-free" />
          </span>
          <span className={s.bar}>
            <label className={s.field}>Game
              <select className={s.select} aria-label="Game" value={game} onChange={(e) => navigate({ area: 'lab', page: 'outcomes', params: { g: e.target.value } }, { replace: true })}>
                {GAMES.map((g) => <option key={g.slug} value={g.slug} disabled={!MODEL_GAMES.includes(g.slug)}>{g.label}{MODEL_GAMES.includes(g.slug) ? '' : ' (no model)'}</option>)}
              </select>
            </label>
            <label className={s.field}>Class
              <select className={s.select} aria-label="Class" value={sel} onChange={(e) => set({ c: e.target.value })}>
                {live.map((c) => <option key={c.slug} value={c.slug}>{c.label}</option>)}
              </select>
            </label>
            <Toggle checked={cum} onChange={setCum} label="Cumulative" />
            {cum && (
              <label className={s.field}>or better than
                <select className={s.select} aria-label="Target tier" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
                  {labels.map((l, i) => <option key={l} value={i}>{l}</option>)}
                </select>
              </label>
            )}
          </span>
        </div>
        <span className={s.caption}>Solver&apos;s abstraction model (card-removal-free). Each bar is the distribution of the final post-draw tier after drawing k cards from the class.</span>
        {!has ? <EmptyState icon="chart" title={`No card model ships for ${gameLabel(game)}`} body="Badugi has no hand table or transition model." />
          : res.status === 'error' ? <Banner kind="error" title="The card model failed to load" body={res.error} action={{ label: 'Retry', run: res.retry }} />
            : !res.data ? <Skeleton shape="block" height={180} />
              : (
                <>
                  <div className={s.legend} aria-label="Post tiers">
                    {labels.map((l, i) => <span key={l} className={s.legendItem}><span className={s.sw} style={{ background: tierSwatch(i, labels.length) }} />{l}</span>)}
                  </div>
                  <div className={s.kRows} data-test="outcomes-selected">
                    {[0, 1, 2, 3].map((k) => (
                      <Fragment key={k}>
                        <span className={s.kLabel}>{K_LABEL[k]}</span>
                        <div className={s.rows}>
                          {selRows.map((r) => (
                            <div key={r.key} className={selRows.length > 1 ? s.stackRow : undefined} data-child={r.child ? '' : undefined}>
                              {selRows.length > 1 && <span className={s.stackLabel}><span>{r.label}{r.child ? ` · ${fmtPct(r.prior, 1)} of dealt` : ''}</span></span>}
                              <Stack dist={r.t[k] ?? []} labels={labels} big={!r.child} cum={cum} target={target} />
                            </div>
                          ))}
                        </div>
                      </Fragment>
                    ))}
                  </div>
                </>
              )}
      </section>

      {res.data && (
        <section className={s.section} aria-labelledby="out-all">
          <div className={s.sectionHead}>
            <span className={s.sectionTitle} id="out-all">Every class{game === 'deuce' ? ' · refined solve buckets nested' : ''}</span>
            <span className={s.sub}>click a class to select it</span>
          </div>
          <div className={s.rows} data-test="outcomes-all">
            <div className={s.outRow} aria-hidden><span className={s.outHead}>Class</span>{K_LABEL.map((k) => <span key={k} className={s.outHead}>{k}</span>)}</div>
            {rows.filter((r) => !r.child || !collapsed[r.key.split('#')[0]]).map((r) => {
              const parent = r.key.split('#')[0];
              const hasKids = !r.child && rows.some((x) => x.child && x.key.startsWith(`${r.key}#`));
              return (
                <div key={r.key} className={`${s.outRow} ${!r.child && r.key === sel ? s.selectedRow : ''}`} data-child={r.child ? '' : undefined} data-test={r.child ? `bucket-${r.key}` : `class-${r.key}`}>
                  <span className={s.stackLabel}>
                    {hasKids && (
                      <button type="button" className={s.toggleBtn} aria-expanded={!collapsed[r.key]} aria-label={`${collapsed[r.key] ? 'Show' : 'Hide'} refined buckets of ${r.label}`}
                        onClick={() => setCollapsed((c) => ({ ...c, [r.key]: !c[r.key] }))}>{collapsed[r.key] ? '▸' : '▾'}</button>
                    )}
                    {r.child ? <span>{r.label}</span> : (
                      <button type="button" className={s.classBtn} onClick={() => set({ c: parent })} aria-pressed={r.key === sel}>
                        <span className={s.sw} style={{ background: r.swatch }} aria-hidden /><span>{r.label}</span>
                      </button>
                    )}
                  </span>
                  {[0, 1, 2, 3].map((k) => <Stack key={k} dist={r.t[k] ?? []} labels={labels} cum={cum} target={target} />)}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {res.data && (
        <section className={s.section} aria-labelledby="out-share">
          <div className={s.sectionHead}>
            <span className={s.sectionTitle} id="out-share">Showdown share · tier vs tier <EstimateTag kind="model" detail="card_model.equity.share" /></span>
            <span className={s.sub}>row tier vs column tier (share of the pot)</span>
          </div>
          <span className={s.scrollHint}>{shorts.length} columns: scroll the table sideways to see them all →</span>
          <div className={s.matrixWrap}>
            <table className={s.matrix}>
              <thead><tr><th>Hero \ Opp</th>{shorts.map((l) => <th key={l} scope="col">{l}</th>)}</tr></thead>
              <tbody>
                {res.data.equity.share.map((row, i) => (
                  <tr key={i}>
                    <th scope="row" className={s.rowTh}>{labels[i] ?? `m${i}`}</th>
                    {row.map((v, j) => <td key={j}><HeatCell value={v} scale="seq" domain={[0, 1]} format={(x) => `${Math.round(x * 100)}`} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {res.data?.transition_post && (
        <TransitionPost cm={res.data} labels={labels} />
      )}
    </div>
  );
}

function TransitionPost({ cm, labels }: { cm: CardModel; labels: readonly string[] }) {
  const [k, setK] = useState('1');
  const t = cm.transition_post?.t ?? [];
  return (
    <section className={s.section} aria-labelledby="out-post">
      <div className={s.sectionHead}>
        <span className={s.sectionTitle} id="out-post">After a later draw · post tier → post tier <EstimateTag kind="model" detail="card_model.transition_post" /></span>
        <Segmented size="sm" ariaLabel="Cards drawn" value={k} options={['0', '1', '2', '3'].map((v) => ({ value: v, label: v === '0' ? 'Pat' : `Draw ${v}` }))} onChange={setK} />
      </div>
      <div className={s.rows}>
        {t.map((row, i) => (
          <div key={i} className={s.stackRow}>
            <span className={s.stackLabel}><span className={s.sw} style={{ background: tierSwatch(i, t.length) }} /><span>{labels[i] ?? `m${i}`}</span></span>
            <Stack dist={row[Number(k)] ?? []} labels={labels} />
          </div>
        ))}
      </div>
    </section>
  );
}
