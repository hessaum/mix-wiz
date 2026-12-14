// `.bin` lookups (SPEC §4.3): abstraction-version guard and de-duplicated single-byte Range requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIN_BYTES, BinVersionError, binRangeSupport, ensureTable, lookupByte, resetBinsForTests, tableIfLoaded } from './bins.ts';
import { MissingFileError, isAbortError, setBaseUrl } from './loaders.ts';
import { clearMemoryCaches } from './cache.ts';

type Handler = (url: string, init?: RequestInit) => Response;
function withFetch(h: Handler) {
  const orig = globalThis.fetch;
  const log: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    log.push(range ? `${url} ${range}` : url);
    return h(url, init);
  }) as typeof fetch;
  return { log, restore: () => { globalThis.fetch = orig; } };
}
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
const byte = (b: number) => new Response(new Uint8Array([b]), { status: 206 });

test('lookupByte: concurrent and repeated lookups of one byte share one Range request', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  const f = withFetch((url) => (url.endsWith('manifest.json') ? json({ abstraction_version: 2, cash_depths: [], mtt_depths: [] }) : byte(7)));
  try {
    const [a, b] = await Promise.all([lookupByte('deuce', 'pre', 123), lookupByte('deuce', 'pre', 123)]);
    assert.deepEqual([a, b], [7, 7]);
    assert.equal(await lookupByte('deuce', 'pre', 123), 7);
    assert.equal(f.log.filter((l) => l.includes('deuce_humc_pre.bin')).length, 1);
  } finally { f.restore(); }
});

test('lookupByte: a table built for another abstraction is rejected as missing (card model version)', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  const f = withFetch((url) => {
    if (url.endsWith('a5_manifest.json')) return json({ cash_depths: [], mtt_depths: [] });
    if (url.endsWith('a5_card_model.json')) return json({ abstraction_version: 3 });
    return byte(1);
  });
  try {
    await assert.rejects(lookupByte('a5', 'post', 5), (e: unknown) => e instanceof BinVersionError && e instanceof MissingFileError && /another abstraction/.test((e as Error).message));
  } finally { f.restore(); }
});

/** A 200 with the whole table, streamed in `chunks` pieces (byte i = i % 251); `gate` holds the stream until released. */
function fullTable(chunks = 8, gate?: Promise<void>, size = BIN_BYTES): Response {
  const step = Math.ceil(size / chunks);
  let off = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(ctl) {
      if (gate) await gate;
      if (off >= size) { ctl.close(); return; }
      const n = Math.min(step, size - off);
      const c = new Uint8Array(n);
      for (let i = 0; i < n; i++) c[i] = (off + i) % 251;
      off += n;
      ctl.enqueue(c);
    },
  });
  return new Response(body, { status: 200, headers: { 'content-length': String(size) } });
}
const manifest = () => json({ abstraction_version: 2, cash_depths: [], mtt_depths: [] });

test('lookupByte: Range ignored → the 200 body becomes the table, streamed with progress, fetched once', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  const f = withFetch((url) => (url.endsWith('manifest.json') ? manifest() : fullTable(8)));
  try {
    assert.equal(binRangeSupport('deuce', 'pre'), null);
    const seen: number[] = [];
    assert.equal(await lookupByte('deuce', 'pre', 1000, { onProgress: (x) => seen.push(x) }), 1000 % 251);
    assert.equal(seen[0], 0);
    assert.equal(seen[seen.length - 1], 1);
    assert.ok(seen.length >= 9, `progress per chunk (${seen.length})`);
    for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], 'monotone');
    assert.equal(binRangeSupport('deuce', 'pre'), false);
    assert.ok(tableIfLoaded('deuce', 'pre'));
    // another index comes from the loaded table: no new request
    assert.equal(await lookupByte('deuce', 'pre', 2_000_000), 2_000_000 % 251);
    assert.equal(f.log.filter((l) => l.includes('deuce_humc_pre.bin')).length, 1);
  } finally { f.restore(); }
});

