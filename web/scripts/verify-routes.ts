// verify-routes (SPEC §7.2, §1.3): the hash contract and the brand lint.
// - Legacy table (§1.3.5, D7): every legacy hash lands on its canonical hash, global params (`freeze`, `seed`, …) are
//   carried over, unknown hashes go to Study with the unknown flag (D8).
// - 50+ canonical round trips: `serialize(parse(x)) === x` with no repairs (router pure modules of src/app/router).
// - Brand lint (SPEC header): no banned string (Flashback, Learning mode, Range height, Full height, Normalized,
//   Range length, Full length, Range %, Performed %, Represented %, Show results immediately, Pause after, the reference
//   grade names and glyph set) in any string literal, template literal or JSX text of src/**/*.tsx and src/**/*.ts
//   (tests excluded).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { Checker, SRC, isMain, main, type RunOpts } from './lib/harness.ts';
import { parseLocation } from '../src/app/router/parse.ts';
import { serialize } from '../src/app/router/serialize.ts';

const canon = (h: string) => { const p = parseLocation(h); return serialize(p.route, p.global); };

export const LEGACY: [string, string][] = [
  ['', '#/'], ['#', '#/'], ['#/', '#/'],
  ['#/hu', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/strategy', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/draws', '#/study/hu/deuce/cash-100?src=pre&n=r-c'],
  ['#/hu/equity', '#/lab/classeq?g=deuce'],
  ['#/hu/trainer', '#/practice/play?d=preset:hu-preflop'],
  ['#/hu/trainer/full', '#/study/hu/deuce/cash-100?src=full'],
  ['#/multiway', '#/study/mw/deuce/cash-100/6max'],
  ['#/sixmax', '#/study/mw/deuce/cash-100/6max'],
  ['#/snow', '#/study/rc/deuce/cash-100?tab=snow'],
  ['#/triple', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/triple/summary', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/triple/walk', '#/study/td/deuce/cash-100?tab=strategy'],
  ['#/triple/trainer', '#/practice/play?d=preset:td-deuce'],
  ['#/hu/x', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/hu/x/y', '#/study/hu/deuce/cash-100?src=pre'],
  ['#/triple/x', '#/study/td/deuce/cash-100?tab=summary'],
  ['#/multiway/x', '#/study/mw/deuce/cash-100/6max'],
  ['#/sixmax/foo', '#/study/mw/deuce/cash-100/6max'],
  ['#/snow/x', '#/study/rc/deuce/cash-100?tab=snow'],
  // globals found in the stripped legacy query are carried over (S20–S34 run with freeze=1)
  ['#/hu/strategy?freeze=1', '#/study/hu/deuce/cash-100?src=pre&freeze=1'],
  ['#/triple/walk?freeze=1', '#/study/td/deuce/cash-100?tab=strategy&freeze=1'],
  ['#/multiway?seed=5&freeze=1&x=1', '#/study/mw/deuce/cash-100/6max?seed=5&freeze=1'],
];

export const CANONICAL: string[] = [
  '#/', '#/settings',
  '#/study/hu/deuce/cash-100?src=full',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=pat9',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=cmp',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-p-p',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-p',
  '#/study/hu/a5/mtt-30?src=pre&n=r',
  '#/study/mw/deuce/cash-100/6max?n=@CO-r3',
  '#/study/mw/deuce/mtt-20/4max',
  '#/study/mw/archie/cash-100/6max',
  '#/study/rc/deuce/cash-25?tab=snow',
  '#/study/rc/deuce/cash-100?n=r-c-d2',
  '#/study/td/deuce/cash-100?tab=strategy&n=c-x-p',
  '#/study/td/badugi/cash-100?tab=summary',
  '#/study/hu/deuce/cash-100?src=full&tab=reports&r=pots',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&dt=blockers&h=9s7d5c4h2c',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&c=draw1_8&h=8s5d4c3hKs',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=cmp&cmp=raise:7.5~call',
  '#/study/hu/high/cash-100?src=full',
  '#/study/hu/archie/cash-100?src=full&n=r-c-d2-p',
  '#/study/hu/badeucy/cash-100?src=full&n=r-c-d2-p',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2&v=imp&tgt=m3',
  '#/study/hu/deuce/cash-25?src=pre&w=t&sc=nm',
  '#/study/mw/deuce/cash-100/6max?tab=ranges&seat=3',
  '#/study/hu/deuce/cash-100?src=full&n=r-c-d2-p&v=diff&base=r-c-d3-p',
  '#/reports/depth?a=hu:deuce:cash:100:pre&n=r&fmtset=both',
  '#/reports/positions?a=mw:deuce:cash:100:6',
  '#/reports/avr?a=hu:deuce:cash:100:pre&b=rc:deuce:cash:100',
  '#/reports/pots?a=hu:deuce:cash:100:full&hl=bg',
  '#/reports/streets?a=td:deuce:cash:100',
  '#/practice', '#/practice/drills', '#/practice/drills/my-drill-1', '#/practice/drills/my-drill-1/edit',
  '#/practice/play?d=preset:hu-draw-srp&seed=42',
  '#/practice/play?d=preset:td-badugi&seed=1',
  '#/practice/sessions',
  '#/review/hands', '#/review/hands?fixture=history', '#/review/new?tab=wizard',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h9s~f1&p2=c:pat8,pat9~pat&dr=1&seed=1',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h/9s&p2=c:pat8,pat9&dr=1&seed=1',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h9s&p2=c:pat8,pat9~pat;hist=2.1&dr=2',
  '#/lab/equity?g=deuce&p1=h:7s5d4c3h9s&p2=n:mw:deuce:cash:100:6:@CO-r3:3&dr=1',
  '#/lab/classeq?g=high&opp=1',
  '#/lab/outcomes?g=deuce&c=draw1_7',
  '#/lab/library',
  '#/hand/deuce/8s7d4h3s2c',
  '#/library/about', '#/library/grading', '#/library/quality',
  '#/?gallery=1', '#/?gallery=1&kit=read',
  '#/study/hu/deuce/cash-100?src=full&freeze=1',
  '#/settings?freeze=1',
];

/** Banned UI strings (SPEC header); matched case-insensitively as whole phrases. */
export const BANNED_PHRASES = ['Flashback', 'Learning mode', 'Range height', 'Full height', 'Normalized', 'Range length', 'Full length',
  'Range %', 'Performed %', 'Represented %', 'Show results immediately', 'Pause after', 'Inaccuracy', '✓✓'];
/** Banned only with their capital (UI labels): the lowercase word is a frozen URL token (`tab=breakdown`). */
export const BANNED_CASED = ['Breakdown'];
/** Reference grade names / glyphs: banned as a whole UI string (a label or chip), not as words inside a sentence. */
export const BANNED_LABELS = ['Correct', 'Wrong', '?!', '??', 'Inaccuracy'];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PHRASE_RES = BANNED_PHRASES.map((p) => ({ p, re: new RegExp(`(^|[^\\p{L}\\p{N}])${esc(p)}(?=$|[^\\p{L}\\p{N}])`, 'iu') }));
const CASED_RES = BANNED_CASED.map((p) => ({ p, re: new RegExp(`(^|[^\\p{L}\\p{N}])${esc(p)}(?=$|[^\\p{L}\\p{N}])`, 'u') }));

/** Banned strings in one piece of UI text (string literal / JSX text). */
export function bannedIn(text: string): string[] {
  const hits = PHRASE_RES.filter(({ re }) => re.test(text)).map(({ p }) => p);
  for (const { p, re } of CASED_RES) if (re.test(text)) hits.push(p);
  const t = text.trim();
  for (const l of BANNED_LABELS) if (t.toLowerCase() === l.toLowerCase()) hits.push(l);
  return [...new Set(hits)];
}

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

/** UI text pieces of a source file: string / template literals and JSX text (module specifiers, literal types and
 * literals used as comparison sentinels excluded). */
export function uiTexts(file: string, code: string): { text: string; line: number }[] {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { text: string; line: number }[] = [];
  const add = (node: ts.Node, text: string) => out.push({ text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 });
  const COMPARE = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportTypeNode(node) || ts.isLiteralTypeNode(node)) return;
    // literals compared against (`x === '??'`, `case 'x':`) are sentinels, not UI text
    if (ts.isBinaryExpression(node) && COMPARE.has(node.operatorToken.kind)) {
      if (!ts.isStringLiteralLike(node.left)) visit(node.left);
      if (!ts.isStringLiteralLike(node.right)) visit(node.right);
      return;
    }
    if (ts.isCaseClause(node)) { node.statements.forEach(visit); return; }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      add(node.head, node.head.text);
      for (const s of node.templateSpans) add(s.literal, s.literal.text);
    } else if (ts.isJsxText(node)) { const t = node.getText(sf).trim(); if (t) add(node, t); }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

