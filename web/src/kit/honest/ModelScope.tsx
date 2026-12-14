// "What the files model" (Library › About): data-derived notes and tables from `modelScopeOf` (limp, post-draw, open-jam
// and the pre-draw sizes per file). Owner: WP7.
import { useMemo } from 'react';
import { useCatalog } from '@app';
import { FAMILY_LABEL, FMT_LABEL, GAME_ORDER, gameLabel } from '@domain';
import { Skeleton } from '@ds';
import { depthList, modelScopeOf } from './modelScope.ts';
import s from './Coverage.module.css';

export function ModelScope() {
  const cat = useCatalog(['hu', 'rc', 'mw']);
  const loaded = cat.loaded('hu') && cat.loaded('mw') && cat.loaded('rc');
  const m = useMemo(() => (loaded ? modelScopeOf(cat, GAME_ORDER) : null), [cat, loaded]);
  if (!m) return <Skeleton shape="table" rows={4} cols={5} />;
  const dash = (xs: number[]) => (xs.length ? depthList(xs) : '—');
  // multiway rows pool seat counts: name the depths where only some seat counts offer it
  const some = (xs: number[]) => (xs.length ? <div style={{ color: 'var(--text-dim)' }}>{depthList(xs)}: not every seat count</div> : null);
  return (
    <div data-test="model-scope" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-5)' }}>
      <ul style={{ margin: 0, paddingLeft: 'var(--sp-6)', display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)', color: 'var(--text-dim)', lineHeight: 1.6, maxWidth: '86ch' }}>
        {m.notes.map((n) => <li key={n.id} data-note={n.id}>{n.text}</li>)}
      </ul>
      <div className={s.wrap}>
        <table className={s.table}>
          <caption className={s.sr}>Modeled options by family, game and format (depths in bb)</caption>
          <thead><tr><th scope="col">Family</th><th scope="col">Game</th><th scope="col">Format</th><th scope="col">Depths</th><th scope="col">Limp lines</th><th scope="col">Post-draw betting</th><th scope="col">Open-jam</th></tr></thead>
          <tbody>
            {m.caps.map((r) => (
              <tr key={`${r.family}-${r.game}-${r.fmt}`}>
                <td>{FAMILY_LABEL[r.family]}</td><td>{gameLabel(r.game)}</td><td>{FMT_LABEL[r.fmt]}</td>
                <td className={s.range}>{depthList(r.depths)}</td>
                <td className={s.range}>{dash(r.limp)}{some(r.limpPartial)}</td>
                <td className={s.range}>{r.family === 'mw' ? (r.postDraw.length ? dash(r.postDraw) : r.postDrawBvb.length ? <>{dash(r.postDrawBvb)} (blind vs blind){some(r.postDrawBvbPartial)}</> : '—') : dash(r.postDraw)}</td>
                <td className={s.range}>{dash(r.openJam)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {m.sizes.some((x) => x.fromFile) && (
        <div className={s.wrap}>
          <table className={s.table}>
            <caption className={s.sr}>Heads-up pre-draw sizes per file (bb, "to" amounts)</caption>
            <thead><tr><th scope="col">Game</th><th scope="col">Format</th><th scope="col">Depth</th><th scope="col">Sizes (to, bb)</th></tr></thead>
            <tbody>
              {m.sizes.map((r) => (
                <tr key={`${r.game}-${r.fmt}-${r.depth}`}>
                  <td>{gameLabel(r.game)}</td><td>{FMT_LABEL[r.fmt]}</td><td className={s.range}>{r.depth}bb</td>
                  <td className={s.range}>{r.legend}{r.fromFile ? '' : ' (fixed lattice)'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
