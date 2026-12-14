// resource.ts (SPEC §7.1): de-dup, stale guard, abort ref-count, StrictMode mount/unmount/mount → one fetch,
// 404 → missing, HTML body → missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ResourceStore, Slot, type Fetcher } from './resource.ts';
import { loadJsonFile, setBaseUrl } from './loaders.ts';
import { clearMemoryCaches } from './cache.ts';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function deferredFetcher<T>() {
  let calls = 0;
  const aborted: boolean[] = [];
  const resolvers: ((v: T) => void)[] = [];
  const f: Fetcher<T> = (signal) => {
    calls++;
    const i = aborted.length;
    aborted.push(false);
    signal.addEventListener('abort', () => { aborted[i] = true; });
    return new Promise<T>((res, rej) => {
      resolvers.push(res);
      signal.addEventListener('abort', () => { const e = new Error('Aborted'); e.name = 'AbortError'; rej(e); });
    });
  };
  return { f, calls: () => calls, aborted, resolve: (i: number, v: T) => resolvers[i](v) };
}

test('de-dup: two subscribers of one key share one fetch', async () => {
  const st = new ResourceStore();
  const d = deferredFetcher<number>();
  st.acquire('k', d.f);
  st.acquire('k', d.f);
  assert.equal(d.calls(), 1);
  d.resolve(0, 42);
  await tick();
  assert.equal(st.peek<number>('k')?.status, 'ready');
  assert.equal(st.peek<number>('k')?.data, 42);
});

test('StrictMode: acquire → release → acquire in one task fetches once and never aborts', async () => {
  const st = new ResourceStore();
  const d = deferredFetcher<string>();
  const a = new Slot<string>(st);
  const detach = a.attach('url', d.f);
  detach(); // StrictMode unmount
  const b = new Slot<string>(st);
  b.attach('url', d.f); // StrictMode remount
  await tick(5);
  assert.equal(d.calls(), 1);
  assert.deepEqual(d.aborted, [false]);
  d.resolve(0, 'ok');
  await tick();
  assert.equal(b.getSnapshot().status, 'ready');
  assert.equal(b.getSnapshot().data, 'ok');
});

test('abort ref-count: aborted only when the last subscriber leaves', async () => {
  const st = new ResourceStore();
  const d = deferredFetcher<number>();
  st.acquire('k', d.f);
  st.acquire('k', d.f);
  st.release('k');
  await tick(5);
  assert.deepEqual(d.aborted, [false]);
  st.release('k');
  await tick(5);
  assert.deepEqual(d.aborted, [true]);
  assert.equal(st.size(), 0);
});

test('stale guard: a slot reads only its current key; a slow answer for the old key never lands', async () => {
  const st = new ResourceStore();
  const da = deferredFetcher<string>();
  const db = deferredFetcher<string>();
  const s = new Slot<string>(st);
  const detachA = s.attach('a', da.f);
  da.resolve(0, 'A');
  await tick();
  assert.equal(s.getSnapshot().data, 'A');
  // switch to b while a retry of a is still pending
  st.retry('a');
  detachA();
  s.attach('b', db.f);
  assert.equal(s.getSnapshot().status, 'loading');
  assert.equal(s.getSnapshot().prev, 'A', 'prev keeps the last ready data of the previous key');
  db.resolve(0, 'B');
  await tick();
  assert.equal(s.getSnapshot().data, 'B');
  // a late answer for `a` does not change the slot
  da.resolve(1, 'A-late');
  await tick();
  assert.equal(s.getSnapshot().data, 'B');
});

test('retry ignores the superseded generation', async () => {
  const st = new ResourceStore();
  const d = deferredFetcher<number>();
  st.acquire('k', d.f);
  st.retry('k');
  assert.equal(d.calls(), 2);
  d.resolve(1, 2);
  d.resolve(0, 1);
  await tick();
  assert.equal(st.peek<number>('k')?.data, 2);
});

function mockFetch(handler: (url: string) => Response) {
  const orig = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => { n++; return handler(String(input)); }) as typeof fetch;
  return { restore: () => { globalThis.fetch = orig; }, count: () => n };
}

test('loader: 404 → missing, HTML body (SPA fallback) → missing, JSON → ready; one request per URL', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  const m = mockFetch((url) => {
    if (url.endsWith('nope.json')) return new Response('not found', { status: 404 });
    if (url.endsWith('spa.json')) return new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    return new Response('{"ok":1}', { status: 200, headers: { 'content-type': 'application/json' } });
  });
  try {
    const st = new ResourceStore();
    for (const f of ['nope.json', 'spa.json', 'good.json']) st.acquire(f, (signal) => loadJsonFile(f, { signal }).then((r) => r.data));
    st.acquire('good.json', (signal) => loadJsonFile('good.json', { signal }).then((r) => r.data));
    await tick(10);
    assert.equal(st.peek('nope.json')?.status, 'missing');
    assert.equal(st.peek('spa.json')?.status, 'missing');
    assert.equal(st.peek('good.json')?.status, 'ready');
    assert.deepEqual(st.peek('good.json')?.data, { ok: 1 });
    assert.equal(m.count(), 3);
  } finally { m.restore(); }
});

test('loader: concurrent loads of one file share one request; memory hit afterwards', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  const m = mockFetch(() => new Response('{"v":2}', { status: 200 }));
  try {
    const [a, b] = await Promise.all([loadJsonFile<{ v: number }>('x.json'), loadJsonFile<{ v: number }>('x.json')]);
    assert.equal(a.data.v, 2);
    assert.equal(b.data, a.data);
    const c = await loadJsonFile<{ v: number }>('x.json');
    assert.equal(c.source, 'memory');
    assert.equal(m.count(), 1);
  } finally { m.restore(); }
});