export function brandLint(): { hits: string[]; files: number; texts: number } {
  const hits: string[] = [];
  let files = 0;
  let texts = 0;
  for (const abs of walk(SRC)) {
    if (!/\.tsx?$/.test(abs) || /\.test\.tsx?$/.test(abs) || abs.endsWith('.d.ts')) continue;
    const rel = relative(SRC, abs).split('\\').join('/');
    const pieces = uiTexts(abs, readFileSync(abs, 'utf8'));
    files++;
    texts += pieces.length;
    for (const { text, line } of pieces) {
      for (const b of bannedIn(text)) hits.push(`src/${rel}:${line} "${b}" in ${JSON.stringify(text.length > 60 ? text.slice(0, 57) + '…' : text)}`);
    }
  }
  return { hits, files, texts };
}

export function run(_opts: RunOpts): Checker {
  void _opts;
  const ck = new Checker('verify-routes');
  let bad = 0;
  for (const [legacy, expected] of LEGACY) {
    const got = canon(legacy);
    if (got !== expected) { bad++; ck.fail(`legacy ${legacy || '(empty)'} → ${expected}`, `got ${got}`); }
  }
  ck.ok(bad === 0, `${LEGACY.length} legacy hashes land on their canonical hashes (§1.3.5)`);
  const unknown = parseLocation('#/nope');
  ck.ok(!!unknown.unknown && canon('#/nope') === '#/study/hu/deuce/cash-100?src=full', 'unknown hash → Study default with the unknown-link flag (D8)', canon('#/nope'));
  let rt = 0;
  for (const h of CANONICAL) {
    const p = parseLocation(h);
    const s = serialize(p.route, p.global);
    if (s !== h || p.unknown || p.legacy || (p.fixes?.length ?? 0) > 0) { rt++; ck.fail(`round trip ${h}`, `got ${s}${p.fixes?.length ? ` fixes ${JSON.stringify(p.fixes)}` : ''}`); }
  }
  ck.ok(rt === 0 && CANONICAL.length >= 50, `serialize(parse(x)) === x for ${CANONICAL.length} canonical samples`);
  for (const h of CANONICAL) {
    const [, q] = h.split('?');
    if (q) ck.ok(!q.includes('?'), `query joined with ? then & (${h})`);
  }

  const lint = brandLint();
  ck.eq(lint.hits, [], `brand lint: no banned UI string in ${lint.files} source files (${lint.texts.toLocaleString('en-US')} literals and JSX texts)`);
  // self-test of the matcher
  ck.eq(['Use Rewind', 'Normalized', 'by reach', 'Show results immediately!', 'Correct', 'the correct play', 'Breakdown by', 'breakdown'].map((t) => bannedIn(t).length > 0), [false, true, false, true, true, false, true, false], 'brand-lint matcher self-test');
  return ck;
}

if (isMain(import.meta.url)) await main('verify-routes', run);
