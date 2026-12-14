#!/usr/bin/env node
// Screenshot / e2e harness (SPEC §7.3). Owner: WP0a.
//
//   NODE_PATH=/private/tmp/claude-501/s/146817433307/scratchpad/shot/node_modules \
//     node scripts/e2e/shot.mjs <url> <out.png> <w> <h> [flags]
//
// Playwright is resolved from NODE_PATH (no dependency in web/package.json). Every run uses a fresh browser context
// (empty localStorage / IndexedDB). `freeze=1` is appended to every URL: `?freeze=1` when the hash has no `?`, else
// `&freeze=1`.
//
// Flags:
//   --ls key=value          (repeatable) localStorage[key] = value before any app code runs
//   --click <css>           (repeatable) click the selector (after load, before --keys)
//   --keys "1,Enter"        press each key (Playwright names, comma-separated), 150 ms apart, then network idle + 300 ms
//   --log-requests          print {url, status, bytes} for every response (bytes = decoded body length)
//   --assert-no-hscroll     fail when document.scrollingElement.scrollWidth > innerWidth
//   --eval <js>             (repeatable) evaluate after the keys; prints the JSON result as `eval`
//   --idb-fixture <path>    import a history JSON through window.__mixwizImport (freeze=1 only), then reload
//   --expect-hash <regex>   fail when the final location.hash does not match
//   --steps '<json>'        ordered [{eval}|{click}|{keys}|{wait: ms}|{expectText}] after the other flags
//   --full                  full-page screenshot (default: the viewport)
//
// Prints {out, hash, errors, failures?, requests?, eval?, steps?}; any console error or failed assertion exits 1.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'noop.js'));
function loadPlaywright() {
  const tries = [() => require('playwright'), ...((process.env.NODE_PATH ?? '').split(path.delimiter).filter(Boolean)
    .map((p) => () => createRequire(path.join(p, 'noop.js'))('playwright')))];
  for (const t of tries) { try { return t(); } catch { /* next */ } }
  console.error('shot.mjs: playwright not found; set NODE_PATH to a node_modules that contains it');
  process.exit(2);
}

function parseArgs(argv) {
  const pos = [];
  const o = { ls: [], click: [], keys: null, logRequests: false, noHscroll: false, evals: [], idb: null, expectHash: null, steps: null, full: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    switch (a) {
      case '--ls': o.ls.push(val()); break;
      case '--click': o.click.push(val()); break;
      case '--keys': o.keys = val(); break;
      case '--log-requests': o.logRequests = true; break;
      case '--assert-no-hscroll': o.noHscroll = true; break;
      case '--eval': o.evals.push(val()); break;
      case '--idb-fixture': o.idb = val(); break;
      case '--expect-hash': o.expectHash = val(); break;
      case '--steps': o.steps = JSON.parse(val()); break;
      case '--full': o.full = true; break;
      default:
        if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
        pos.push(a);
    }
  }
  const [url, out, w = '1440', h = '900'] = pos;
  if (!url || !out) throw new Error('usage: shot.mjs <url> <out.png> <w> <h> [flags]');
  return { url, out, w: Number(w), h: Number(h), ...o };
}

/** Appends freeze=1 to the hash: `?freeze=1` when the hash has no `?`, else `&freeze=1` (§7.3). */
export function withFreeze(url) {
  const i = url.indexOf('#');
  const base = i < 0 ? url : url.slice(0, i);
  let hash = i < 0 ? '#/' : url.slice(i);
  if (hash === '#') hash = '#/';
  if (/[?&]freeze=1(?:&|$)/.test(hash)) return base + hash;
  return base + hash + (hash.includes('?') ? '&' : '?') + 'freeze=1';
}

async function settle(page, ms = 300) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

