// `npm run verify` (SPEC §7.2): runs every verify-*.ts script in sequence and exits non-zero when any check fails.
//   node scripts/verify-all.ts [--write] [--verbose] [--only=eval,td]
// --write regenerates the generated files (data/generated/{preflopGuard,sizes}.json, domain/generated/{evalVerified,
// tdRealCard}.json, scripts/snapshots/*.json); without it a stale generated file is a failure.
// "pending" lines are checks whose module under test is still a stub (NotImplemented); they never fail the run.
import { parseOpts, printReport, runScript, type Report, type ScriptFn } from './lib/harness.ts';
import { run as routes } from './verify-routes.ts';
import { run as catalog } from './verify-catalog.ts';
import { run as layouts } from './verify-layouts.ts';
import { run as reach } from './verify-reach.ts';
import { run as preflop } from './verify-preflop.ts';
import { run as purify } from './verify-purify.ts';
import { run as bin } from './verify-bin.ts';
import { run as td } from './verify-td.ts';
import { run as evalGate } from './verify-eval.ts';
import { run as grading } from './verify-grading.ts';
import { run as mw } from './verify-mw.ts';
import { run as contrast } from './verify-contrast.ts';

const SCRIPTS: [string, ScriptFn][] = [
  ['verify-routes', routes], ['verify-catalog', catalog], ['verify-layouts', layouts], ['verify-reach', reach],
  ['verify-preflop', preflop], ['verify-purify', purify], ['verify-bin', bin], ['verify-td', td], ['verify-eval', evalGate],
  ['verify-grading', grading], ['verify-mw', mw], ['verify-contrast', contrast],
];

const opts = parseOpts();
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',').map((s) => (s.startsWith('verify-') ? s : `verify-${s}`));
const reports: Report[] = [];
for (const [name, fn] of SCRIPTS) {
  if (only && !only.includes(name)) continue;
  const r = await runScript(name, fn, opts);
  printReport(r, opts.verbose);
  reports.push(r);
}
const failed = reports.filter((r) => r.lines.some((l) => l.status === 'fail'));
const pending = reports.reduce((n, r) => n + r.lines.filter((l) => l.status === 'pending').length, 0);
const passed = reports.reduce((n, r) => n + r.lines.filter((l) => l.status === 'pass').length, 0);
console.log(`\nverify: ${reports.length - failed.length}/${reports.length} scripts ok · ${passed} checks passed · ${pending} pending (stubs)${failed.length ? ` · FAILED: ${failed.map((r) => r.script).join(', ')}` : ''}`);
if (failed.length) process.exitCode = 1;