test('ensureTable: progress, length check, and the abstraction guard on the whole-table path', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  let f = withFetch((url) => (url.endsWith('manifest.json') ? manifest() : fullTable(4)));
  try {
    const seen: number[] = [];
    await ensureTable('a5', 'post', { onProgress: (x) => seen.push(x) });
    assert.deepEqual([seen[0], seen[seen.length - 1]], [0, 1]);
    assert.equal(tableIfLoaded('a5', 'post')?.length, BIN_BYTES);
  } finally { f.restore(); }

  clearMemoryCaches();
  resetBinsForTests();
  f = withFetch((url) => (url.endsWith('manifest.json') ? manifest() : fullTable(4, undefined, 1000)));
  try {
    await assert.rejects(ensureTable('a5', 'post'), (e: unknown) => e instanceof MissingFileError);
  } finally { f.restore(); }

  clearMemoryCaches();
  resetBinsForTests();
  f = withFetch((url) => (url.endsWith('manifest.json') ? json({ abstraction_version: 3, cash_depths: [], mtt_depths: [] }) : fullTable(4)));
  try {
    await assert.rejects(lookupByte('a5', 'post', 7, { onProgress: () => undefined }), (e: unknown) => e instanceof BinVersionError);
    assert.equal(tableIfLoaded('a5', 'post'), null);
  } finally { f.restore(); }
});

test('lookupByte / ensureTable: one caller aborting ends only its own wait; the last one stops the download', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const f = withFetch((url) => (url.endsWith('manifest.json') ? manifest() : fullTable(4, gate)));
  try {
    const a = new AbortController();
    const late: number[] = [];
    const pa = lookupByte('badeucy', 'pre', 5, { signal: a.signal });
    const pb = lookupByte('badeucy', 'pre', 5);
    const pc = ensureTable('badeucy', 'pre', { onProgress: (x) => late.push(x) });
    a.abort();
    await assert.rejects(pa, (e: unknown) => isAbortError(e));
    release();
    assert.equal(await pb, 5);
    await pc;
    assert.equal(late[late.length - 1], 1);
    // the two lookups shared one Range request (the table load started beside it may add one plain request)
    assert.equal(f.log.filter((l) => l.includes('badeucy_humc_pre.bin bytes=')).length, 1);
  } finally { f.restore(); }

  clearMemoryCaches();
  resetBinsForTests();
  let aborted = false;
  const g = withFetch((url, init) => {
    if (url.endsWith('manifest.json')) return manifest();
    if (init?.signal) init.signal.addEventListener('abort', () => { aborted = true; });
    return fullTable(4, new Promise(() => undefined)); // never finishes
  });
  try {
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = ensureTable('high', 'post', { signal: c1.signal });
    const p2 = ensureTable('high', 'post', { signal: c2.signal });
    await new Promise((r) => setTimeout(r, 0));
    c1.abort();
    await assert.rejects(p1, (e: unknown) => isAbortError(e));
    assert.equal(aborted, false, 'still one caller waiting');
    c2.abort();
    await assert.rejects(p2, (e: unknown) => isAbortError(e));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(aborted, true, 'the shared download was aborted');
    await assert.rejects(ensureTable('high', 'post', { signal: AbortSignal.abort() }), (e: unknown) => isAbortError(e));
  } finally { g.restore(); }
});

test('lookupByte: a caller that aborts and asks again at once (StrictMode effect) rejoins the same request', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let aborted = false;
  const f = withFetch((url, init) => {
    if (url.endsWith('manifest.json')) return manifest();
    if (init?.signal) init.signal.addEventListener('abort', () => { aborted = true; });
    return fullTable(4, gate);
  });
  try {
    const first = new AbortController();
    const p1 = lookupByte('archie', 'post', 300, { signal: first.signal });
    first.abort();
    const seen: number[] = [];
    const p2 = lookupByte('archie', 'post', 300, { signal: new AbortController().signal, onProgress: (x) => seen.push(x) });
    await assert.rejects(p1, (e: unknown) => isAbortError(e));
    await new Promise((r) => setTimeout(r, 5));
    release();
    assert.equal(await p2, 300 % 251);
    assert.equal(aborted, false);
    assert.equal(f.log.filter((l) => l.includes('archie_humc_post.bin')).length, 1, 'one request for both waits');
    assert.equal(seen[seen.length - 1], 1);
  } finally { f.restore(); }
});

test('lookupByte: a 206 of one byte records Range support and reports no progress', async () => {
  setBaseUrl('/');
  clearMemoryCaches();
  resetBinsForTests();
  const f = withFetch((url) => (url.endsWith('manifest.json') ? manifest() : byte(9)));
  try {
    const seen: number[] = [];
    assert.equal(await lookupByte('deuce', 'post', 42, { onProgress: (x) => seen.push(x) }), 9);
    assert.deepEqual(seen, []);
    assert.equal(binRangeSupport('deuce', 'post'), true);
  } finally { f.restore(); }
});
