// Tiny reporting harness shared by the verify-*.ts scripts (WP9, SPEC §7.2). No dependencies beyond node:.
// Each script exports `run(opts)` returning a Report; `verify-all.ts` runs them in sequence, and every script can also
// be run on its own (`node scripts/verify-eval.ts [--write]`).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RANGES = join(WEB, 'public', 'ranges');
export const SRC = join(WEB, 'src');
export const SCRIPTS = join(WEB, 'scripts');

export interface RunOpts { write: boolean; verbose: boolean }
export type Status = 'pass' | 'fail' | 'pending' | 'info';
export interface Line { status: Status; name: string; detail?: string }
export interface Report { script: string; lines: Line[]; ms: number }

/** Collects check results for one script. */
export class Checker {
  readonly lines: Line[] = [];
  readonly script: string;
  constructor(script: string) { this.script = script; }
  ok(cond: boolean, name: string, detail?: string): boolean {
    this.lines.push({ status: cond ? 'pass' : 'fail', name, detail });
    return cond;
  }
  eq<T>(actual: T, expected: T, name: string): boolean {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    return this.ok(a === e, name, a === e ? a : `expected ${e}, got ${a}`);
  }
  near(actual: number, expected: number, tol: number, name: string): boolean {
    const ok = Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
    return this.ok(ok, name, `${fmt(actual)} vs ${fmt(expected)} (tol ${tol})`);
  }
  fail(name: string, detail?: string): void { this.lines.push({ status: 'fail', name, detail }); }
  info(name: string, detail?: string): void { this.lines.push({ status: 'info', name, detail }); }
  /** A check that cannot run yet because the module under test is still a WP0a stub (`NotImplemented`). */
  pending(name: string, detail?: string): void { this.lines.push({ status: 'pending', name, detail }); }
  /** Runs `fn`; a `NotImplemented` throw becomes a pending line, any other throw a failure. */
  guard(name: string, fn: () => void): void {
    try { fn(); } catch (err) {
      if (isNotImplemented(err)) this.pending(name, `stub: ${(err as Error).message}`);
      else this.fail(name, String((err as Error)?.stack ?? err));
    }
  }
  async guardAsync(name: string, fn: () => Promise<void>): Promise<void> {
    try { await fn(); } catch (err) {
      if (isNotImplemented(err)) this.pending(name, `stub: ${(err as Error).message}`);
      else this.fail(name, String((err as Error)?.stack ?? err));
    }
  }
  get failed(): boolean { return this.lines.some((l) => l.status === 'fail'); }
}

export function isNotImplemented(err: unknown): boolean {
  return err instanceof Error && /NotImplemented/.test(err.message);
}

export function fmt(x: number): string { return Number.isInteger(x) ? String(x) : x.toFixed(4); }

export function readJson<T = unknown>(path: string): T { return JSON.parse(readFileSync(path, 'utf8')) as T; }
export function rangesJson<T = unknown>(file: string): T { return readJson<T>(join(RANGES, file)); }
export function rangesExists(file: string): boolean { return existsSync(join(RANGES, file)); }

/** Stable JSON for generated files (2-space indent, trailing newline). */
export function stableJson(v: unknown): string { return JSON.stringify(v, null, 2) + '\n'; }

/**
 * Compares a generated file with its committed version. In write mode the file is (re)written; otherwise a difference
 * is a failure ("run with --write"). Returns true when the committed file is current.
 */
export function syncGenerated(ck: Checker, path: string, content: string, opts: RunOpts): boolean {
  const rel = path.startsWith(WEB) ? path.slice(WEB.length + 1) : path;
  const current = existsSync(path) ? readFileSync(path, 'utf8') : null;
  if (current === content) { ck.ok(true, `${rel} is current`); return true; }
  if (opts.write) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    ck.info(`${rel} written`, current === null ? 'new file' : 'updated');
    return true;
  }
  ck.fail(`${rel} is stale`, 'regenerate with `node scripts/verify-all.ts --write` (or this script with --write)');
  return false;
}

export function parseOpts(argv: readonly string[] = process.argv.slice(2)): RunOpts {
  return { write: argv.includes('--write'), verbose: argv.includes('--verbose') || argv.includes('-v') };
}

const MARK: Record<Status, string> = { pass: 'ok  ', fail: 'FAIL', pending: 'wait', info: 'note' };

export function printReport(r: Report, verbose: boolean): void {
  const counts = { pass: 0, fail: 0, pending: 0, info: 0 };
  for (const l of r.lines) counts[l.status]++;
  const head = counts.fail ? 'FAIL' : 'ok  ';
  console.log(`${head} ${r.script}  (${counts.pass} passed, ${counts.fail} failed, ${counts.pending} pending, ${(r.ms / 1000).toFixed(1)} s)`);
  for (const l of r.lines) {
    if (!verbose && l.status === 'pass') continue;
    console.log(`     ${MARK[l.status]} ${l.name}${l.detail ? ` — ${l.detail}` : ''}`);
  }
}

export type ScriptFn = (opts: RunOpts) => Promise<Checker> | Checker;

/** Runs one script function and wraps it into a report. */
export async function runScript(name: string, fn: ScriptFn, opts: RunOpts): Promise<Report> {
  const t0 = performance.now();
  let ck: Checker;
  try { ck = await fn(opts); } catch (err) {
    ck = new Checker(name);
    if (isNotImplemented(err)) ck.pending('script', String((err as Error).message));
    else ck.fail('uncaught error', String((err as Error)?.stack ?? err));
  }
  return { script: name, lines: ck.lines, ms: performance.now() - t0 };
}

/** Standalone entry: `if (isMain(import.meta.url)) await main('verify-x', run)`. */
export function isMain(metaUrl: string): boolean {
  return process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(metaUrl);
}

export async function main(name: string, fn: ScriptFn): Promise<void> {
  const opts = parseOpts();
  const rep = await runScript(name, fn, opts);
  printReport(rep, opts.verbose);
  if (rep.lines.some((l) => l.status === 'fail')) process.exitCode = 1;
}

export { join, existsSync };