async function pressKeys(page, spec) {
  const keys = String(spec).split(',').map((k) => k.trim()).filter(Boolean);
  for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(150); }
  await settle(page, 300);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { chromium } = loadPlaywright();
  const url = withFreeze(args.url);
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: args.w, height: args.h }, deviceScaleFactor: 1 });
  const errors = [];
  const failures = [];
  const requests = [];
  const pending = [];
  const result = { out: args.out, url };

  if (args.ls.length) {
    const entries = args.ls.map((kv) => { const j = kv.indexOf('='); return j < 0 ? [kv, ''] : [kv.slice(0, j), kv.slice(j + 1)]; });
    await context.addInitScript((list) => { for (const [k, v] of list) localStorage.setItem(k, v); }, entries);
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (args.logRequests) {
    page.on('response', (r) => {
      pending.push((async () => {
        let bytes = null;
        try { bytes = (await r.body()).length; } catch { /* redirect / aborted */ }
        requests.push({ url: r.url(), status: r.status(), bytes });
      })());
    });
  }

  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForTimeout(500);

    if (args.idb) {
      const data = JSON.parse(readFileSync(args.idb, 'utf8'));
      const ok = await page.evaluate(async (d) => {
        const f = window.__mixwizImport;
        if (typeof f !== 'function') return false;
        await f(d);
        return true;
      }, data);
      if (!ok) failures.push('--idb-fixture: window.__mixwizImport is not available (needs freeze=1 and the history store)');
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
    }

    for (const sel of args.click) {
      try { await page.click(sel, { timeout: 5_000 }); await settle(page, 200); } catch (e) { failures.push(`--click ${sel}: ${e.message.split('\n')[0]}`); }
    }
    if (args.keys) await pressKeys(page, args.keys);

    if (args.evals.length) {
      const vals = [];
      for (const ex of args.evals) {
        try { vals.push(await page.evaluate((code) => (0, eval)(code), ex)); } catch (e) { failures.push(`--eval ${ex}: ${e.message.split('\n')[0]}`); vals.push(null); }
      }
      result.eval = vals.length === 1 ? vals[0] : vals;
    }

    if (args.steps) {
      const stepOut = [];
      for (const [n, st] of args.steps.entries()) {
        try {
          if ('eval' in st) stepOut.push({ step: n, eval: await page.evaluate((code) => (0, eval)(code), st.eval) });
          else if ('click' in st) { await page.click(st.click, { timeout: 5_000 }); await settle(page, 200); stepOut.push({ step: n, click: st.click }); }
          else if ('keys' in st) { await pressKeys(page, st.keys); stepOut.push({ step: n, keys: st.keys }); }
          else if ('wait' in st) { await page.waitForTimeout(Number(st.wait)); stepOut.push({ step: n, wait: st.wait }); }
          else if ('expectText' in st) {
            const found = await page.waitForFunction((t) => document.body.innerText.includes(t), st.expectText, { timeout: 5_000 }).then(() => true, () => false);
            stepOut.push({ step: n, expectText: st.expectText, found });
            if (!found) failures.push(`step ${n}: text not found: ${st.expectText}`);
          } else failures.push(`step ${n}: unknown step ${JSON.stringify(st)}`);
          if ('eval' in st) await settle(page, 300);
        } catch (e) {
          failures.push(`step ${n}: ${e.message.split('\n')[0]}`);
        }
      }
      result.steps = stepOut;
    }

    if (args.noHscroll) {
      const m = await page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: window.innerWidth }));
      if (m.sw > m.iw) failures.push(`horizontal scroll: scrollWidth ${m.sw} > innerWidth ${m.iw}`);
    }

    result.hash = await page.evaluate(() => location.hash);
    if (args.expectHash && !new RegExp(args.expectHash).test(result.hash)) failures.push(`hash ${result.hash} does not match /${args.expectHash}/`);

    await page.screenshot({ path: args.out, fullPage: args.full });
  } catch (e) {
    failures.push(String(e.message ?? e).split('\n')[0]);
  }

  await Promise.allSettled(pending);
  if (args.logRequests) result.requests = requests;
  result.errors = errors;
  if (failures.length) result.failures = failures;
  console.log(JSON.stringify(result, null, 1));
  await browser.close();
  process.exit(errors.length || failures.length ? 1 : 0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) main().catch((e) => { console.error(e); process.exit(2); });
