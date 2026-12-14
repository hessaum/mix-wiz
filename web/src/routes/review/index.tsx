// The `review` route module (SPEC §2.10), lazy-loaded by app/routes.tsx. Owner: WP6.
// Header tabs Hands · Leaks · Review a hand; pages `#/review/hands[/<id>]`, `#/review/leaks`, `#/review/new`.
// History comes from the shared HistoryStore (IndexedDB, or memory when the browser blocks it); under
// `fixture=history&freeze=1` the shell imports `fixtures/history.json` before this module renders.
import { useCallback } from 'react';
import { useRouter, useToast } from '@app';
import { Banner, Tabs } from '@ds';
import { HandsPage, HandsSkeleton } from './HandsPage.tsx';
import { LeaksPage } from './LeaksPage.tsx';
import { NewPage } from './NewPage.tsx';
import { useHistory } from './data.ts';
import s from './review.module.css';

type Tab = 'hands' | 'leaks' | 'new';

export default function ReviewRoute() {
  const { route, navigate } = useRouter();
  const toast = useToast();
  const history = useHistory();
  const page = route.area === 'review' ? route.page : 'hands';
  const tab: Tab = page === 'hand' ? 'hands' : page;
  const { store } = history;

  const onStar = useCallback(async (id: string, v: boolean) => {
    try { await store.setStarred(id, v); } catch { toast.show({ kind: 'error', title: 'Could not update the star' }); }
  }, [store, toast]);
  const onDelete = useCallback(async (ids: string[]) => {
    try { await store.deleteHands(ids); } catch { toast.show({ kind: 'error', title: 'Could not delete' }); }
  }, [store, toast]);

  const body = (() => {
    if (tab === 'new') return <NewPage />;
    if (history.status === 'loading') return <HandsSkeleton />;
    if (history.status === 'error') {
      return <Banner kind="error" title="History could not be read" body={history.message} action={{ label: 'Retry', run: history.reload }} />;
    }
    if (tab === 'leaks') return <LeaksPage hands={history.hands} />;
    return <HandsPage hands={history.hands} sessions={history.sessions} persistent={history.persistent} onStar={onStar} onDelete={onDelete} />;
  })();

  const count = history.status === 'ready' ? history.hands.length : null;
  return (
    <div className={s.page} data-page={tab}>
      <header className={s.header}>
        <h1 className={s.h1}>Review</h1>
        <Tabs value={tab} onChange={(t) => navigate({ area: 'review', page: t as Tab, params: {} })}
          tabs={[
            { value: 'hands', label: 'Hands', ...(count != null ? { badge: String(count) } : {}) },
            { value: 'leaks', label: 'Leaks' },
            { value: 'new', label: 'Review a hand' },
          ]} />
      </header>
      <div className={s.body}>{body}</div>
    </div>
  );
}
