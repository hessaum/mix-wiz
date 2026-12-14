// Row actions shared by every report: [Study] opens the spot in the Study Workspace, [Train] opens the drill builder
// pre-filled with the spot (`#/practice/drills/new?d=<base64url(DrillJSON)>`, §1.3.1, §2.2.2 `T`). Owner: WP7.
import { useCallback, useState } from 'react';
import type { Drill, Route, SolutionId, StudyQuery } from '@contracts';
import { useRouter } from '@app';
import { solutionKey } from '@domain';
import { Icon } from '@ds';
import { parseReportParams, patchParams, type ParamPatch, type ReportParams } from './lib/params.ts';
import s from './Report.module.css';

export function studyRoute(sol: SolutionId, tokens: readonly string[], opts: { row?: string | null; tab?: StudyQuery['tab'] } = {}): Route {
  const q: StudyQuery = { line: [...tokens], tab: opts.tab ?? 'strategy', view: 's', mode: null, scale: null };
  if (opts.row) q.pinnedRow = opts.row;
  return { area: 'study', sol: sol.family === 'hu' && !sol.src ? { ...sol, src: 'full' } : sol, q };
}

/** UTF-8 safe base64url. */
export function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A one-spot drill for the builder (the builder validates and completes it). */
export function spotDrill(sol: SolutionId, tokens: readonly string[], row?: string | null, name?: string): Drill {
  const now = 0;
  return {
    id: `report-${solutionKey(sol)}-${tokens.join('-') || 'root'}`, version: 1, name: name ?? 'Report spot', tags: ['report'], createdAt: now, updatedAt: now,
    sol: { family: sol.family, game: sol.game, fmt: sol.fmt, depths: [sol.depth], seats: sol.seats, src: sol.src },
    start: { kind: 'spots', spots: [{ solKey: solutionKey(sol), tokens: [...tokens], rowKey: row ?? undefined }] },
    hero: { seats: [], alternate: false },
    hands: { classes: row ? [row] : [], closeOnly: false, closeBb: 0.1, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
    mode: { game: 'spot', difficulty: 'standard', drawInput: 'count', input: 'actions', rng: 'off', pauseAfter: 'each', learning: false, autoNext: 'off', timebank: 0, handsPerSession: 20 },
    display: { hints: true, resultsImmediately: true, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: false },
  };
}

export function trainRoute(sol: SolutionId, tokens: readonly string[], row?: string | null, name?: string): Route {
  return { area: 'practice', page: 'drill-new', drill: base64url(JSON.stringify(spotDrill(sol, tokens, row, name))) };
}

/** [Study] [Train] links of a report row. */
export function RowLinks({ sol, tokens, row, name, tab }: { sol: SolutionId; tokens: readonly string[]; row?: string | null; name?: string; tab?: StudyQuery['tab'] }) {
  const { href } = useRouter();
  return (
    <span className={s.rowActions}>
      <a className={s.linkBtn} href={href(studyRoute(sol, tokens, { row, tab }))} title="Open this spot in Study" onClick={(e) => e.stopPropagation()}>
        Study <Icon name="chevron-right" />
      </a>
      <a className={s.linkBtn} href={href(trainRoute(sol, tokens, row, name))} title="Train this spot (drill builder)" onClick={(e) => e.stopPropagation()}>
        Train
      </a>
    </span>
  );
}

/**
 * Report params state: the URL owns them when `onParams` is given (full page / Study tab 4); a gallery fixture keeps
 * them locally.
 */
export function useReportParams(params: Record<string, string>, onParams?: (next: Record<string, string>) => void): { raw: Record<string, string>; p: ReportParams; set(patch: ParamPatch): void } {
  const [local, setLocal] = useState(params);
  const raw = onParams ? params : local;
  const set = useCallback((patch: ParamPatch) => {
    const next = patchParams(raw, patch);
    if (onParams) onParams(next);
    else setLocal(next);
  }, [raw, onParams]);
  return { raw, p: parseReportParams(raw), set };
}
