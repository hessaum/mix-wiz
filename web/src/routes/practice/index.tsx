// The `practice` route module (SPEC §2.9): dispatches the Practice pages. Lazy-loaded by app/routes.tsx. Owner: WP5.
import { lazy, Suspense } from 'react';
import type { Route } from '@contracts';
import { useRouter } from '@app';
import { Skeleton } from '@ds';
import Home from './Home.tsx';
import s from './practice.module.css';


const Play = lazy(() => import('./Play.tsx'));
const Drills = lazy(() => import('./Drills.tsx'));
const DrillPage = lazy(() => import('./DrillPage.tsx'));
const Builder = lazy(() => import('./Builder.tsx'));
const Sessions = lazy(() => import('./Sessions.tsx'));
const Stats = lazy(() => import('./Stats.tsx'));

export default function PracticeRoute() {
  const { route } = useRouter();
  // history cap toasts (§2.9.8) are shown by the shell (AppShell), for every area
  const r = route as Extract<Route, { area: 'practice' }>;
  let page;
  switch (r.page) {
    case 'play': page = <Play />; break;
    case 'drills': page = <Drills />; break;
    case 'drill': page = <DrillPage />; break;
    case 'drill-new': case 'drill-edit': page = <Builder />; break;
    case 'sessions': page = <Sessions />; break;
    case 'stats': page = <Stats />; break;
    default: page = <Home />;
  }
  return (
    <Suspense fallback={<div className={s.page} role="status"><span className={s.dim}>Loading Practice…</span><Skeleton shape="block" height={320} /></div>}>
      {page}
    </Suspense>
  );
}
